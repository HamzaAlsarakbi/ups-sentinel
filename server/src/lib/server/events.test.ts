import { describe, it, expect, beforeEach, vi } from 'vitest';
import { bus } from './events';
import type { SentinelState } from '$lib/types';

beforeEach(() => {
	// Silence the console output the bus emits on every log line.
	vi.spyOn(console, 'log').mockImplementation(() => {});
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('log buffer', () => {
	it('records entries with level and message', () => {
		bus.log('info', 'hello');
		const last = bus.recentLog().at(-1)!;
		expect(last.level).toBe('info');
		expect(last.msg).toBe('hello');
		expect(last.ts).toBeTypeOf('number');
	});

	it('routes levels to the matching console method', () => {
		bus.log('warn', 'careful');
		bus.log('error', 'boom');
		expect(console.warn).toHaveBeenCalled();
		expect(console.error).toHaveBeenCalled();
	});

	it('caps the buffer at 200 entries', () => {
		for (let i = 0; i < 250; i++) bus.log('info', `m${i}`);
		const log = bus.recentLog();
		expect(log.length).toBeLessThanOrEqual(200);
		expect(log.at(-1)!.msg).toBe('m249');
	});

	it('emits log events to listeners and returns a defensive copy from recentLog()', () => {
		const onLog = vi.fn();
		bus.on('log', onLog);
		bus.log('warn', 'event-emitted');
		bus.off('log', onLog);

		expect(onLog).toHaveBeenCalledWith(
			expect.objectContaining({ level: 'warn', msg: 'event-emitted' })
		);

		const copy = bus.recentLog();
		const lenBefore = copy.length;
		copy.pop();
		expect(bus.recentLog()).toHaveLength(lenBefore);
	});
});

describe('state pub/sub', () => {
	const fakeState = { log: [] } as unknown as SentinelState;

	it('delivers published state to subscribers', () => {
		const fn = vi.fn();
		const off = bus.onState(fn);
		bus.publishState(fakeState);
		expect(fn).toHaveBeenCalledWith(fakeState);
		off();
	});

	it('stops delivering after unsubscribe', () => {
		const fn = vi.fn();
		const off = bus.onState(fn);
		off();
		bus.publishState(fakeState);
		expect(fn).not.toHaveBeenCalled();
	});
});
