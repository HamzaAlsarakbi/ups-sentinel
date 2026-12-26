import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => ({
	getClient: vi.fn(),
	wake: vi.fn(),
	publishState: vi.fn()
}));

vi.mock('$lib/server/store', () => ({ getClient: h.getClient }));
vi.mock('$lib/server/clients', () => ({ wake: h.wake }));
vi.mock('$lib/server/ups', () => ({ publishState: h.publishState }));

import { POST } from './+server';

function mkEvent(id = 'c1') {
	return { params: { id } } as unknown as Parameters<typeof POST>[0];
}

beforeEach(() => {
	vi.clearAllMocks();
});

describe('POST /api/clients/[id]/wake', () => {
	it('returns 404 when client does not exist', async () => {
		h.getClient.mockReturnValue(undefined);
		await expect(POST(mkEvent('missing'))).rejects.toMatchObject({ status: 404 });
		expect(h.wake).not.toHaveBeenCalled();
	});

	it('returns 400 when client has no MAC address', async () => {
		h.getClient.mockReturnValue({ id: 'c1', name: 'pi', mac: '' });
		await expect(POST(mkEvent('c1'))).rejects.toMatchObject({ status: 400 });
		expect(h.wake).not.toHaveBeenCalled();
	});

	it('calls wake and publishState and returns 200 { ok: true }', async () => {
		const client = { id: 'c1', name: 'box', mac: 'aa:bb:cc:dd:ee:ff' };
		h.getClient.mockReturnValue(client);
		h.wake.mockResolvedValue(undefined);

		const res = await POST(mkEvent('c1'));
		expect(res.status).toBe(200);
		await expect(res.json()).resolves.toEqual({ ok: true });
		expect(h.wake).toHaveBeenCalledWith(client);
		expect(h.publishState).toHaveBeenCalledOnce();
	});

	it('returns 400 on Invalid MAC error from wake', async () => {
		h.getClient.mockReturnValue({ id: 'c1', name: 'box', mac: 'bad-mac' });
		h.wake.mockRejectedValue(new Error('Invalid MAC address: bad-mac'));

		await expect(POST(mkEvent('c1'))).rejects.toMatchObject({ status: 400 });
		expect(h.publishState).not.toHaveBeenCalled();
	});

	it('returns 500 on non-MAC error from wake', async () => {
		h.getClient.mockReturnValue({ id: 'c1', name: 'box', mac: 'aa:bb:cc:dd:ee:ff' });
		h.wake.mockRejectedValue(new Error('UDP bind failed'));

		await expect(POST(mkEvent('c1'))).rejects.toMatchObject({
			status: 500,
			body: { message: 'UDP bind failed' }
		});
		expect(h.publishState).not.toHaveBeenCalled();
	});
});
