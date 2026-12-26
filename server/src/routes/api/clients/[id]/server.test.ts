import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Client } from '$lib/types';

const h = vi.hoisted(() => {
	class MockValidationError extends Error {
		constructor(message: string) {
			super(message);
			this.name = 'ValidationError';
		}
	}
	return {
		MockValidationError,
		updateClient: vi.fn(),
		deleteClient: vi.fn(),
		removeClientStatus: vi.fn(),
		publishState: vi.fn()
	};
});

vi.mock('$lib/server/store', () => ({
	updateClient: h.updateClient,
	deleteClient: h.deleteClient,
	ValidationError: h.MockValidationError,
	sanitizeClient: (c: Client) => {
		const { agentToken, ...rest } = c;
		return { ...rest, hasAgentToken: Boolean(agentToken) };
	}
}));
vi.mock('$lib/server/clients', () => ({ removeClientStatus: h.removeClientStatus }));
vi.mock('$lib/server/ups', () => ({ publishState: h.publishState }));

import { PATCH, DELETE } from './+server';

function mkClient(over: Partial<Client> = {}): Client {
	return {
		id: 'c1',
		name: 'box',
		mac: '01:02:03:04:05:06',
		ip: '192.168.1.50',
		agentPort: 8765,
		agentToken: 'existing-secret',
		broadcastAddr: '255.255.255.255',
		wolPort: 9,
		shutdownOrder: 100,
		shutdownDelaySec: 5,
		enabled: true,
		os: 'linux',
		notes: '',
		...over
	};
}

beforeEach(() => {
	vi.clearAllMocks();
});

describe('PATCH /api/clients/[id]', () => {
	it('preserves agentToken when omitted or empty string and redacts response', async () => {
		h.updateClient.mockResolvedValue(mkClient({ name: 'box2' }));

		const req1 = {
			params: { id: 'c1' },
			request: { json: async () => ({ name: 'box2', agentToken: '' }) }
		} as unknown as Parameters<typeof PATCH>[0];
		const res1 = await PATCH(req1);
		expect(h.updateClient).toHaveBeenCalledWith('c1', { name: 'box2' });
		expect(h.publishState).toHaveBeenCalledOnce();
		const body1 = await res1.json();
		expect('agentToken' in body1).toBe(false);
		expect(body1.hasAgentToken).toBe(true);

		vi.clearAllMocks();
		h.updateClient.mockResolvedValue(mkClient({ name: 'box3' }));
		const req2 = {
			params: { id: 'c1' },
			request: { json: async () => ({ name: 'box3' }) }
		} as unknown as Parameters<typeof PATCH>[0];
		await PATCH(req2);
		expect(h.updateClient).toHaveBeenCalledWith('c1', { name: 'box3' });
	});

	it('updates agentToken when non-empty string is provided', async () => {
		h.updateClient.mockResolvedValue(mkClient({ agentToken: 'new-secret' }));
		const req = {
			params: { id: 'c1' },
			request: { json: async () => ({ agentToken: 'new-secret' }) }
		} as unknown as Parameters<typeof PATCH>[0];
		const res = await PATCH(req);
		expect(h.updateClient).toHaveBeenCalledWith('c1', { agentToken: 'new-secret' });
		expect(res.status).toBe(200);
	});

	it('returns 400 on invalid body or ValidationError and 404 when missing', async () => {
		const bad = {
			params: { id: 'c1' },
			request: { json: async () => null }
		} as unknown as Parameters<typeof PATCH>[0];
		await expect(PATCH(bad)).rejects.toMatchObject({ status: 400 });

		h.updateClient.mockRejectedValueOnce(new h.MockValidationError('bad mac'));
		const invalid = {
			params: { id: 'c1' },
			request: { json: async () => ({ mac: 'nope' }) }
		} as unknown as Parameters<typeof PATCH>[0];
		await expect(PATCH(invalid)).rejects.toMatchObject({ status: 400 });

		h.updateClient.mockResolvedValueOnce(undefined);
		const missing = {
			params: { id: 'missing' },
			request: { json: async () => ({ name: 'x' }) }
		} as unknown as Parameters<typeof PATCH>[0];
		await expect(PATCH(missing)).rejects.toMatchObject({ status: 404 });
	});

	it('rethrows non-ValidationError failures from updateClient', async () => {
		h.updateClient.mockRejectedValueOnce(new Error('io error'));
		const req = {
			params: { id: 'c1' },
			request: { json: async () => ({ name: 'x' }) }
		} as unknown as Parameters<typeof PATCH>[0];
		await expect(PATCH(req)).rejects.toThrow('io error');
	});
});

describe('DELETE /api/clients/[id]', () => {
	it('returns 404 if client does not exist', async () => {
		h.deleteClient.mockResolvedValueOnce(false);
		const req = { params: { id: 'nope' } } as unknown as Parameters<typeof DELETE>[0];
		await expect(DELETE(req)).rejects.toMatchObject({ status: 404 });
		expect(h.removeClientStatus).not.toHaveBeenCalled();
	});

	it('removes runtime status and publishes state on delete', async () => {
		h.deleteClient.mockResolvedValueOnce(true);
		const req = { params: { id: 'c1' } } as unknown as Parameters<typeof DELETE>[0];
		const res = await DELETE(req);
		expect(res.status).toBe(200);
		expect(h.removeClientStatus).toHaveBeenCalledWith('c1');
		expect(h.publishState).toHaveBeenCalledOnce();
	});
});
