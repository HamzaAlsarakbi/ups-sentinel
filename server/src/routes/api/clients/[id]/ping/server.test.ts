import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => ({ getClient: vi.fn(), ping: vi.fn(), publishState: vi.fn() }));
vi.mock('$lib/server/store', () => ({ getClient: h.getClient }));
vi.mock('$lib/server/clients', () => ({ ping: h.ping }));
vi.mock('$lib/server/ups', () => ({ publishState: h.publishState }));

import { POST } from './+server';

function mkEvent(id = 'abc') {
	return { params: { id } } as unknown as Parameters<typeof POST>[0];
}

beforeEach(() => vi.clearAllMocks());

describe('POST /api/clients/[id]/ping', () => {
	it('404s for an unknown client', async () => {
		h.getClient.mockReturnValue(undefined);
		await expect(POST(mkEvent())).rejects.toMatchObject({ status: 404 });
		expect(h.ping).not.toHaveBeenCalled();
		expect(h.publishState).not.toHaveBeenCalled();
	});

	it('400s when the client has no IP', async () => {
		h.getClient.mockReturnValue({ id: 'abc', name: 'box', ip: '' });
		await expect(POST(mkEvent())).rejects.toMatchObject({ status: 400 });
		expect(h.ping).not.toHaveBeenCalled();
		expect(h.publishState).not.toHaveBeenCalled();
	});

	it('returns the ping result for a reachable agent', async () => {
		const client = { id: 'abc', name: 'box', ip: '192.168.1.50' };
		h.getClient.mockReturnValue(client);
		h.ping.mockResolvedValue({
			ok: true,
			status: 200,
			version: '1.0.0',
			hostname: 'box',
			latencyMs: 12,
			error: null
		});
		const res = await POST(mkEvent());
		expect(h.ping).toHaveBeenCalledWith(client);
		expect(h.publishState).toHaveBeenCalledOnce();
		expect(res.status).toBe(200);
		await expect(res.json()).resolves.toMatchObject({ ok: true, latencyMs: 12, version: '1.0.0' });
	});

	it('still returns 200 with ok:false for an unreachable agent', async () => {
		h.getClient.mockReturnValue({ id: 'abc', name: 'box', ip: '192.168.1.50' });
		h.ping.mockResolvedValue({
			ok: false,
			status: null,
			version: null,
			hostname: null,
			latencyMs: 4000,
			error: 'timed out'
		});
		const res = await POST(mkEvent());
		expect(h.publishState).toHaveBeenCalledOnce();
		expect(res.status).toBe(200);
		await expect(res.json()).resolves.toMatchObject({ ok: false, error: 'timed out' });
	});
});
