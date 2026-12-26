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
		getSettings: vi.fn(),
		updateSettings: vi.fn(),
		publishState: vi.fn()
	};
});

vi.mock('$lib/server/store', () => ({
	getSettings: h.getSettings,
	updateSettings: h.updateSettings,
	ValidationError: h.MockValidationError
}));
vi.mock('$lib/server/ups', () => ({ publishState: h.publishState }));

import { GET, PATCH } from './+server';

beforeEach(() => {
	vi.clearAllMocks();
});

describe('/api/settings', () => {
	it('GET returns current settings', async () => {
		h.getSettings.mockReturnValue({ autoShutdownEnabled: true });
		const res = await GET({} as Parameters<typeof GET>[0]);
		await expect(res.json()).resolves.toEqual({ autoShutdownEnabled: true });
	});

	it('PATCH returns 400 on malformed body or ValidationError', async () => {
		const bad = { request: { json: async () => null } } as unknown as Parameters<typeof PATCH>[0];
		await expect(PATCH(bad)).rejects.toMatchObject({ status: 400 });

		h.updateSettings.mockRejectedValueOnce(new h.MockValidationError('invalid chargeThresholdPct'));
		const invalid = {
			request: { json: async () => ({ chargeThresholdPct: 150 }) }
		} as unknown as Parameters<typeof PATCH>[0];
		await expect(PATCH(invalid)).rejects.toMatchObject({ status: 400 });
		expect(h.publishState).not.toHaveBeenCalled();
	});

	it('PATCH returns 200 and calls publishState() on valid patch', async () => {
		h.updateSettings.mockResolvedValueOnce({ autoShutdownEnabled: false });
		const req = {
			request: { json: async () => ({ autoShutdownEnabled: false }) }
		} as unknown as Parameters<typeof PATCH>[0];
		const res = await PATCH(req);
		expect(res.status).toBe(200);
		expect(h.publishState).toHaveBeenCalledOnce();
		await expect(res.json()).resolves.toEqual({ autoShutdownEnabled: false });
	});

	it('rethrows non-ValidationError failures from updateSettings', async () => {
		h.updateSettings.mockRejectedValueOnce(new Error('disk error'));
		const req = {
			request: { json: async () => ({ autoShutdownEnabled: false }) }
		} as unknown as Parameters<typeof PATCH>[0];
		await expect(PATCH(req)).rejects.toThrow('disk error');
	});
});
