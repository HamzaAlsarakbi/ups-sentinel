import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => ({ logout: vi.fn() }));
vi.mock('$lib/server/auth', () => ({
	SESSION_COOKIE: 'sentinel_session',
	logout: h.logout
}));

import { POST } from './+server';

beforeEach(() => vi.clearAllMocks());

describe('POST /api/auth/logout', () => {
	it('clears the session token and deletes the cookie', async () => {
		const cookies = { get: vi.fn().mockReturnValue('tok123'), delete: vi.fn() };
		const event = { cookies } as unknown as Parameters<typeof POST>[0];
		const res = await POST(event);
		expect(res.status).toBe(200);
		expect(h.logout).toHaveBeenCalledWith('tok123');
		expect(cookies.delete).toHaveBeenCalledWith('sentinel_session', { path: '/' });
	});
});
