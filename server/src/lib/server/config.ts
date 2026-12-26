import path from 'node:path';

function str(name: string, fallback: string): string {
	const v = process.env[name];
	return v === undefined || v === '' ? fallback : v;
}

function int(name: string, fallback: number, min?: number, max?: number): number {
	const v = process.env[name];
	if (v === undefined || v === '' || !/^-?\d+$/.test(v.trim())) return fallback;
	const n = Number(v.trim());
	if (!Number.isSafeInteger(n)) return fallback;
	if (min !== undefined && n < min) return fallback;
	if (max !== undefined && n > max) return fallback;
	return n;
}

function bool(name: string, fallback: boolean): boolean {
	const v = process.env[name];
	if (v === undefined || v === '') return fallback;
	return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
}

export const config = {
	nut: {
		host: str('NUT_HOST', '127.0.0.1'),
		port: int('NUT_PORT', 3493, 1, 65535),
		ups: str('NUT_UPS', 'ups'),
		username: str('NUT_USER', ''),
		password: str('NUT_PASS', '')
	},
	/** Directory for the JSON data store (clients + settings). */
	dataDir: str('DATA_DIR', path.join(process.cwd(), 'data')),
	/** How often to poll the UPS, in ms. */
	pollIntervalMs: int('POLL_INTERVAL_MS', 3000, 500),
	/** WebAuthn relying-party overrides (optional; derived from request origin when empty). */
	webauthn: {
		rpId: str('WEBAUTHN_RP_ID', ''),
		rpName: str('WEBAUTHN_RP_NAME', 'UPS Sentinel'),
		origin: str('WEBAUTHN_ORIGIN', '')
	},
	/** Bearer token required for the NUT event hook (/api/ups/event). */
	apiToken: str('SENTINEL_API_TOKEN', ''),
	/**
	 * Mark the session cookie `Secure`. Defaults to OFF because the homelab
	 * default is plain HTTP on a LAN (e.g. http://golem:3000) — a Secure cookie
	 * is silently dropped by the browser over HTTP, which bounces the user back
	 * to /login. Set COOKIE_SECURE=true when serving the dashboard over HTTPS.
	 */
	cookieSecure: bool('COOKIE_SECURE', false),
	/** Optional command run on the host after clients are shut down (e.g. for golem itself). */
	selfShutdownCmd: str('SELF_SHUTDOWN_CMD', ''),
	/** Mark a client offline if no heartbeat within this many ms. */
	heartbeatTimeoutMs: int('HEARTBEAT_TIMEOUT_MS', 45000, 1000),
	/** Web Push VAPID keys and contact subject (RFC 8292). */
	vapid: {
		publicKey: str('VAPID_PUBLIC_KEY', ''),
		privateKey: str('VAPID_PRIVATE_KEY', ''),
		subject: str('VAPID_SUBJECT', 'mailto:ups-sentinel@example.com')
	},
	/** Optional 64-hex key or passphrase for encrypting credentials.enc (AES-256-GCM). */
	secretKey: str('SENTINEL_SECRET_KEY', ''),
	/** Optional env-level alert channel defaults / fallbacks. */
	notifications: {
		discordWebhookUrl: str('DISCORD_WEBHOOK_URL', ''),
		telegramBotToken: str('TELEGRAM_BOT_TOKEN', ''),
		telegramChatId: str('TELEGRAM_CHAT_ID', '')
	}
};

export type Config = typeof config;
