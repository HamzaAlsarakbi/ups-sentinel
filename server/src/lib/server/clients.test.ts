import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { Client } from '$lib/types';

// --- mocks for clients.ts dependencies ---
vi.mock('./config', () => ({ config: { heartbeatTimeoutMs: 45000 } }));
vi.mock('./events', () => ({ bus: { log: vi.fn() } }));

const sendMagicPacket = vi.fn().mockResolvedValue(undefined);
vi.mock('./wol', () => ({ sendMagicPacket: (...a: unknown[]) => sendMagicPacket(...a) }));

const getClient = vi.fn();
const getClients = vi.fn(() => [] as Client[]);
vi.mock('./store', () => ({
	getClient: (id: string) => getClient(id),
	getClients: () => getClients()
}));

// Fake net.Socket whose connect() outcome is steered by `netState.probeResult`.
// Held in vi.hoisted so the hoisted vi.mock factory can reach it without a TDZ.
const netState = vi.hoisted(() => ({ probeResult: 'connect' as 'connect' | 'timeout' | 'error' }));
vi.mock('node:net', () => {
	class FakeNetSocket {
		h: Record<string, () => void> = {};
		setTimeout() {}
		once(ev: string, cb: () => void) {
			this.h[ev] = cb;
			return this;
		}
		connect() {
			queueMicrotask(() => this.h[netState.probeResult]?.());
		}
		destroy() {}
	}
	return { default: { Socket: FakeNetSocket } };
});

import {
	recordHeartbeat,
	statusOf,
	refreshReachability,
	wake,
	shutdown,
	ping,
	removeClientStatus
} from './clients';

function mkClient(over: Partial<Client> = {}): Client {
	return {
		id: 'id-' + Math.random().toString(36).slice(2),
		name: 'box',
		mac: '01:02:03:04:05:06',
		ip: '192.168.1.50',
		agentPort: 8765,
		agentToken: 'tok',
		broadcastAddr: '255.255.255.255',
		wolPort: 9,
		shutdownOrder: 100,
		shutdownDelaySec: 0,
		enabled: true,
		os: 'linux',
		notes: '',
		...over
	};
}

beforeEach(() => {
	vi.clearAllMocks();
	netState.probeResult = 'connect';
});

describe('recordHeartbeat', () => {
	it('returns false for an unknown client', () => {
		getClient.mockReturnValue(undefined);
		expect(recordHeartbeat('nope', 'tok')).toBe(false);
	});

	it('returns false on a wrong token', () => {
		const c = mkClient();
		getClient.mockReturnValue(c);
		expect(recordHeartbeat(c.id, 'wrong')).toBe(false);
	});

	it('accepts a correct token and marks the client online and reachable', () => {
		const c = mkClient();
		getClient.mockReturnValue(c);
		expect(recordHeartbeat(c.id, 'tok', '1.2.3')).toBe(true);
		const status = statusOf(c);
		expect(status.health).toBe('online');
		expect(status.reachable).toBe(true);
		expect(status.agentVersion).toBe('1.2.3');
		expect(status.lastHeartbeat).toBeTypeOf('number');
	});

	it('rejects different-length tokens without throwing', () => {
		const c = mkClient({ agentToken: 'short' });
		getClient.mockReturnValue(c);
		expect(recordHeartbeat(c.id, 'much-longer-token')).toBe(false);
	});

	it('rejects heartbeat when stored agentToken is empty and preserves agentVersion when omitted', () => {
		const emptyTok = mkClient({ agentToken: '' });
		getClient.mockReturnValue(emptyTok);
		expect(recordHeartbeat(emptyTok.id, '')).toBe(false);

		const c = mkClient({ agentToken: 'tok' });
		getClient.mockReturnValue(c);
		expect(recordHeartbeat(c.id, 'tok', '1.0.0')).toBe(true);
		expect(recordHeartbeat(c.id, 'tok')).toBe(true);
		expect(statusOf(c).agentVersion).toBe('1.0.0');
	});
});

describe('statusOf', () => {
	it('is unknown for a client with no heartbeat and no probe', () => {
		expect(statusOf(mkClient()).health).toBe('unknown');
	});

	it('transitions online -> offline after heartbeat expires or probe fails, while IP-less stays unknown', async () => {
		vi.useFakeTimers();
		try {
			const c = mkClient();
			getClient.mockReturnValue(c);
			recordHeartbeat(c.id, 'tok');
			expect(statusOf(c).health).toBe('online');

			vi.advanceTimersByTime(46_000);
			netState.probeResult = 'timeout';
			getClients.mockReturnValue([c]);
			await refreshReachability();
			expect(statusOf(c).health).toBe('offline');

			// Never seen via heartbeat, probed unreachable -> offline
			const c2 = mkClient({ ip: '10.0.0.22' });
			netState.probeResult = 'error';
			getClients.mockReturnValue([c2]);
			await refreshReachability();
			expect(statusOf(c2).health).toBe('offline');

			// IP-less client stays unknown even after refreshReachability
			const c3 = mkClient({ ip: '' });
			getClients.mockReturnValue([c3]);
			await refreshReachability();
			expect(statusOf(c3).health).toBe('unknown');
		} finally {
			vi.useRealTimers();
		}
	});

	it('removeClientStatus clears tracked state back to unknown', () => {
		const c = mkClient();
		getClient.mockReturnValue(c);
		recordHeartbeat(c.id, 'tok', '1.0.0');
		expect(statusOf(c).health).toBe('online');
		removeClientStatus(c.id);
		expect(statusOf(c).health).toBe('unknown');
		expect(statusOf(c).lastHeartbeat).toBeNull();
	});
});

describe('refreshReachability', () => {
	it('marks reachable without probing when a heartbeat is fresh', async () => {
		const c = mkClient();
		getClient.mockReturnValue(c);
		recordHeartbeat(c.id, 'tok');
		getClients.mockReturnValue([c]);
		await refreshReachability();
		expect(statusOf(c).reachable).toBe(true);
	});

	it('probes the agent port and reports a successful connection', async () => {
		const c = mkClient();
		netState.probeResult = 'connect';
		getClients.mockReturnValue([c]);
		await refreshReachability();
		expect(statusOf(c).reachable).toBe(true);
	});

	it('reports unreachable when the probe times out', async () => {
		const c = mkClient({ ip: '10.0.0.9' });
		netState.probeResult = 'timeout';
		getClients.mockReturnValue([c]);
		await refreshReachability();
		expect(statusOf(c).reachable).toBe(false);
	});

	it('treats a client with no IP as unreachable', async () => {
		const c = mkClient({ ip: '' });
		getClients.mockReturnValue([c]);
		await refreshReachability();
		expect(statusOf(c).reachable).toBe(false);
	});
});

describe('wake', () => {
	it('sends a magic packet to the client MAC with its WoL settings', async () => {
		const c = mkClient({ broadcastAddr: '192.168.1.255', wolPort: 7 });
		await wake(c);
		expect(sendMagicPacket).toHaveBeenCalledWith(c.mac, { address: '192.168.1.255', port: 7 });
		expect(statusOf(c).lastWakeAt).toBeTypeOf('number');
	});

	it('falls back to default broadcast address and port 9 when unset', async () => {
		const c = mkClient({ broadcastAddr: '', wolPort: 0 });
		await wake(c);
		expect(sendMagicPacket).toHaveBeenCalledWith(c.mac, { address: '255.255.255.255', port: 9 });
		expect(statusOf(c).lastWakeAt).toBeTypeOf('number');
	});
});

describe('shutdown', () => {
	it('throws when the client has no IP', async () => {
		await expect(shutdown(mkClient({ ip: '' }))).rejects.toThrow(/no IP/);
	});

	it('throws when the client has no agent token', async () => {
		await expect(shutdown(mkClient({ agentToken: '' }))).rejects.toThrow(/no agent token/);
	});

	it('POSTs to the agent and succeeds on a 2xx', async () => {
		const fetchMock = vi.fn().mockResolvedValue({ ok: true });
		vi.stubGlobal('fetch', fetchMock);
		const c = mkClient();
		await shutdown(c);
		expect(fetchMock).toHaveBeenCalledWith(
			'http://192.168.1.50:8765/shutdown',
			expect.objectContaining({
				method: 'POST',
				headers: { authorization: 'Bearer tok' }
			})
		);
		expect(statusOf(c).lastShutdownAt).toBeTypeOf('number');
		vi.unstubAllGlobals();
	});

	it('throws when the agent returns a non-2xx', async () => {
		const fetchMock = vi.fn().mockResolvedValue({
			ok: false,
			status: 503,
			text: async () => 'busy'
		});
		vi.stubGlobal('fetch', fetchMock);
		await expect(shutdown(mkClient())).rejects.toThrow(/503/);
		vi.unstubAllGlobals();
	});

	it('handles res.text() failure and network/abort errors cleanly', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({
				ok: false,
				status: 500,
				text: async () => Promise.reject(new Error('stream broken'))
			})
		);
		await expect(shutdown(mkClient())).rejects.toThrow('agent returned 500');

		vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('EHOSTUNREACH')));
		await expect(shutdown(mkClient())).rejects.toThrow('EHOSTUNREACH');

		const abortErr = new Error('aborted');
		abortErr.name = 'AbortError';
		vi.stubGlobal('fetch', vi.fn().mockRejectedValue(abortErr));
		await expect(shutdown(mkClient())).rejects.toThrow('aborted');
		vi.unstubAllGlobals();
	});
});

describe('ping', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('throws when the client has no IP', async () => {
		await expect(ping(mkClient({ ip: '' }))).rejects.toThrow(/no IP/);
	});

	it('GETs the agent /status and reports reachable with latency and version', async () => {
		const fetchMock = vi.fn().mockResolvedValue({
			ok: true,
			status: 200,
			json: async () => ({ status: 'ok', version: '1.2.3', hostname: 'test-box' })
		});
		vi.stubGlobal('fetch', fetchMock);
		const c = mkClient();
		const r = await ping(c);
		expect(fetchMock).toHaveBeenCalledWith(
			'http://192.168.1.50:8765/status',
			expect.objectContaining({ signal: expect.anything() })
		);
		expect(r.ok).toBe(true);
		expect(r.version).toBe('1.2.3');
		expect(r.hostname).toBe('test-box');
		expect(r.latencyMs).toBeTypeOf('number');
		// A successful ping marks the client reachable (so the badge flips online)
		// and records the reported agent version.
		const st = statusOf(c);
		expect(st.reachable).toBe(true);
		expect(st.agentVersion).toBe('1.2.3');
	});

	it('reports unreachable (ok:false) when the agent returns a non-2xx', async () => {
		const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });
		vi.stubGlobal('fetch', fetchMock);
		const c = mkClient();
		const r = await ping(c);
		expect(r.ok).toBe(false);
		expect(r.status).toBe(500);
		expect(r.error).toMatch(/500/);
		expect(statusOf(c).reachable).toBe(false);
	});

	it('reports unreachable when the connection fails, without throwing', async () => {
		const fetchMock = vi.fn().mockRejectedValue(new Error('ECONNREFUSED'));
		vi.stubGlobal('fetch', fetchMock);
		const c = mkClient();
		const r = await ping(c);
		expect(r.ok).toBe(false);
		expect(r.status).toBeNull();
		expect(r.error).toMatch(/ECONNREFUSED/);
		expect(statusOf(c).reachable).toBe(false);
	});

	it('maps an aborted (timed-out) request to a friendly reason', async () => {
		const abortErr = new Error('aborted');
		abortErr.name = 'AbortError';
		const fetchMock = vi.fn().mockRejectedValue(abortErr);
		vi.stubGlobal('fetch', fetchMock);
		const r = await ping(mkClient());
		expect(r.ok).toBe(false);
		expect(r.error).toBe('timed out');
	});

	it('extracts err.cause.code on fetch failure and tolerates malformed 200 JSON body', async () => {
		const causeErr = Object.assign(new Error('fetch failed'), {
			cause: { code: 'EHOSTUNREACH' }
		});
		vi.stubGlobal('fetch', vi.fn().mockRejectedValue(causeErr));
		const failed = await ping(mkClient());
		expect(failed.ok).toBe(false);
		expect(failed.error).toBe('EHOSTUNREACH');

		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({
				ok: true,
				status: 200,
				json: async () => Promise.reject(new SyntaxError('bad json'))
			})
		);
		const c = mkClient();
		const okRes = await ping(c);
		expect(okRes.ok).toBe(true);
		expect(okRes.version).toBeNull();
		expect(okRes.hostname).toBeNull();
		expect(statusOf(c).reachable).toBe(true);
	});

	it('brackets IPv6 hosts and rejects malformed host/port in shutdown and ping', async () => {
		const fetchMock = vi.fn().mockResolvedValue({
			ok: true,
			status: 200,
			json: async () => ({ status: 'ok', version: '1.0.0', hostname: 'v6' }),
			body: { cancel: vi.fn().mockResolvedValue(undefined) }
		});
		vi.stubGlobal('fetch', fetchMock);
		const v6 = mkClient({ ip: '::1', agentPort: 8765 });
		await shutdown(v6);
		expect(fetchMock).toHaveBeenCalledWith('http://[::1]:8765/shutdown', expect.anything());
		await ping(v6);
		expect(fetchMock).toHaveBeenCalledWith('http://[::1]:8765/status', expect.anything());

		await expect(shutdown(mkClient({ ip: '10.0.0.1/evil' }))).rejects.toThrow(/invalid/i);
		await expect(ping(mkClient({ ip: 'user@10.0.0.1' }))).rejects.toThrow(/invalid/i);
		await expect(shutdown(mkClient({ agentPort: 70000 }))).rejects.toThrow(/invalid/i);
		await expect(ping(mkClient({ agentPort: 0 }))).rejects.toThrow(/invalid/i);
	});
});
