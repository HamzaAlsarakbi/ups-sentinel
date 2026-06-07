import crypto from 'node:crypto';
import { config } from './config';

const sessions = new Set<string>();

export const SESSION_COOKIE = 'sentinel_session';

/** Auth is only enforced when a dashboard password is configured. */
export function authEnabled(): boolean {
	return config.uiPassword.length > 0;
}

export function login(password: string): string | null {
	if (!authEnabled()) return null;
	// constant-time-ish comparison
	const a = Buffer.from(password);
	const b = Buffer.from(config.uiPassword);
	const ok = a.length === b.length && crypto.timingSafeEqual(a, b);
	if (!ok) return null;
	const token = crypto.randomBytes(32).toString('hex');
	sessions.add(token);
	return token;
}

export function isValidSession(token: string | undefined): boolean {
	if (!authEnabled()) return true;
	return !!token && sessions.has(token);
}

export function logout(token: string | undefined) {
	if (token) sessions.delete(token);
}

/** Validate the machine-to-machine bearer token (NUT hook, agent heartbeat). */
export function checkApiToken(header: string | null): boolean {
	if (!config.apiToken) return true; // not configured = open
	if (!header) return false;
	const m = header.match(/^Bearer\s+(.+)$/i);
	if (!m) return false;
	const a = Buffer.from(m[1]);
	const b = Buffer.from(config.apiToken);
	return a.length === b.length && crypto.timingSafeEqual(a, b);
}
