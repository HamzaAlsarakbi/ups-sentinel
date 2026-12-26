import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => ({
	deletePushSubscriptionByEndpoint: vi.fn(),
	publishState: vi.fn()
}));

vi.mock('$lib/server/store', () => ({
	deletePushSubscriptionByEndpoint: h.deletePushSubscriptionByEndpoint
}));
vi.mock('$lib/server/ups', () => ({
	publishState: h.publishState
}));

import { POST } from './+server';

function mkReq(body: unknown) {
	return { request: { json: async () => body } } as unknown as Parameters<typeof POST>[0];
}

beforeEach(() => {
	vi.clearAllMocks();
});

describe('POST /api/push/unsubscribe', () => {
	it('returns 400 when endpoint is missing or not a string', async () => {
		await expect(POST(mkReq({}))).rejects.toMatchObject({ status: 400 });
		await expect(POST(mkReq({ endpoint: '' }))).rejects.toMatchObject({ status: 400 });
		await expect(POST(mkReq({ endpoint: 123 }))).rejects.toMatchObject({ status: 400 });
	});

	it('deletes by endpoint, calls publishState(), and returns removed status', async () => {
		h.deletePushSubscriptionByEndpoint.mockResolvedValueOnce(true);
		const res = await POST(mkReq({ endpoint: 'https://web.push.apple.com/1' }));
		expect(res.status).toBe(200);
		expect(h.deletePushSubscriptionByEndpoint).toHaveBeenCalledWith('https://web.push.apple.com/1');
		expect(h.publishState).toHaveBeenCalledOnce();
		await expect(res.json()).resolves.toEqual({ ok: true, removed: true });
	});
});
