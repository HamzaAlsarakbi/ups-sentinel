import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => ({ authEnabled: vi.fn(), login: vi.fn() }));
vi.mock('$lib/server/auth', () => ({
	SESSION_COOKIE: 'sentinel_session',
	authEnabled: h.authEnabled,
	login: h.login
}));

import { POST } from './+server';

type Cookies = { set: ReturnType<typeof vi.fn> };

function mkEvent(over: { password?: string; url?: string } = {}) {
	const cookies: Cookies = { set: vi.fn() };
	const event = {
		request: { json: async () => ({ password: over.password ?? 'pw' }) },
		cookies,
		url: new URL(over.url ?? 'http://golem:3000/api/auth/login')
	};
	// The handler only uses request/cookies/url.
	return { event: event as unknown as Parameters<typeof POST>[0], cookies };
}

beforeEach(() => vi.clearAllMocks());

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

	it('sets a NON-secure cookie over plain HTTP (the LAN login fix)', async () => {
		h.authEnabled.mockReturnValue(true);
		h.login.mockReturnValue('tok123');
		const { event, cookies } = mkEvent({ url: 'http://golem:3000/api/auth/login' });
		await POST(event);
		expect(cookies.set).toHaveBeenCalledWith(
			'sentinel_session',
			'tok123',
			expect.objectContaining({ path: '/', httpOnly: true, sameSite: 'lax', secure: false })
		);
	});

	it('sets a secure cookie when served over HTTPS', async () => {
		h.authEnabled.mockReturnValue(true);
		h.login.mockReturnValue('tok123');
		const { event, cookies } = mkEvent({ url: 'https://sentinel.example.com/api/auth/login' });
		await POST(event);
		expect(cookies.set).toHaveBeenCalledWith(
			'sentinel_session',
			'tok123',
			expect.objectContaining({ secure: true })
		);
	});
});
