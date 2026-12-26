import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => ({
	deletePushSubscription: vi.fn(),
	publishState: vi.fn()
}));

vi.mock('$lib/server/store', () => ({
	deletePushSubscription: h.deletePushSubscription
}));
vi.mock('$lib/server/ups', () => ({
	publishState: h.publishState
}));

import { DELETE } from './+server';

beforeEach(() => {
	vi.clearAllMocks();
});

describe('DELETE /api/push/subscriptions/[id]', () => {
	it('returns 404 when subscription is not found', async () => {
		h.deletePushSubscription.mockResolvedValueOnce(false);
		await expect(
			DELETE({ params: { id: 'missing' } } as Parameters<typeof DELETE>[0])
		).rejects.toMatchObject({ status: 404 });
		expect(h.publishState).not.toHaveBeenCalled();
	});

	it('deletes subscription, calls publishState(), and returns ok', async () => {
		h.deletePushSubscription.mockResolvedValueOnce(true);
		const res = await DELETE({ params: { id: 'sub-1' } } as Parameters<typeof DELETE>[0]);
		expect(res.status).toBe(200);
		expect(h.deletePushSubscription).toHaveBeenCalledWith('sub-1');
		expect(h.publishState).toHaveBeenCalledOnce();
		await expect(res.json()).resolves.toEqual({ ok: true });
	});
});
