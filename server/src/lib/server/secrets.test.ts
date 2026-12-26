import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const VALID_DISCORD =
	'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz0123456789_-';
const VALID_TG_TOKEN = '123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ012345';
const HEX_KEY_1 = '11'.repeat(32);
const HEX_KEY_2 = '22'.repeat(32);

const createdDirs: string[] = [];
const logMock = vi.fn();

function mkTmpDir(): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-secrets-'));
	createdDirs.push(dir);
	return dir;
}

interface MockCfg {
	dataDir: string;
	secretKey?: string;
	notifications?: {
		discordWebhookUrl?: string;
		telegramBotToken?: string;
		telegramChatId?: string;
	};
}

async function loadSecrets(cfg: MockCfg) {
	vi.resetModules();
	vi.doMock('./config', () => ({
		config: {
			dataDir: cfg.dataDir,
			secretKey: cfg.secretKey ?? '',
			notifications: {
				discordWebhookUrl: cfg.notifications?.discordWebhookUrl ?? '',
				telegramBotToken: cfg.notifications?.telegramBotToken ?? '',
				telegramChatId: cfg.notifications?.telegramChatId ?? ''
			}
		}
	}));
	vi.doMock('./events', () => ({ bus: { log: logMock } }));
	const secrets = await import('./secrets');
	const { ValidationError } = await import('./store');
	return { ...secrets, ValidationError };
}

beforeEach(() => {
	vi.clearAllMocks();
});

afterEach(() => {
	vi.restoreAllMocks();
	for (const dir of createdDirs.splice(0)) {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

describe('credential validation (SSRF & injection protection)', () => {
	it('accepts valid Discord webhook URLs across allowed hosts and API versions', async () => {
		const dir = mkTmpDir();
		const { validateDiscordWebhookUrl } = await loadSecrets({ dataDir: dir });

		expect(validateDiscordWebhookUrl(`  ${VALID_DISCORD}  `)).toBe(VALID_DISCORD);
		expect(
			validateDiscordWebhookUrl('https://discordapp.com/api/v10/webhooks/999/Token_123-abc')
		).toBe('https://discordapp.com/api/v10/webhooks/999/Token_123-abc');
		expect(validateDiscordWebhookUrl('https://canary.discord.com/api/webhooks/1/abcDEF_123')).toBe(
			'https://canary.discord.com/api/webhooks/1/abcDEF_123'
		);
		expect(validateDiscordWebhookUrl('https://ptb.discord.com/api/webhooks/1/abcDEF_123')).toBe(
			'https://ptb.discord.com/api/webhooks/1/abcDEF_123'
		);
	});

	it('rejects non-HTTPS, SSRF hosts, credentials, query/hash, ports, and bad paths for Discord webhooks', async () => {
		const dir = mkTmpDir();
		const { validateDiscordWebhookUrl, ValidationError } = await loadSecrets({ dataDir: dir });

		const invalid = [
			'',
			'not a url',
			'http://discord.com/api/webhooks/123/abcdef',
			'https://evil.com/api/webhooks/123/abcdef',
			'https://discord.com.evil.com/api/webhooks/123/abcdef',
			'https://127.0.0.1/api/webhooks/123/abcdef',
			'https://user:pass@discord.com/api/webhooks/123/abcdef',
			'https://discord.com:8443/api/webhooks/123/abcdef',
			'https://discord.com/api/webhooks/123/abcdef?wait=true',
			'https://discord.com/api/webhooks/123/abcdef#frag',
			'https://discord.com/api/webhooks/notnum/abcdef',
			'https://discord.com/api/webhooks/123/abc/extra',
			'https://discord.com/other/123/abcdef'
		];
		for (const u of invalid) {
			expect(() => validateDiscordWebhookUrl(u), u).toThrow(ValidationError);
		}
	});

	it('validates Telegram bot tokens and chat IDs', async () => {
		const dir = mkTmpDir();
		const { validateTelegramBotToken, validateTelegramChatId, ValidationError } = await loadSecrets(
			{ dataDir: dir }
		);

		expect(validateTelegramBotToken(`  ${VALID_TG_TOKEN} `)).toBe(VALID_TG_TOKEN);
		for (const bad of [
			'',
			'1234:short',
			'abc:ABCDEFGHIJKLMNOPQRSTUVWXYZ',
			'12345:short',
			`${VALID_TG_TOKEN}/extra`
		]) {
			expect(() => validateTelegramBotToken(bad), bad).toThrow(ValidationError);
		}

		expect(validateTelegramChatId('')).toBe('');
		expect(validateTelegramChatId('   ')).toBe('');
		expect(validateTelegramChatId('123456789')).toBe('123456789');
		expect(validateTelegramChatId('-1001234567890')).toBe('-1001234567890');
		expect(validateTelegramChatId('@homelab_ops')).toBe('@homelab_ops');
		for (const bad of ['@abc', '@bad-name', 'abc123', '123 456', '-100/bad']) {
			expect(() => validateTelegramChatId(bad), bad).toThrow(ValidationError);
		}
	});
});

describe('AES-256-GCM encryption, key modes, and persistence', () => {
	it('round-trips secrets with a 64-char hex key, writes 0o600 envelope, and never writes plaintext', async () => {
		const dir = mkTmpDir();
		const s1 = await loadSecrets({ dataDir: dir, secretKey: HEX_KEY_1 });

		await s1.updateSecrets({
			discordWebhookUrl: VALID_DISCORD,
			telegramBotToken: VALID_TG_TOKEN
		});

		const encPath = path.join(dir, 'credentials.enc');
		expect(fs.existsSync(encPath)).toBe(true);
		expect(fs.statSync(encPath).mode & 0o777).toBe(0o600);

		const raw = fs.readFileSync(encPath, 'utf8');
		expect(raw).not.toContain(VALID_DISCORD);
		expect(raw).not.toContain(VALID_TG_TOKEN);
		expect(raw).not.toContain('webhooks');
		const env = JSON.parse(raw);
		expect(env.v).toBe(1);
		expect(env.alg).toBe('aes-256-gcm');
		expect(Buffer.from(env.iv, 'base64')).toHaveLength(12);
		expect(Buffer.from(env.tag, 'base64')).toHaveLength(16);

		// Reload in fresh module instance
		const s2 = await loadSecrets({ dataDir: dir, secretKey: HEX_KEY_1 });
		expect(s2.getResolvedDiscordWebhook()).toEqual({ value: VALID_DISCORD, source: 'stored' });
		expect(s2.getResolvedTelegramBotToken()).toEqual({ value: VALID_TG_TOKEN, source: 'stored' });
		expect(s2.isCredentialsUnreadable()).toBe(false);
	});

	it('derives a 32-byte key via scrypt when SENTINEL_SECRET_KEY is a non-hex passphrase', async () => {
		const dir = mkTmpDir();
		const s1 = await loadSecrets({ dataDir: dir, secretKey: 'my-homelab-passphrase!' });
		await s1.updateSecrets({ discordWebhookUrl: VALID_DISCORD });

		const s2 = await loadSecrets({ dataDir: dir, secretKey: 'my-homelab-passphrase!' });
		expect(s2.getResolvedDiscordWebhook()).toEqual({ value: VALID_DISCORD, source: 'stored' });
		// Should not create .secret-key when SENTINEL_SECRET_KEY is configured
		expect(fs.existsSync(path.join(dir, '.secret-key'))).toBe(false);
	});

	it('lazily generates 0o600 .secret-key on first save when SENTINEL_SECRET_KEY is unset and logs one notice', async () => {
		const dir = mkTmpDir();
		const keyPath = path.join(dir, '.secret-key');

		const s1 = await loadSecrets({ dataDir: dir });
		// Reading alone must not create .secret-key
		expect(s1.getResolvedDiscordWebhook()).toEqual({ value: null, source: 'none' });
		expect(fs.existsSync(keyPath)).toBe(false);

		await s1.updateSecrets({ discordWebhookUrl: VALID_DISCORD });
		expect(fs.existsSync(keyPath)).toBe(true);
		expect(fs.statSync(keyPath).mode & 0o777).toBe(0o600);
		expect(fs.readFileSync(keyPath, 'utf8').trim()).toMatch(/^[0-9a-f]{64}$/);
		expect(logMock).toHaveBeenCalledWith('info', expect.stringContaining('SENTINEL_SECRET_KEY'));

		// Reload with empty secretKey reads back from .secret-key
		const s2 = await loadSecrets({ dataDir: dir });
		expect(s2.getResolvedDiscordWebhook()).toEqual({ value: VALID_DISCORD, source: 'stored' });
	});

	it('serializes concurrent writes without leaving temp files', async () => {
		const dir = mkTmpDir();
		const s = await loadSecrets({ dataDir: dir, secretKey: HEX_KEY_1 });

		await Promise.all([
			s.updateSecrets({ discordWebhookUrl: VALID_DISCORD }),
			s.updateSecrets({ telegramBotToken: VALID_TG_TOKEN })
		]);

		expect(s.getResolvedDiscordWebhook().value).toBe(VALID_DISCORD);
		expect(s.getResolvedTelegramBotToken().value).toBe(VALID_TG_TOKEN);
		expect(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([]);
	});

	it('handles wrong key or corrupt credentials.enc without crashing or deleting the file, and clears unreadable flag on new save', async () => {
		const dir = mkTmpDir();
		const encPath = path.join(dir, 'credentials.enc');

		const s1 = await loadSecrets({ dataDir: dir, secretKey: HEX_KEY_1 });
		await s1.updateSecrets({ discordWebhookUrl: VALID_DISCORD });
		const originalBytes = fs.readFileSync(encPath, 'utf8');

		// Read with wrong key
		const sWrong = await loadSecrets({
			dataDir: dir,
			secretKey: HEX_KEY_2,
			notifications: { telegramBotToken: VALID_TG_TOKEN }
		});
		expect(sWrong.getResolvedDiscordWebhook()).toEqual({ value: null, source: 'none' });
		expect(sWrong.getResolvedTelegramBotToken()).toEqual({ value: VALID_TG_TOKEN, source: 'env' });
		expect(sWrong.isCredentialsUnreadable()).toBe(true);
		// File was NOT clobbered or deleted on read
		expect(fs.readFileSync(encPath, 'utf8')).toBe(originalBytes);
		expect(logMock).toHaveBeenCalledWith('error', expect.stringContaining('credentials.enc'));

		// Explicit save overwrites and clears unreadable state
		await sWrong.updateSecrets({ discordWebhookUrl: VALID_DISCORD });
		expect(sWrong.isCredentialsUnreadable()).toBe(false);
		expect(sWrong.getResolvedDiscordWebhook()).toEqual({ value: VALID_DISCORD, source: 'stored' });

		// Corrupt JSON envelope
		fs.writeFileSync(encPath, '{bad json', { mode: 0o600 });
		const sCorrupt = await loadSecrets({ dataDir: dir, secretKey: HEX_KEY_2 });
		expect(sCorrupt.isCredentialsUnreadable()).toBe(true);
		expect(fs.readFileSync(encPath, 'utf8')).toBe('{bad json');
	});

	it('enforces stored > env > none precedence and reverts to env on null clear', async () => {
		const dir = mkTmpDir();
		const envDiscord = 'https://discord.com/api/webhooks/999999999/envTokenValue1234567890_abcdef';
		const s = await loadSecrets({
			dataDir: dir,
			secretKey: HEX_KEY_1,
			notifications: {
				discordWebhookUrl: envDiscord,
				telegramBotToken: VALID_TG_TOKEN
			}
		});

		expect(s.getResolvedDiscordWebhook()).toEqual({ value: envDiscord, source: 'env' });
		expect(s.getResolvedTelegramBotToken()).toEqual({ value: VALID_TG_TOKEN, source: 'env' });

		await s.updateSecrets({ discordWebhookUrl: VALID_DISCORD });
		expect(s.getResolvedDiscordWebhook()).toEqual({ value: VALID_DISCORD, source: 'stored' });

		await s.updateSecrets({ discordWebhookUrl: null });
		expect(s.getResolvedDiscordWebhook()).toEqual({ value: envDiscord, source: 'env' });
	});
});
