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
			k.startsWith('WEBAUTHN_') ||
			k.startsWith('VAPID_') ||
			k.startsWith('DISCORD_') ||
			k.startsWith('TELEGRAM_') ||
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
		expect(config.webauthn.rpId).toBe('');
		expect(config.webauthn.rpName).toBe('UPS Sentinel');
		expect(config.webauthn.origin).toBe('');
		expect(config.heartbeatTimeoutMs).toBe(45000);
		// Secure cookies are OFF by default so login works on a plain-HTTP LAN.
		expect(config.cookieSecure).toBe(false);
		expect(config.vapid).toEqual({
			publicKey: '',
			privateKey: '',
			subject: 'mailto:ups-sentinel@example.com'
		});
		expect(config.secretKey).toBe('');
		expect(config.notifications).toEqual({
			discordWebhookUrl: '',
			telegramBotToken: '',
			telegramChatId: ''
		});
	});
});

describe('VAPID config parsing', () => {
	it('reads VAPID env overrides and treats empty values as defaults', async () => {
		const cfg = await loadConfig({
			VAPID_PUBLIC_KEY: 'pub-key',
			VAPID_PRIVATE_KEY: 'priv-key',
			VAPID_SUBJECT: 'https://ups.example.com'
		});
		expect(cfg.vapid).toEqual({
			publicKey: 'pub-key',
			privateKey: 'priv-key',
			subject: 'https://ups.example.com'
		});

		const empty = await loadConfig({ VAPID_SUBJECT: '' });
		expect(empty.vapid.subject).toBe('mailto:ups-sentinel@example.com');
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

	it('reads NUT connection, auth, and host shutdown string settings', async () => {
		const cfg = await loadConfig({
			NUT_HOST: '10.0.0.5',
			NUT_USER: 'monuser',
			NUT_PASS: 'monpass',
			WEBAUTHN_RP_ID: 'ups.example.com',
			WEBAUTHN_ORIGIN: 'https://ups.example.com',
			SENTINEL_API_TOKEN: 'hook-token',
			SELF_SHUTDOWN_CMD: '/sbin/shutdown -h now'
		});
		expect(cfg.nut.host).toBe('10.0.0.5');
		expect(cfg.nut.username).toBe('monuser');
		expect(cfg.nut.password).toBe('monpass');
		expect(cfg.webauthn.rpId).toBe('ups.example.com');
		expect(cfg.webauthn.origin).toBe('https://ups.example.com');
		expect(cfg.apiToken).toBe('hook-token');
		expect(cfg.selfShutdownCmd).toBe('/sbin/shutdown -h now');
	});

	it('reads notification and secret key env vars', async () => {
		const cfg = await loadConfig({
			SENTINEL_SECRET_KEY: 'a'.repeat(64),
			DISCORD_WEBHOOK_URL: 'https://discord.com/api/webhooks/12345/abcdef12345',
			TELEGRAM_BOT_TOKEN: '123456:ABCDEFGHIJKLMNOPQRSTUVWX',
			TELEGRAM_CHAT_ID: '-1001234567890'
		});
		expect(cfg.secretKey).toBe('a'.repeat(64));
		expect(cfg.notifications.discordWebhookUrl).toBe(
			'https://discord.com/api/webhooks/12345/abcdef12345'
		);
		expect(cfg.notifications.telegramBotToken).toBe('123456:ABCDEFGHIJKLMNOPQRSTUVWX');
		expect(cfg.notifications.telegramChatId).toBe('-1001234567890');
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
	it('rejects non-integer suffixes like 123abc', async () => {
		expect((await loadConfig({ NUT_PORT: '123abc' })).nut.port).toBe(3493);
		expect((await loadConfig({ POLL_INTERVAL_MS: '5000ms' })).pollIntervalMs).toBe(3000);
	});
	it('rejects out-of-range NUT_PORT values', async () => {
		expect((await loadConfig({ NUT_PORT: '0' })).nut.port).toBe(3493);
		expect((await loadConfig({ NUT_PORT: '-5' })).nut.port).toBe(3493);
		expect((await loadConfig({ NUT_PORT: '70000' })).nut.port).toBe(3493);
		expect((await loadConfig({ NUT_PORT: '65535' })).nut.port).toBe(65535);
	});
	it('enforces minimum bounds on POLL_INTERVAL_MS and HEARTBEAT_TIMEOUT_MS', async () => {
		expect((await loadConfig({ POLL_INTERVAL_MS: '499' })).pollIntervalMs).toBe(3000);
		expect((await loadConfig({ POLL_INTERVAL_MS: '500' })).pollIntervalMs).toBe(500);
		expect((await loadConfig({ HEARTBEAT_TIMEOUT_MS: '999' })).heartbeatTimeoutMs).toBe(45000);
		expect((await loadConfig({ HEARTBEAT_TIMEOUT_MS: '1000' })).heartbeatTimeoutMs).toBe(1000);
	});

	it('accepts whitespace-padded integers and falls back on unsafe integer overflow', async () => {
		expect((await loadConfig({ NUT_PORT: '  3494  ' })).nut.port).toBe(3494);
		expect((await loadConfig({ POLL_INTERVAL_MS: ' 2500 ' })).pollIntervalMs).toBe(2500);
		expect((await loadConfig({ POLL_INTERVAL_MS: '9999999999999999999999' })).pollIntervalMs).toBe(
			3000
		);
	});
});

describe('DATA_DIR', () => {
	it('honours an explicit data dir', async () => {
		const config = await loadConfig({ DATA_DIR: '/var/lib/sentinel' });
		expect(config.dataDir).toBe('/var/lib/sentinel');
	});
});
