import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => ({
	authEnabled: vi.fn(),
	login: vi.fn(),
	checkLoginRateLimit: vi.fn(),
	recordLoginFailure: vi.fn(),
	clearLoginFailures: vi.fn()
}));
vi.mock('$lib/server/auth', () => ({
	SESSION_COOKIE: 'sentinel_session',
	authEnabled: h.authEnabled,
	login: h.login,
	checkLoginRateLimit: h.checkLoginRateLimit,
	recordLoginFailure: h.recordLoginFailure,
	clearLoginFailures: h.clearLoginFailures
}));

// The `secure` flag is now driven by config, not url.protocol — the latter is
// unreliable under adapter-node (defaults to "https:" even on plain HTTP).
const cfg = vi.hoisted(() => ({ config: { cookieSecure: false } }));
vi.mock('$lib/server/config', () => cfg);

import { POST } from './+server';

type Cookies = { set: ReturnType<typeof vi.fn> };

function mkEvent(over: { password?: string; ip?: string; body?: unknown } = {}) {
	const cookies: Cookies = { set: vi.fn() };
	const hasBody = 'body' in over;
	const event = {
		request: { json: async () => (hasBody ? over.body : { password: over.password ?? 'pw' }) },
		cookies,
		getClientAddress: () => over.ip ?? '127.0.0.1'
	};
	return { event: event as unknown as Parameters<typeof POST>[0], cookies };
}

beforeEach(() => {
	vi.clearAllMocks();
	cfg.config.cookieSecure = false;
	h.checkLoginRateLimit.mockReturnValue(true);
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

	it('returns 401 (no 500 TypeError) when JSON body is null or an array', async () => {
		h.authEnabled.mockReturnValue(true);
		h.login.mockReturnValue(null);
		for (const body of [null, ['pw'], 'string', 42]) {
			const { event } = mkEvent({ body });
			await expect(POST(event)).rejects.toMatchObject({ status: 401 });
		}
	});

	it('returns 429 when the client IP is rate-limited', async () => {
		h.authEnabled.mockReturnValue(true);
		h.checkLoginRateLimit.mockReturnValue(false);
		const { event } = mkEvent({ ip: '10.0.0.5' });
		await expect(POST(event)).rejects.toMatchObject({ status: 429 });
		expect(h.login).not.toHaveBeenCalled();
	});

	it('records failure on bad password and clears failures on successful login', async () => {
		h.authEnabled.mockReturnValue(true);
		h.login.mockReturnValue(null);
		await expect(POST(mkEvent({ password: 'bad', ip: '10.0.0.7' }).event)).rejects.toMatchObject({
			status: 401
		});
		expect(h.recordLoginFailure).toHaveBeenCalledWith('10.0.0.7');

		h.login.mockReturnValue('tok-ok');
		const res = await POST(mkEvent({ password: 'good', ip: '10.0.0.7' }).event);
		expect(res.status).toBe(200);
		expect(h.clearLoginFailures).toHaveBeenCalledWith('10.0.0.7');
	});

	it('falls back to "unknown" rate-limit key when getClientAddress throws', async () => {
		h.authEnabled.mockReturnValue(true);
		h.login.mockReturnValue(null);
		const event = {
			request: { json: async () => ({ password: 'bad' }) },
			cookies: { set: vi.fn() },
			getClientAddress: () => {
				throw new Error('no client address');
			}
		} as unknown as Parameters<typeof POST>[0];

		await expect(POST(event)).rejects.toMatchObject({ status: 401 });
		expect(h.checkLoginRateLimit).toHaveBeenCalledWith('unknown');
		expect(h.recordLoginFailure).toHaveBeenCalledWith('unknown');
	});
});
