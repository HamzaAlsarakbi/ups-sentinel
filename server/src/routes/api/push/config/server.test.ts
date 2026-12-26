import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => ({
	ensureVapidKeys: vi.fn(),
	getPushPublicState: vi.fn()
}));

vi.mock('$lib/server/push', () => ({
	ensureVapidKeys: h.ensureVapidKeys,
	getPushPublicState: h.getPushPublicState
}));

import { GET } from './+server';

beforeEach(() => {
	vi.clearAllMocks();
});

describe('GET /api/push/config', () => {
	it('ensures VAPID keys exist and returns public push state', async () => {
		h.ensureVapidKeys.mockResolvedValueOnce({ configured: true });
		h.getPushPublicState.mockReturnValueOnce({
			configured: true,
			vapidPublicKey: 'pub-key',
			error: null,
			subscriptions: []
		});
		const res = await GET({} as Parameters<typeof GET>[0]);
		expect(h.ensureVapidKeys).toHaveBeenCalledOnce();
		expect(res.status).toBe(200);
		await expect(res.json()).resolves.toEqual({
			configured: true,
			vapidPublicKey: 'pub-key',
			error: null,
			subscriptions: []
		});
	});
});
