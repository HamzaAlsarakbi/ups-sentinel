import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => ({ authEnabled: vi.fn(), login: vi.fn() }));
vi.mock('$lib/server/auth', () => ({
	SESSION_COOKIE: 'sentinel_session',
	authEnabled: h.authEnabled,
	login: h.login
}));

// The `secure` flag is now driven by config, not url.protocol — the latter is
// unreliable under adapter-node (defaults to "https:" even on plain HTTP).
const cfg = vi.hoisted(() => ({ config: { cookieSecure: false } }));
vi.mock('$lib/server/config', () => cfg);

import { POST } from './+server';

type Cookies = { set: ReturnType<typeof vi.fn> };

function mkEvent(over: { password?: string } = {}) {
	const cookies: Cookies = { set: vi.fn() };
	const event = {
		request: { json: async () => ({ password: over.password ?? 'pw' }) },
		cookies
	};
	// The handler only uses request/cookies.
	return { event: event as unknown as Parameters<typeof POST>[0], cookies };
}

beforeEach(() => {
	vi.clearAllMocks();
	cfg.config.cookieSecure = false;
});

describe('POST /api/auth/login', () => {
	it('returns ok without a cookie when auth is disabled', async () => {
		h.authEnabled.mockReturnValue(false);
		const { event, cookies } = mkEvent();
		const res = await POST(event);
		expect(res.status).toBe(200);
		expect(cookies.set).not.toHaveBeenCalled();
	});

	it('rejects an invalid password with 401', async () => {
		h.authEnabled.mockReturnValue(true);
		h.login.mockReturnValue(null);
		const { event } = mkEvent({ password: 'wrong' });
		await expect(POST(event)).rejects.toMatchObject({ status: 401 });
	});

	it('tolerates a malformed JSON body and rejects as a bad password', async () => {
		h.authEnabled.mockReturnValue(true);
		h.login.mockReturnValue(null);
		const cookies: Cookies = { set: vi.fn() };
		const event = {
			request: { json: async () => Promise.reject(new Error('bad json')) },
			cookies
		} as unknown as Parameters<typeof POST>[0];
		await expect(POST(event)).rejects.toMatchObject({ status: 401 });
		// Falls back to login(""), never sets a cookie.
		expect(h.login).toHaveBeenCalledWith('');
		expect(cookies.set).not.toHaveBeenCalled();
	});

	it('sets a NON-secure cookie by default (the LAN-over-HTTP login fix)', async () => {
		h.authEnabled.mockReturnValue(true);
		h.login.mockReturnValue('tok123');
		cfg.config.cookieSecure = false;
		const { event, cookies } = mkEvent();
		const res = await POST(event);
		expect(res.status).toBe(200);
		expect(cookies.set).toHaveBeenCalledWith(
			'sentinel_session',
			'tok123',
			expect.objectContaining({
				path: '/',
				httpOnly: true,
				sameSite: 'lax',
				secure: false,
				maxAge: 60 * 60 * 24 * 30
			})
		);
	});

	it('sets a Secure cookie when COOKIE_SECURE is enabled (HTTPS deploys)', async () => {
		h.authEnabled.mockReturnValue(true);
		h.login.mockReturnValue('tok123');
		cfg.config.cookieSecure = true;
		const { event, cookies } = mkEvent();
		await POST(event);
		expect(cookies.set).toHaveBeenCalledWith(
			'sentinel_session',
			'tok123',
			expect.objectContaining({ secure: true })
		);
	});

	it('coerces a missing password field to an empty string', async () => {
		h.authEnabled.mockReturnValue(true);
		h.login.mockReturnValue(null);
		const cookies: Cookies = { set: vi.fn() };
		const event = {
			request: { json: async () => ({}) },
			cookies
		} as unknown as Parameters<typeof POST>[0];
		await expect(POST(event)).rejects.toMatchObject({ status: 401 });
		expect(h.login).toHaveBeenCalledWith('');
	});
});
