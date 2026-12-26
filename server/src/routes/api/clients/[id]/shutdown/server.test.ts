import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => ({
	getClient: vi.fn(),
	shutdown: vi.fn(),
	publishState: vi.fn()
}));

vi.mock('$lib/server/store', () => ({ getClient: h.getClient }));
vi.mock('$lib/server/clients', () => ({ shutdown: h.shutdown }));
vi.mock('$lib/server/ups', () => ({ publishState: h.publishState }));

import { POST } from './+server';

function mkEvent(id = 'c1') {
	return { params: { id } } as unknown as Parameters<typeof POST>[0];
}

beforeEach(() => {
	vi.clearAllMocks();
});

describe('POST /api/clients/[id]/shutdown', () => {
	it('returns 404 when client does not exist', async () => {
		h.getClient.mockReturnValue(undefined);
		await expect(POST(mkEvent('missing'))).rejects.toMatchObject({ status: 404 });
		expect(h.shutdown).not.toHaveBeenCalled();
		expect(h.publishState).not.toHaveBeenCalled();
	});

	it('calls shutdown and publishState and returns 200 { ok: true }', async () => {
		const client = { id: 'c1', name: 'box', ip: '192.168.1.50', agentToken: 'tok' };
		h.getClient.mockReturnValue(client);
		h.shutdown.mockResolvedValue(undefined);

		const res = await POST(mkEvent('c1'));
		expect(res.status).toBe(200);
		await expect(res.json()).resolves.toEqual({ ok: true });
		expect(h.shutdown).toHaveBeenCalledWith(client);
		expect(h.publishState).toHaveBeenCalledOnce();
	});

	it('returns 502 without publishState when shutdown rejects', async () => {
		const client = { id: 'c1', name: 'box', ip: '192.168.1.50', agentToken: 'tok' };
		h.getClient.mockReturnValue(client);
		h.shutdown.mockRejectedValue(new Error('agent returned 503'));

		await expect(POST(mkEvent('c1'))).rejects.toMatchObject({
			status: 502,
			body: { message: 'agent returned 503' }
		});
		expect(h.publishState).not.toHaveBeenCalled();
	});
});
