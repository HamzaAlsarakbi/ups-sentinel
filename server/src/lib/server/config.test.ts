import { describe, it, expect, afterEach, vi } from 'vitest';

const ORIGINAL_ENV = { ...process.env };

/** Re-import config.ts with a fresh env so its top-level parsing runs again. */
async function loadConfig(env: Record<string, string | undefined>) {
	vi.resetModules();
	for (const k of Object.keys(process.env)) {
		if (
			k.startsWith('NUT_') ||
			k.startsWith('SENTINEL_') ||
			k.startsWith('POLL_') ||
			k === 'DATA_DIR' ||
			k === 'SELF_SHUTDOWN_CMD' ||
			k === 'HEARTBEAT_TIMEOUT_MS' ||
			k === 'COOKIE_SECURE'
		) {
			delete process.env[k];
		}
	}
	Object.assign(process.env, env);
	const mod = await import('./config');
	return mod.config;
}

afterEach(() => {
	process.env = { ...ORIGINAL_ENV };
});

describe('config defaults', () => {
	it('falls back to sane defaults when nothing is set', async () => {
		const config = await loadConfig({});
		expect(config.nut.host).toBe('127.0.0.1');
		expect(config.nut.port).toBe(3493);
		expect(config.nut.ups).toBe('ups');
		expect(config.pollIntervalMs).toBe(3000);
		expect(config.uiPassword).toBe('');
		expect(config.heartbeatTimeoutMs).toBe(45000);
		// Secure cookies are OFF by default so login works on a plain-HTTP LAN.
		expect(config.cookieSecure).toBe(false);
	});
});

describe('boolean parsing (COOKIE_SECURE)', () => {
	it('defaults to false', async () => {
		expect((await loadConfig({})).cookieSecure).toBe(false);
	});
	it('accepts the documented truthy spellings', async () => {
		for (const v of ['1', 'true', 'TRUE', 'yes', 'on']) {
			expect((await loadConfig({ COOKIE_SECURE: v })).cookieSecure).toBe(true);
		}
	});
	it('treats anything else as false', async () => {
		for (const v of ['0', 'false', 'no', 'off', '', 'nope']) {
			expect((await loadConfig({ COOKIE_SECURE: v })).cookieSecure).toBe(false);
		}
	});
});

describe('string parsing', () => {
	it('reads a set value and treats empty string as unset', async () => {
		expect((await loadConfig({ NUT_UPS: 'cyberpower' })).nut.ups).toBe('cyberpower');
		expect((await loadConfig({ NUT_UPS: '' })).nut.ups).toBe('ups');
	});
});

describe('integer parsing', () => {
	it('parses a valid integer', async () => {
		expect((await loadConfig({ NUT_PORT: '1234' })).nut.port).toBe(1234);
	});
	it('falls back when the value is not a number', async () => {
		expect((await loadConfig({ NUT_PORT: 'abc' })).nut.port).toBe(3493);
	});
	it('falls back on empty string', async () => {
		expect((await loadConfig({ POLL_INTERVAL_MS: '' })).pollIntervalMs).toBe(3000);
	});
});

describe('DATA_DIR', () => {
	it('honours an explicit data dir', async () => {
		const config = await loadConfig({ DATA_DIR: '/var/lib/sentinel' });
		expect(config.dataDir).toBe('/var/lib/sentinel');
	});
});
