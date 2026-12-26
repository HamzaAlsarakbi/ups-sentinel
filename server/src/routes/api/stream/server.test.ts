import { describe, it, expect, beforeEach, vi } from 'vitest';

type StateFn = (state: unknown) => void;
const listeners = new Set<StateFn>();

const h = vi.hoisted(() => ({
	buildState: vi.fn()
}));

vi.mock('$lib/server/events', () => ({
	bus: {
		onState: (fn: StateFn) => {
			listeners.add(fn);
			return () => listeners.delete(fn);
		}
	}
}));
vi.mock('$lib/server/ups', () => ({ buildState: h.buildState }));

import { GET } from './+server';

const decoder = new TextDecoder();

beforeEach(() => {
	vi.clearAllMocks();
	listeners.clear();
	h.buildState.mockReturnValue({ ups: null, clients: [] });
});

describe('GET /api/stream', () => {
	it('sends initial state, forwards bus updates, sets x-accel-buffering: no, and cleans up on cancel()', async () => {
		const ac = new AbortController();
		const res = await GET({
			request: { signal: ac.signal }
		} as unknown as Parameters<typeof GET>[0]);

		expect(res.headers.get('content-type')).toBe('text/event-stream');
		expect(res.headers.get('x-accel-buffering')).toBe('no');
		expect(listeners.size).toBe(1);

		const reader = res.body!.getReader();
		const first = await reader.read();
		expect(decoder.decode(first.value)).toContain(
			'event: state\ndata: {"ups":null,"clients":[]}\n\n'
		);

		for (const fn of listeners) fn({ ups: { reachable: true }, clients: [] });
		const second = await reader.read();
		expect(decoder.decode(second.value)).toContain('{"ups":{"reachable":true},"clients":[]}');

		await reader.cancel();
		expect(listeners.size).toBe(0);
	});

	it('cleans up when request signal aborts', async () => {
		const ac = new AbortController();
		const res = await GET({
			request: { signal: ac.signal }
		} as unknown as Parameters<typeof GET>[0]);
		expect(listeners.size).toBe(1);

		ac.abort();
		expect(listeners.size).toBe(0);
		await res.body?.cancel().catch(() => {});
	});

	it('does not leak listeners when request signal is already aborted', async () => {
		const ac = new AbortController();
		ac.abort();
		const res = await GET({
			request: { signal: ac.signal }
		} as unknown as Parameters<typeof GET>[0]);
		expect(listeners.size).toBe(0);
		await res.body?.cancel().catch(() => {});
	});

	it('sends : ping keepalive every 20s and cleans up on sveltekit:shutdown', async () => {
		vi.useFakeTimers();
		try {
			const ac = new AbortController();
			const res = await GET({
				request: { signal: ac.signal }
			} as unknown as Parameters<typeof GET>[0]);
			const reader = res.body!.getReader();
			await reader.read(); // initial snapshot

			await vi.advanceTimersByTimeAsync(20_000);
			const ping = await reader.read();
			expect(decoder.decode(ping.value)).toBe(': ping\n\n');

			process.emit('sveltekit:shutdown' as NodeJS.Signals);
			expect(listeners.size).toBe(0);
			const end = await reader.read();
			expect(end.done).toBe(true);
		} finally {
			vi.useRealTimers();
		}
	});

	it('cleans up when enqueue throws during a state broadcast', async () => {
		const OrigReadableStream = globalThis.ReadableStream;
		let capturedController: ReadableStreamDefaultController<Uint8Array> | null = null;
		vi.stubGlobal(
			'ReadableStream',
			class extends OrigReadableStream<Uint8Array> {
				constructor(underlyingSource?: UnderlyingDefaultSource<Uint8Array>) {
					super({
						start(controller) {
							capturedController = controller;
							return underlyingSource?.start?.(controller);
						},
						cancel(reason) {
							return underlyingSource?.cancel?.(reason);
						}
					});
				}
			}
		);
		try {
			const ac = new AbortController();
			const res = await GET({
				request: { signal: ac.signal }
			} as unknown as Parameters<typeof GET>[0]);
			expect(listeners.size).toBe(1);

			vi.spyOn(capturedController!, 'enqueue').mockImplementationOnce(() => {
				throw new Error('controller closed');
			});
			for (const fn of [...listeners]) fn({ ups: null, clients: [] });
			expect(listeners.size).toBe(0);
			await res.body?.cancel().catch(() => {});
		} finally {
			vi.unstubAllGlobals();
		}
	});
});
