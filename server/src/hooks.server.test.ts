import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => ({
	authEnabled: vi.fn(),
	isValidSession: vi.fn(),
	demoMode: false,
	bootstrap: vi.fn()
}));
vi.mock('$lib/server/bootstrap', () => ({ bootstrap: h.bootstrap }));
vi.mock('$lib/demo/flag', () => ({ isDemoMode: () => h.demoMode }));
vi.mock('$lib/server/auth', () => ({
	SESSION_COOKIE: 'sentinel_session',
	authEnabled: h.authEnabled,
	isValidSession: h.isValidSession
}));

import { DEMO_FRAME_ANCESTORS_CSP, handle } from './hooks.server';

type Locals = { authed?: boolean };

function mkEvent(pathname: string, sessionCookie?: string) {
	const locals: Locals = {};
	const event = {
		url: new URL(`http://golem:3000${pathname}`),
		cookies: { get: vi.fn().mockReturnValue(sessionCookie) },
		locals
	};
	return event as unknown as Parameters<typeof handle>[0]['event'];
}

const SENTINEL = Symbol('resolved');
const resolve = vi.fn(async () => SENTINEL as unknown as Response);

async function run(pathname: string, sessionCookie?: string) {
	const event = mkEvent(pathname, sessionCookie);
	try {
		const res = await handle({ event, resolve });
		return { event, res, redirect: null as null | { status: number; location: string } };
	} catch (e) {
		// SvelteKit's redirect() throws a { status, location } object.
		return {
			event,
			res: null,
			redirect: e as { status: number; location: string }
		};
	}
}

beforeEach(() => {
	vi.clearAllMocks();
	h.demoMode = false;
});

describe('handle — auth disabled', () => {
	beforeEach(() => {
		h.authEnabled.mockReturnValue(false);
		h.isValidSession.mockReturnValue(true);
	});

	it('passes every request straight through', async () => {
		const { res, event } = await run('/');
		expect(res).toBe(SENTINEL);
		expect(event.locals.authed).toBe(true);
		expect(resolve).toHaveBeenCalledOnce();
	});
});

describe('handle — auth enabled, no valid session', () => {
	beforeEach(() => {
		h.authEnabled.mockReturnValue(true);
		h.isValidSession.mockReturnValue(false);
	});

	it('redirects an unauthenticated page request to /login with a redirect param', async () => {
		const { redirect, res } = await run('/');
		expect(res).toBeNull();
		expect(redirect?.status).toBe(303);
		expect(redirect?.location).toBe('/login?redirect=%2F');
	});

	it('preserves the originally requested path in the redirect param', async () => {
		const { redirect } = await run('/clients');
		expect(redirect?.location).toBe('/login?redirect=%2Fclients');
	});

	it('returns 401 JSON for a protected API route instead of redirecting', async () => {
		const { res } = await run('/api/state');
		expect(res).not.toBeNull();
		expect((res as Response).status).toBe(401);
		expect((res as Response).headers.get('content-type')).toBe('application/json');
		await expect((res as Response).json()).resolves.toEqual({ error: 'unauthorized' });

		const notifRes = await run('/api/notifications');
		expect((notifRes.res as Response).status).toBe(401);

		const testRes = await run('/api/notifications/test');
		expect((testRes.res as Response).status).toBe(401);
	});

	it('lets the login page through without a session', async () => {
		const { res } = await run('/login');
		expect(res).toBe(SENTINEL);
	});

	it('lets passkey auth and status endpoints through', async () => {
		expect((await run('/api/auth/passkey/login/options')).res).toBe(SENTINEL);
		expect((await run('/api/auth/status')).res).toBe(SENTINEL);
	});

	it('lets machine-to-machine endpoints through (they self-enforce bearer auth)', async () => {
		expect((await run('/api/ups/event')).res).toBe(SENTINEL);
		expect((await run('/api/clients/heartbeat')).res).toBe(SENTINEL);
	});

	it('does not treat a lookalike prefix as public (/loginsomething)', async () => {
		const { redirect } = await run('/loginsomething');
		expect(redirect?.status).toBe(303);
	});

	it('allows nested paths under a public prefix', async () => {
		const { res } = await run('/login/help');
		expect(res).toBe(SENTINEL);
	});

	it('lets public PWA assets through without a session while keeping /api/push/* protected', async () => {
		expect((await run('/manifest.webmanifest')).res).toBe(SENTINEL);
		expect((await run('/sw.js')).res).toBe(SENTINEL);
		expect((await run('/icons/icon-192.png')).res).toBe(SENTINEL);
		expect((await run('/icons/apple-touch-icon.png')).res).toBe(SENTINEL);

		for (const p of ['/api/push/config', '/api/push/subscribe', '/api/push/test']) {
			const { res } = await run(p);
			expect((res as Response).status).toBe(401);
		}
	});
});

describe('handle — auth enabled, valid session', () => {
	beforeEach(() => {
		h.authEnabled.mockReturnValue(true);
		h.isValidSession.mockReturnValue(true);
	});

	it('passes an authenticated request through and marks locals.authed', async () => {
		const { res, event } = await run('/', 'good-token');
		expect(res).toBe(SENTINEL);
		expect(event.locals.authed).toBe(true);
		expect(h.isValidSession).toHaveBeenCalledWith('good-token');
	});
});

describe('handle — security headers', () => {
	beforeEach(() => {
		h.authEnabled.mockReturnValue(false);
		h.isValidSession.mockReturnValue(true);
	});

	it('sets security headers on real Response objects', async () => {
		const event = mkEvent('/');
		const res = await handle({
			event,
			resolve: async () => new Response('ok')
		});
		expect(res.headers.get('x-content-type-options')).toBe('nosniff');
		expect(res.headers.get('x-frame-options')).toBe('DENY');
		expect(res.headers.get('referrer-policy')).toBe('same-origin');
		expect(res.headers.get('content-security-policy')).toBeNull();
	});

	it('sets security headers on 401 unauthorized API responses', async () => {
		h.authEnabled.mockReturnValue(true);
		h.isValidSession.mockReturnValue(false);
		const { res } = await run('/api/state');
		expect((res as Response).headers.get('x-content-type-options')).toBe('nosniff');
		expect((res as Response).headers.get('x-frame-options')).toBe('DENY');
		expect((res as Response).headers.get('referrer-policy')).toBe('same-origin');
		expect((res as Response).headers.get('content-security-policy')).toBeNull();
	});
});

describe('handle — demo mode', () => {
	it('bypasses auth checks, sets locals.authed=true, and applies demo framing CSP without X-Frame-Options', async () => {
		h.demoMode = true;
		h.authEnabled.mockReturnValue(true);
		h.isValidSession.mockReturnValue(false);

		const event = mkEvent('/');
		const res = await handle({
			event,
			resolve: async () => new Response('demo-ok', { headers: { 'X-Frame-Options': 'DENY' } })
		});

		expect(event.locals.authed).toBe(true);
		expect(h.authEnabled).not.toHaveBeenCalled();
		expect(h.isValidSession).not.toHaveBeenCalled();
		expect(res.headers.get('x-content-type-options')).toBe('nosniff');
		expect(res.headers.get('x-frame-options')).toBeNull();
		expect(res.headers.get('content-security-policy')).toBe(DEMO_FRAME_ANCESTORS_CSP);
		expect(res.headers.get('referrer-policy')).toBe('same-origin');
	});

	it('skips bootstrap() on module import when isDemoMode() is true', async () => {
		vi.resetModules();
		h.bootstrap.mockClear();
		h.demoMode = true;
		await import('./hooks.server');
		expect(h.bootstrap).not.toHaveBeenCalled();
	});
});
