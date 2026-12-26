import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => {
	class MockValidationError extends Error {
		constructor(message: string) {
			super(message);
			this.name = 'ValidationError';
		}
	}
	return {
		MockValidationError,
		validatePushEndpoint: vi.fn(),
		validatePushKeys: vi.fn(),
		upsertPushSubscription: vi.fn(),
		sanitizePushSubscription: vi.fn(),
		inferDeviceLabel: vi.fn(() => 'iPhone'),
		publishState: vi.fn()
	};
});

vi.mock('$lib/server/webpush', () => ({
	validatePushEndpoint: h.validatePushEndpoint,
	validatePushKeys: h.validatePushKeys
}));
vi.mock('$lib/server/store', () => ({
	upsertPushSubscription: h.upsertPushSubscription,
	sanitizePushSubscription: h.sanitizePushSubscription,
	ValidationError: h.MockValidationError
}));
vi.mock('$lib/server/push', () => ({
	inferDeviceLabel: h.inferDeviceLabel
}));
vi.mock('$lib/server/ups', () => ({
	publishState: h.publishState
}));

import { POST } from './+server';

function mkReq(body: unknown, ua = 'Mozilla/5.0 (iPhone)') {
	return {
		request: {
			json: async () => body,
			headers: new Headers({ 'user-agent': ua })
		}
	} as unknown as Parameters<typeof POST>[0];
}

beforeEach(() => {
	vi.clearAllMocks();
	h.validatePushEndpoint.mockReturnValue(true);
	h.validatePushKeys.mockReturnValue(true);
	h.inferDeviceLabel.mockReturnValue('iPhone');
});

describe('POST /api/push/subscribe', () => {
	it('returns 400 on invalid endpoint, invalid keys, or ValidationError', async () => {
		h.validatePushEndpoint.mockReturnValueOnce(false);
		await expect(
			POST(mkReq({ endpoint: 'http://bad', keys: { p256dh: 'a', auth: 'b' } }))
		).rejects.toMatchObject({ status: 400 });

		h.validatePushKeys.mockReturnValueOnce(false);
		await expect(
			POST(
				mkReq({ endpoint: 'https://web.push.apple.com/1', keys: { p256dh: 'bad', auth: 'bad' } })
			)
		).rejects.toMatchObject({ status: 400 });

		h.upsertPushSubscription.mockRejectedValueOnce(new h.MockValidationError('max 50'));
		await expect(
			POST(mkReq({ endpoint: 'https://web.push.apple.com/1', keys: { p256dh: 'a', auth: 'b' } }))
		).rejects.toMatchObject({ status: 400 });
		expect(h.publishState).not.toHaveBeenCalled();
	});

	it('defaults label from UA, upserts, calls publishState(), and returns 201 with sanitized subscription', async () => {
		const rawRecord = { id: 'sub-1', label: 'iPhone', endpoint: 'https://web.push.apple.com/1' };
		const sanitized = { id: 'sub-1', label: 'iPhone', endpointHost: 'web.push.apple.com' };
		h.upsertPushSubscription.mockResolvedValueOnce(rawRecord);
		h.sanitizePushSubscription.mockReturnValueOnce(sanitized);

		const res = await POST(
			mkReq({ endpoint: 'https://web.push.apple.com/1', keys: { p256dh: 'p', auth: 'a' } })
		);

		expect(res.status).toBe(201);
		expect(h.upsertPushSubscription).toHaveBeenCalledWith({
			endpoint: 'https://web.push.apple.com/1',
			keys: { p256dh: 'p', auth: 'a' },
			label: 'iPhone',
			userAgent: 'Mozilla/5.0 (iPhone)'
		});
		expect(h.publishState).toHaveBeenCalledOnce();
		await expect(res.json()).resolves.toEqual({ subscription: sanitized });
	});
});
