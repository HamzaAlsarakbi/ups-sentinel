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
		getClients: vi.fn(),
		addClient: vi.fn(),
		statusOf: vi.fn(),
		publishState: vi.fn()
	};
});

vi.mock('$lib/server/store', () => ({
	getClients: h.getClients,
	addClient: h.addClient,
	ValidationError: h.MockValidationError,
	sanitizeClient: (c: Client) => {
		const { agentToken, ...rest } = c;
		return { ...rest, hasAgentToken: Boolean(agentToken) };
	}
}));
vi.mock('$lib/server/clients', () => ({ statusOf: h.statusOf }));
vi.mock('$lib/server/ups', () => ({ publishState: h.publishState }));

import { GET, POST } from './+server';

function mkClient(over: Partial<Client> = {}): Client {
	return {
		id: 'c1',
		name: 'pi',
		mac: '',
		ip: '192.168.1.40',
		agentPort: 8765,
		agentToken: 'secret-tok',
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
	h.statusOf.mockReturnValue({
		id: 'c1',
		health: 'unknown',
		lastHeartbeat: null,
		agentVersion: null,
		reachable: false,
		lastShutdownAt: null,
		lastWakeAt: null
	});
});

describe('GET /api/clients', () => {
	it('returns clients with agentToken redacted and hasAgentToken set', async () => {
		h.getClients.mockReturnValue([mkClient(), mkClient({ id: 'c2', agentToken: '' })]);
		const res = await GET({} as Parameters<typeof GET>[0]);
		const data = await res.json();
		expect(data).toHaveLength(2);
		expect('agentToken' in data[0]).toBe(false);
		expect(data[0].hasAgentToken).toBe(true);
		expect(data[1].hasAgentToken).toBe(false);
	});
});

describe('POST /api/clients', () => {
	it('returns 400 on malformed/non-object body or ValidationError', async () => {
		const badReq = { request: { json: async () => null } } as unknown as Parameters<typeof POST>[0];
		await expect(POST(badReq)).rejects.toMatchObject({ status: 400 });

		h.addClient.mockRejectedValueOnce(new h.MockValidationError('name is required'));
		const req = {
			request: { json: async () => ({ name: '' }) }
		} as unknown as Parameters<typeof POST>[0];
		await expect(POST(req)).rejects.toMatchObject({ status: 400 });
		expect(h.publishState).not.toHaveBeenCalled();
	});

	it('allows an IP-only client, publishes state, and returns redacted 201', async () => {
		const created = mkClient({ mac: '', ip: '192.168.1.40', agentToken: 'tok123' });
		h.addClient.mockResolvedValueOnce(created);
		const req = {
			request: { json: async () => ({ name: 'pi', ip: '192.168.1.40', agentToken: 'tok123' }) }
		} as unknown as Parameters<typeof POST>[0];
		const res = await POST(req);
		expect(res.status).toBe(201);
		expect(h.publishState).toHaveBeenCalledOnce();
		const body = await res.json();
		expect('agentToken' in body).toBe(false);
		expect(body.hasAgentToken).toBe(true);
		expect(body.ip).toBe('192.168.1.40');
	});

	it('rethrows non-ValidationError failures from addClient', async () => {
		h.addClient.mockRejectedValueOnce(new Error('disk full'));
		const req = {
			request: { json: async () => ({ name: 'pi', ip: '192.168.1.40' }) }
		} as unknown as Parameters<typeof POST>[0];
		await expect(POST(req)).rejects.toThrow('disk full');
	});
});
