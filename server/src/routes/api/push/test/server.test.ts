import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => ({
	ensureVapidKeys: vi.fn(),
	sendTestNotification: vi.fn(),
	getPushSubscriptions: vi.fn(),
	getPushSubscription: vi.fn()
}));

vi.mock('$lib/server/push', () => ({
	ensureVapidKeys: h.ensureVapidKeys,
	sendTestNotification: h.sendTestNotification
}));
vi.mock('$lib/server/store', () => ({
	getPushSubscriptions: h.getPushSubscriptions,
	getPushSubscription: h.getPushSubscription
}));

import { POST } from './+server';

function mkReq(body?: unknown) {
	return {
		request: {
			json: async () => {
				if (body === undefined) throw new Error('empty');
				return body;
			}
		}
	} as unknown as Parameters<typeof POST>[0];
}

beforeEach(() => {
	vi.clearAllMocks();
	h.ensureVapidKeys.mockResolvedValue({ configured: true, error: null });
	h.getPushSubscriptions.mockReturnValue([{ id: 's1' }]);
	h.getPushSubscription.mockImplementation((id: string) =>
		id === 's1' ? { id: 's1' } : undefined
	);
});

describe('POST /api/push/test', () => {
	it('returns 400 when push is unconfigured or no subscriptions exist', async () => {
		h.ensureVapidKeys.mockResolvedValueOnce({ configured: false, error: 'Bad VAPID' });
		await expect(POST(mkReq())).rejects.toMatchObject({ status: 400 });

		h.getPushSubscriptions.mockReturnValueOnce([]);
		await expect(POST(mkReq())).rejects.toMatchObject({ status: 400 });

		await expect(POST(mkReq({ id: 123 }))).rejects.toMatchObject({ status: 400 });
	});

	it('returns 404 when a specific subscription id does not exist', async () => {
		await expect(POST(mkReq({ id: 'missing' }))).rejects.toMatchObject({ status: 404 });
	});

	it('sends test notification to all or a single id and returns delivery summary', async () => {
		h.sendTestNotification.mockResolvedValueOnce({
			sent: 1,
			failed: 0,
			removed: 0,
			results: [{ id: 's1', label: 'iPhone', ok: true, status: 201, gone: false }]
		});
		const res = await POST(mkReq({ id: 's1' }));
		expect(res.status).toBe(200);
		expect(h.sendTestNotification).toHaveBeenCalledWith('s1');
		await expect(res.json()).resolves.toMatchObject({ ok: true, sent: 1, failed: 0, removed: 0 });
	});
});
