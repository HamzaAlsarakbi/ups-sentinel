import path from 'node:path';

function str(name: string, fallback: string): string {
	const v = process.env[name];
	return v === undefined || v === '' ? fallback : v;
}

function int(name: string, fallback: number): number {
	const v = process.env[name];
	if (v === undefined || v === '') return fallback;
	const n = Number.parseInt(v, 10);
	return Number.isNaN(n) ? fallback : n;
}

function bool(name: string, fallback: boolean): boolean {
	const v = process.env[name];
	if (v === undefined || v === '') return fallback;
	return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
}

export const config = {
	nut: {
		host: str('NUT_HOST', '127.0.0.1'),
		port: int('NUT_PORT', 3493),
		ups: str('NUT_UPS', 'ups'),
		username: str('NUT_USER', ''),
		password: str('NUT_PASS', '')
	},
	/** Directory for the JSON data store (clients + settings). */
	dataDir: str('DATA_DIR', path.join(process.cwd(), 'data')),
	/** How often to poll the UPS, in ms. */
	pollIntervalMs: int('POLL_INTERVAL_MS', 3000),
	/** Optional dashboard password. Empty = no auth (open, homelab default). */
	uiPassword: str('SENTINEL_PASSWORD', ''),
	/** Bearer token required for machine-to-machine endpoints (NUT hook, agent heartbeat). */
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
	heartbeatTimeoutMs: int('HEARTBEAT_TIMEOUT_MS', 45000)
};

export type Config = typeof config;
