import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { Settings, UpsSnapshot, Client } from '$lib/types';

// Controllable dependencies.
const cfg = { selfShutdownCmd: '' };
let settings: Settings;
let clients: Client[];
const shutdownMock = vi.fn().mockResolvedValue(undefined);
const execMock = vi.fn((_cmd: string, cb?: (e: Error | null) => void) => cb?.(null));
const logMock = vi.fn();
const emitMock = vi.fn();
const notifyStartedMock = vi.fn().mockResolvedValue(undefined);
const notifyAbortedMock = vi.fn().mockResolvedValue(undefined);
const notifyFinishedMock = vi.fn().mockResolvedValue(undefined);

let now = 0;

async function freshPolicy() {
	vi.resetModules();
	vi.doMock('./config', () => ({ config: cfg }));
	vi.doMock('./events', () => ({ bus: { log: logMock, emit: emitMock } }));
	vi.doMock('./store', () => ({ getSettings: () => settings, getClients: () => clients }));
	vi.doMock('./clients', () => ({ shutdown: shutdownMock }));
	vi.doMock('./notifications', () => ({
		notifyShutdownStarted: notifyStartedMock,
		notifyShutdownAborted: notifyAbortedMock,
		notifyShutdownFinished: notifyFinishedMock
	}));
	vi.doMock('node:child_process', () => ({ exec: execMock }));
	return import('./policy');
}

function defaultSettings(over: Partial<Settings> = {}): Settings {
	return {
		autoShutdownEnabled: true,
		onBatteryGraceSec: 120,
		triggerOnLowBattery: true,
		chargeThresholdPct: 0,
		runtimeThresholdSec: 300,
		shutdownSelf: false,
		push: {
			enabled: true,
			events: {
				onBattery: true,
				lowBattery: true,
				powerRestored: true,
				replaceBattery: true,
				upsUnreachable: true,
				shutdownTriggered: true
			}
		},
		...over
	};
}

function snap(over: Partial<UpsSnapshot> = {}): UpsSnapshot {
	return {
		reachable: true,
		status: [],
		online: false,
		onBattery: false,
		lowBattery: false,
		charge: null,
		runtime: null,
		load: null,
		realpowerNominal: null,
		inputVoltage: null,
		outputVoltage: null,
		batteryVoltage: null,
		beeper: null,
		testResult: null,
		model: null,
		mfr: null,
		serial: null,
		vars: {},
		updatedAt: 0,
		...over
	};
}

function mkClient(over: Partial<Client> = {}): Client {
	return {
		id: 'c' + Math.random().toString(36).slice(2),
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
	cfg.selfShutdownCmd = '';
	settings = defaultSettings();
	clients = [];
	now = 1_000_000;
	vi.spyOn(Date, 'now').mockImplementation(() => now);
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe('evaluate — line power', () => {
	it('does nothing on an unreachable snapshot', async () => {
		const { evaluate, getPolicyState } = await freshPolicy();
		evaluate(snap({ reachable: false, onBattery: true }));
		expect(getPolicyState().onBatterySince).toBeNull();
		expect(shutdownMock).not.toHaveBeenCalled();
	});

	it('resets state when power is restored', async () => {
		const { evaluate, getPolicyState } = await freshPolicy();
		evaluate(snap({ onBattery: true })); // go on battery
		expect(getPolicyState().onBatterySince).not.toBeNull();
		evaluate(snap({ onBattery: false, online: true })); // restored
		expect(getPolicyState().onBatterySince).toBeNull();
		expect(getPolicyState().message).toBe('On line power');
	});
});

describe('evaluate — on battery, auto-shutdown disabled', () => {
	it('records the start but never triggers', async () => {
		settings = defaultSettings({ autoShutdownEnabled: false, onBatteryGraceSec: 1 });
		const { evaluate, getPolicyState } = await freshPolicy();
		evaluate(snap({ onBattery: true }));
		now += 60_000;
		evaluate(snap({ onBattery: true }));
		expect(getPolicyState().message).toContain('auto-shutdown disabled');
		expect(shutdownMock).not.toHaveBeenCalled();
	});
});

describe('evaluate — triggers', () => {
	it('triggers after the grace period elapses', async () => {
		settings = defaultSettings({
			onBatteryGraceSec: 30,
			triggerOnLowBattery: false,
			runtimeThresholdSec: 0
		});
		clients = [mkClient()];
		const { evaluate } = await freshPolicy();
		evaluate(snap({ onBattery: true })); // t0
		now += 30_000; // grace elapsed
		evaluate(snap({ onBattery: true }));
		await vi.waitFor(() => expect(shutdownMock).toHaveBeenCalledTimes(1));
	});

	it('triggers immediately on low battery', async () => {
		settings = defaultSettings({ onBatteryGraceSec: 9999 });
		clients = [mkClient()];
		const { evaluate } = await freshPolicy();
		evaluate(snap({ onBattery: true, lowBattery: true }));
		await vi.waitFor(() => expect(shutdownMock).toHaveBeenCalled());
	});

	it('triggers on a charge threshold', async () => {
		settings = defaultSettings({
			onBatteryGraceSec: 9999,
			triggerOnLowBattery: false,
			chargeThresholdPct: 20
		});
		clients = [mkClient()];
		const { evaluate } = await freshPolicy();
		evaluate(snap({ onBattery: true, charge: 15 }));
		await vi.waitFor(() => expect(shutdownMock).toHaveBeenCalled());
	});

	it('triggers on a runtime threshold', async () => {
		settings = defaultSettings({
			onBatteryGraceSec: 9999,
			triggerOnLowBattery: false,
			runtimeThresholdSec: 120
		});
		clients = [mkClient()];
		const { evaluate } = await freshPolicy();
		evaluate(snap({ onBattery: true, runtime: 90 }));
		await vi.waitFor(() => expect(shutdownMock).toHaveBeenCalled());
	});

	it('shuts down only enabled clients, in shutdownOrder', async () => {
		const a = mkClient({ name: 'a', shutdownOrder: 10 });
		const b = mkClient({ name: 'b', shutdownOrder: 5 });
		const off = mkClient({ name: 'off', shutdownOrder: 1, enabled: false });
		clients = [a, b, off];
		settings = defaultSettings({ onBatteryGraceSec: 9999 });
		const { evaluate } = await freshPolicy();
		evaluate(snap({ onBattery: true, lowBattery: true }));
		await vi.waitFor(() => expect(shutdownMock).toHaveBeenCalledTimes(2));
		const order = shutdownMock.mock.calls.map((c) => (c[0] as Client).name);
		expect(order).toEqual(['b', 'a']);
	});

	it('runs the self-shutdown command when configured', async () => {
		cfg.selfShutdownCmd = '/sbin/poweroff';
		settings = defaultSettings({ onBatteryGraceSec: 9999, shutdownSelf: true });
		clients = [mkClient()];
		const { evaluate } = await freshPolicy();
		evaluate(snap({ onBattery: true, lowBattery: true }));
		await vi.waitFor(() =>
			expect(execMock).toHaveBeenCalledWith('/sbin/poweroff', expect.any(Function))
		);
	});

	it('aborts remaining client shutdowns and skips selfShutdownCmd when line power returns mid-delay', async () => {
		vi.useFakeTimers();
		try {
			cfg.selfShutdownCmd = '/sbin/poweroff';
			settings = defaultSettings({ onBatteryGraceSec: 9999, shutdownSelf: true });
			const first = mkClient({ name: 'first', shutdownOrder: 1, shutdownDelaySec: 30 });
			const second = mkClient({ name: 'second', shutdownOrder: 2, shutdownDelaySec: 0 });
			clients = [first, second];
			const { evaluate, getPolicyState } = await freshPolicy();

			evaluate(snap({ onBattery: true, lowBattery: true }));
			await vi.advanceTimersByTimeAsync(10);
			expect(shutdownMock).toHaveBeenCalledTimes(1);
			expect((shutdownMock.mock.calls[0][0] as Client).name).toBe('first');

			// Power returns while sleeping between first and second client.
			evaluate(snap({ online: true, onBattery: false }));
			await vi.advanceTimersByTimeAsync(35_000);

			expect(shutdownMock).toHaveBeenCalledTimes(1);
			expect(execMock).not.toHaveBeenCalled();
			expect(getPolicyState().message).toBe('On line power');
		} finally {
			vi.useRealTimers();
		}
	});

	it('preserves onBatterySince when status is indeterminate (reachable, not online, not onBattery)', async () => {
		const { evaluate, getPolicyState } = await freshPolicy();
		evaluate(snap({ onBattery: true }));
		const startedAt = getPolicyState().onBatterySince;
		expect(startedAt).toBe(now);

		evaluate(snap({ reachable: true, online: false, onBattery: false }));
		expect(getPolicyState().onBatterySince).toBe(startedAt);
	});

	it('continues shutting down remaining clients when one client shutdown rejects', async () => {
		const first = mkClient({ name: 'first', shutdownOrder: 1 });
		const second = mkClient({ name: 'second', shutdownOrder: 2 });
		clients = [first, second];
		shutdownMock.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined);
		settings = defaultSettings({ onBatteryGraceSec: 9999 });
		const { evaluate } = await freshPolicy();

		evaluate(snap({ onBattery: true, lowBattery: true }));
		await vi.waitFor(() => expect(shutdownMock).toHaveBeenCalledTimes(2));
		expect((shutdownMock.mock.calls[1][0] as Client).name).toBe('second');
	});

	it('skips exec when shutdownSelf is true with empty SELF_SHUTDOWN_CMD, and logs error when exec fails', async () => {
		cfg.selfShutdownCmd = '';
		settings = defaultSettings({ onBatteryGraceSec: 9999, shutdownSelf: true });
		clients = [mkClient()];
		const policy1 = await freshPolicy();
		policy1.evaluate(snap({ onBattery: true, lowBattery: true }));
		await vi.waitFor(() =>
			expect(logMock).toHaveBeenCalledWith(
				'warn',
				expect.stringContaining('SELF_SHUTDOWN_CMD is not set')
			)
		);
		expect(execMock).not.toHaveBeenCalled();

		vi.clearAllMocks();
		cfg.selfShutdownCmd = '/sbin/poweroff';
		execMock.mockImplementationOnce((_cmd: string, cb?: (e: Error | null) => void) =>
			cb?.(new Error('EPERM'))
		);
		const policy2 = await freshPolicy();
		policy2.evaluate(snap({ onBattery: true, lowBattery: true }));
		await vi.waitFor(() =>
			expect(logMock).toHaveBeenCalledWith('error', expect.stringContaining('EPERM'))
		);
	});

	it('does not duplicate-trigger during the same outage', async () => {
		settings = defaultSettings({ onBatteryGraceSec: 9999 });
		clients = [mkClient()];
		const { evaluate } = await freshPolicy();

		evaluate(snap({ onBattery: true, lowBattery: true }));
		await vi.waitFor(() => expect(shutdownMock).toHaveBeenCalledTimes(1));

		evaluate(snap({ onBattery: true, lowBattery: true }));
		evaluate(snap({ onBattery: true, lowBattery: true }));
		await Promise.resolve();
		expect(shutdownMock).toHaveBeenCalledTimes(1);
	});

	it('ignores LB when triggerOnLowBattery is false, disables 0 thresholds, and ignores null charge/runtime', async () => {
		settings = defaultSettings({
			onBatteryGraceSec: 9999,
			triggerOnLowBattery: false,
			chargeThresholdPct: 0,
			runtimeThresholdSec: 0
		});
		clients = [mkClient()];
		const { evaluate } = await freshPolicy();

		evaluate(snap({ onBattery: true, lowBattery: true, charge: 0, runtime: 0 }));
		await Promise.resolve();
		expect(shutdownMock).not.toHaveBeenCalled();

		settings = defaultSettings({
			onBatteryGraceSec: 9999,
			triggerOnLowBattery: false,
			chargeThresholdPct: 50,
			runtimeThresholdSec: 600
		});
		evaluate(snap({ onBattery: true, charge: null, runtime: null }));
		await Promise.resolve();
		expect(shutdownMock).not.toHaveBeenCalled();
	});

	it('aborts before sleep and next client when power returns while a shutdown call is in-flight', async () => {
		let resolveFirst!: () => void;
		shutdownMock.mockImplementationOnce(
			() =>
				new Promise<void>((r) => {
					resolveFirst = r;
				})
		);
		const first = mkClient({ name: 'first', shutdownOrder: 1, shutdownDelaySec: 30 });
		const second = mkClient({ name: 'second', shutdownOrder: 2, shutdownDelaySec: 0 });
		clients = [first, second];
		settings = defaultSettings({ onBatteryGraceSec: 9999 });
		const { evaluate, getPolicyState } = await freshPolicy();

		evaluate(snap({ onBattery: true, lowBattery: true }));
		await vi.waitFor(() => expect(shutdownMock).toHaveBeenCalledTimes(1));

		// Power returns while first shutdown() promise is still pending.
		evaluate(snap({ online: true, onBattery: false }));
		resolveFirst();

		await vi.waitFor(() =>
			expect(logMock).toHaveBeenCalledWith('info', expect.stringContaining('aborted'))
		);
		expect(shutdownMock).toHaveBeenCalledTimes(1);
		expect(getPolicyState().message).toBe('On line power');
		expect(emitMock).toHaveBeenCalledWith('policy-alert', {
			type: 'shutdown-triggered',
			reason: 'UPS reports LOW BATTERY',
			clientCount: 2
		});
		expect(emitMock).toHaveBeenCalledWith('policy-alert', {
			type: 'shutdown-aborted'
		});
		expect(notifyAbortedMock).toHaveBeenCalledWith(['first'], []);
	});

	it('sends shutdown started/finished alerts and awaits notifyShutdownFinished (bounded 5s timeout) before exec(selfShutdownCmd)', async () => {
		vi.useFakeTimers();
		try {
			cfg.selfShutdownCmd = '/sbin/poweroff';
			settings = defaultSettings({ onBatteryGraceSec: 9999, shutdownSelf: true });
			clients = [mkClient({ name: 'alpha' }), mkClient({ name: 'beta' })];
			shutdownMock.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('agent down'));

			// Hang notifyShutdownFinished indefinitely to prove 5s bound lets self-shutdown proceed
			notifyFinishedMock.mockImplementationOnce(() => new Promise(() => {}));

			const { evaluate } = await freshPolicy();
			evaluate(snap({ onBattery: true, lowBattery: true }));
			await vi.advanceTimersByTimeAsync(20);

			expect(notifyStartedMock).toHaveBeenCalledWith('UPS reports LOW BATTERY', ['alpha', 'beta']);
			expect(notifyFinishedMock).toHaveBeenCalledWith('UPS reports LOW BATTERY', {
				succeeded: ['alpha'],
				failed: [{ name: 'beta', error: 'agent down' }],
				shutdownSelf: true
			});
			// Still waiting on alert before running poweroff
			expect(execMock).not.toHaveBeenCalled();

			await vi.advanceTimersByTimeAsync(5000);
			expect(execMock).toHaveBeenCalledWith('/sbin/poweroff', expect.any(Function));
		} finally {
			vi.useRealTimers();
		}
	});
});
