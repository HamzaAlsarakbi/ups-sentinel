import crypto from 'node:crypto';
import { config } from './config';

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_SESSIONS = 1000;

const LOGIN_WINDOW_MS = 60_000;
const MAX_LOGIN_FAILURES = 10;
const MAX_RATE_LIMIT_KEYS = 1024;

const sessions = new Map<string, number>();
const loginFailures = new Map<string, { count: number; resetAt: number }>();

export const SESSION_COOKIE = 'sentinel_session';

/** Constant-time string comparison without leaking length differences. */
export function safeEqual(a: string, b: string): boolean {
	const ha = crypto.createHash('sha256').update(a).digest();
	const hb = crypto.createHash('sha256').update(b).digest();
	return crypto.timingSafeEqual(ha, hb);
}

/** Auth is only enforced when a dashboard password is configured. */
export function authEnabled(): boolean {
	return config.uiPassword.length > 0;
}

function pruneExpiredSessions(now: number) {
	for (const [k, exp] of sessions) {
		if (now >= exp) sessions.delete(k);
	}
}

export function login(password: string): string | null {
	if (!authEnabled()) return null;
	if (!safeEqual(password, config.uiPassword)) return null;
	const now = Date.now();
	pruneExpiredSessions(now);
	while (sessions.size >= MAX_SESSIONS) {
		const oldest = sessions.keys().next().value;
		if (oldest === undefined) break;
		sessions.delete(oldest);
	}
	const token = crypto.randomBytes(32).toString('hex');
	sessions.set(token, now + SESSION_TTL_MS);
	return token;
}

export function isValidSession(token: string | undefined): boolean {
	if (!authEnabled()) return true;
	if (!token) return false;
	const exp = sessions.get(token);
	if (exp === undefined) return false;
	if (Date.now() >= exp) {
		sessions.delete(token);
		return false;
	}
	return true;
}

export function logout(token: string | undefined) {
	if (token) sessions.delete(token);
}

/** Returns true if the key is allowed to attempt login, false if rate-limited. */
export function checkLoginRateLimit(key: string): boolean {
	const entry = loginFailures.get(key);
	if (!entry) return true;
	if (Date.now() >= entry.resetAt) {
		loginFailures.delete(key);
		return true;
	}
	return entry.count < MAX_LOGIN_FAILURES;
}

export function recordLoginFailure(key: string): void {
	const now = Date.now();
	const existing = loginFailures.get(key);
	if (existing && now < existing.resetAt) {
		existing.count++;
		return;
	}
	if (existing) loginFailures.delete(key);
	if (loginFailures.size >= MAX_RATE_LIMIT_KEYS) {
		for (const [k, v] of loginFailures) {
			if (now >= v.resetAt) loginFailures.delete(k);
		}
		while (loginFailures.size >= MAX_RATE_LIMIT_KEYS) {
			const oldest = loginFailures.keys().next().value;
			if (oldest === undefined) break;
			loginFailures.delete(oldest);
		}
	}
	loginFailures.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
}

export function clearLoginFailures(key: string): void {
	loginFailures.delete(key);
}

export function resetLoginRateLimit(): void {
	loginFailures.clear();
}

/** Validate the bearer token for the NUT event hook (/api/ups/event). */
export function checkApiToken(header: string | null): boolean {
	if (!config.apiToken) return true; // not configured = open
	if (!header) return false;
	const m = header.match(/^Bearer\s+(.+)$/i);
	if (!m) return false;
	return safeEqual(m[1], config.apiToken);
}
