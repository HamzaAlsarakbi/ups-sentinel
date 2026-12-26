import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => ({
	recordHeartbeat: vi.fn(),
	publishState: vi.fn()
}));

vi.mock('$lib/server/clients', () => ({ recordHeartbeat: h.recordHeartbeat }));
vi.mock('$lib/server/ups', () => ({ publishState: h.publishState }));

import { POST } from './+server';

function mkEvent(body: unknown, failJson = false) {
	return {
		request: {
			json: failJson ? async () => Promise.reject(new Error('bad')) : async () => body
		}
	} as unknown as Parameters<typeof POST>[0];
}

beforeEach(() => {
	vi.clearAllMocks();
});

describe('POST /api/clients/heartbeat', () => {
	it('returns 400 on null, malformed, missing, or non-string fields', async () => {
		for (const body of [
			null,
			[],
			{},
			{ id: 'c1' },
			{ token: 't' },
			{ id: 123, token: 't' },
			{ id: 'c1', token: 456 },
			{ id: 'c1', token: 't', version: 99 },
			{ id: 'c1', token: 't', version: 'x'.repeat(65) }
		]) {
			await expect(POST(mkEvent(body))).rejects.toMatchObject({ status: 400 });
		}
		await expect(POST(mkEvent(null, true))).rejects.toMatchObject({ status: 400 });
	});

	it('returns 401 on bad token', async () => {
		h.recordHeartbeat.mockReturnValue(false);
		await expect(POST(mkEvent({ id: 'c1', token: 'wrong' }))).rejects.toMatchObject({
			status: 401
		});
		expect(h.publishState).not.toHaveBeenCalled();
	});

	it('returns 200 and calls publishState() on valid heartbeat', async () => {
		h.recordHeartbeat.mockReturnValue(true);
		const res = await POST(mkEvent({ id: 'c1', token: 'good', version: '0.1.0' }));
		expect(res.status).toBe(200);
		expect(h.recordHeartbeat).toHaveBeenCalledWith('c1', 'good', '0.1.0');
		expect(h.publishState).toHaveBeenCalledOnce();
	});
});
