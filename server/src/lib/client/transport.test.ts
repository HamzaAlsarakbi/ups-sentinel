import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { SentinelState } from '$lib/types';

const flagMock = vi.hoisted(() => ({ demo: false }));
const engineMock = vi.hoisted(() => ({
	start: vi.fn(),
	getState: vi.fn(),
	subscribe: vi.fn(),
	request: vi.fn()
}));

vi.mock('$lib/demo/flag', () => ({
	isDemoMode: () => flagMock.demo
}));

vi.mock('$lib/demo/engine', () => ({
	getDemoEngine: () => engineMock
}));

import { apiRequest, fetchState, subscribeState } from './transport';

class FakeEventSource {
	static instances: FakeEventSource[] = [];
	url: string;
	onopen: ((e: Event) => void) | null = null;
	onerror: ((e: Event) => void) | null = null;
	close = vi.fn();
	private listeners = new Map<string, Array<(e: Event) => void>>();

	constructor(url: string) {
		this.url = url;
		FakeEventSource.instances.push(this);
	}

	addEventListener(type: string, cb: (e: Event) => void) {
		const list = this.listeners.get(type) ?? [];
		list.push(cb);
		this.listeners.set(type, list);
	}

	emit(type: string, data: unknown) {
		const ev = { data: JSON.stringify(data) } as unknown as MessageEvent;
		for (const cb of this.listeners.get(type) ?? []) cb(ev);
	}
}

const sampleState = {
	ups: null,
	capabilities: null,
	clients: [],
	settings: {},
	policy: {},
	log: []
} as unknown as SentinelState;

beforeEach(() => {
	vi.clearAllMocks();
	FakeEventSource.instances = [];
	vi.stubGlobal('EventSource', FakeEventSource);
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('transport — demo mode', () => {
	beforeEach(() => {
		flagMock.demo = true;
	});

	it('delegates fetchState, apiRequest, and subscribeState to the demo engine with zero network calls', async () => {
		const fetchSpy = vi.fn();
		vi.stubGlobal('fetch', fetchSpy);

		engineMock.getState.mockReturnValue(sampleState);
		engineMock.request.mockResolvedValue({ ok: true });
		const unsubFn = vi.fn();
		engineMock.subscribe.mockImplementation((cb: (s: SentinelState) => void) => {
			cb(sampleState);
			return unsubFn;
		});

		const fetched = await fetchState();
		expect(fetched).toBe(sampleState);
		expect(engineMock.start).toHaveBeenCalled();

		const res = await apiRequest('/api/ups/control', 'POST', { command: 'beeper.mute' });
		expect(res).toEqual({ ok: true });
		expect(engineMock.request).toHaveBeenCalledWith('/api/ups/control', 'POST', {
			command: 'beeper.mute'
		});

		const onState = vi.fn();
		const onConn = vi.fn();
		const cleanup = subscribeState(onState, onConn);
		expect(onConn).toHaveBeenCalledWith(true);
		expect(onState).toHaveBeenCalledWith(sampleState);

		cleanup();
		expect(unsubFn).toHaveBeenCalledOnce();
		expect(fetchSpy).not.toHaveBeenCalled();
		expect(FakeEventSource.instances).toHaveLength(0);
	});
});

describe('transport — live mode', () => {
	beforeEach(() => {
		flagMock.demo = false;
	});

	it('fetches /api/state, handles 401 via onUnauthorized, and parses non-OK JSON errors', async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(
				new Response(JSON.stringify(sampleState), {
					status: 200,
					headers: { 'content-type': 'application/json' }
				})
			)
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ error: 'unauthorized' }), {
					status: 401,
					headers: { 'content-type': 'application/json' }
				})
			)
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ message: 'ERR ACCESS-DENIED' }), {
					status: 502,
					headers: { 'content-type': 'application/json' }
				})
			);
		vi.stubGlobal('fetch', fetchMock);

		const s = await fetchState();
		expect(s).toEqual(sampleState);
		expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/state');

		const onUnauthorized = vi.fn();
		await expect(
			apiRequest('/api/settings', 'PATCH', { shutdownSelf: true }, { onUnauthorized })
		).rejects.toThrow('unauthorized');
		expect(onUnauthorized).toHaveBeenCalledOnce();

		await expect(
			apiRequest('/api/ups/control', 'POST', { command: 'beeper.mute' })
		).rejects.toThrow('ERR ACCESS-DENIED');
	});

	it('subscribes to /api/stream EventSource and reports connection and state updates', () => {
		const onState = vi.fn();
		const onConn = vi.fn();
		const cleanup = subscribeState(onState, onConn);

		expect(FakeEventSource.instances).toHaveLength(1);
		const es = FakeEventSource.instances[0];
		expect(es.url).toBe('/api/stream');

		es.onopen?.(new Event('open'));
		expect(onConn).toHaveBeenLastCalledWith(true);

		es.emit('state', sampleState);
		expect(onState).toHaveBeenCalledWith(sampleState);

		es.onerror?.(new Event('error'));
		expect(onConn).toHaveBeenLastCalledWith(false);

		cleanup();
		expect(es.close).toHaveBeenCalledOnce();
	});
});
