import { describe, it, expect } from 'vitest';
import type { Client, ClientStatus, RwVariable, UpsSnapshot } from '$lib/types';
import {
	formatRuntime,
	formatWatts,
	formatVoltage,
	formatCountdown,
	deriveUpsStatus,
	deriveClientStatus,
	filterUserRwVariables,
	validateClientForm,
	clampNonNegativeInt
} from './format';

const NBSP = '\u00a0';

function mkUps(over: Partial<UpsSnapshot> = {}): UpsSnapshot {
	return {
		reachable: true,
		status: ['OL'],
		online: true,
		onBattery: false,
		lowBattery: false,
		charge: 100,
		runtime: 2400,
		load: 15,
		realpowerNominal: 1000,
		inputVoltage: 120,
		outputVoltage: 120,
		batteryVoltage: 27.2,
		beeper: 'enabled',
		testResult: 'Done and passed',
		model: 'CP1500PFCLCDa',
		mfr: 'CyberPower',
		serial: '123',
		vars: {},
		updatedAt: 1700000000000,
		...over
	};
}

function mkClient(
	over: Partial<Client> = {},
	statusOver: Partial<ClientStatus> = {}
): Client & { status: ClientStatus } {
	return {
		id: 'c1',
		name: 'proxmox-01',
		mac: 'aa:bb:cc:dd:ee:ff',
		ip: '192.168.1.20',
		agentPort: 8765,
		agentToken: 'secret',
		broadcastAddr: '255.255.255.255',
		wolPort: 9,
		shutdownOrder: 100,
		shutdownDelaySec: 5,
		enabled: true,
		os: 'linux',
		notes: '',
		status: {
			id: 'c1',
			health: 'online',
			lastHeartbeat: 1700000000000,
			agentVersion: '0.4.2',
			reachable: true,
			lastShutdownAt: null,
			lastWakeAt: null,
			...statusOver
		},
		...over
	};
}

describe('formatRuntime', () => {
	it('returns em dash for null or negative seconds', () => {
		expect(formatRuntime(null)).toBe('—');
		expect(formatRuntime(-1)).toBe('—');
		expect(formatRuntime(Number.NaN)).toBe('—');
	});

	it('formats sub-hour durations with non-breaking space', () => {
		expect(formatRuntime(0)).toBe(`0m${NBSP}0s`);
		expect(formatRuntime(45)).toBe(`0m${NBSP}45s`);
		expect(formatRuntime(90)).toBe(`1m${NBSP}30s`);
		expect(formatRuntime(3525)).toBe(`58m${NBSP}45s`);
	});

	it('formats hour-plus durations cleanly', () => {
		expect(formatRuntime(3600)).toBe(`1h${NBSP}0m`);
		expect(formatRuntime(5430)).toBe(`1h${NBSP}30m`);
	});
});

describe('formatWatts', () => {
	it('computes real watts with non-breaking space', () => {
		expect(formatWatts(12, 1000)).toBe(`120${NBSP}W`);
		expect(formatWatts(0, 1000)).toBe(`0${NBSP}W`);
	});

	it('returns null when load or realpowerNominal is unavailable or zero', () => {
		expect(formatWatts(null, 1000)).toBeNull();
		expect(formatWatts(15, null)).toBeNull();
		expect(formatWatts(15, 0)).toBeNull();
		expect(formatWatts(15, -100)).toBeNull();
	});
});

describe('formatVoltage', () => {
	it('formats voltages to one decimal with non-breaking space', () => {
		expect(formatVoltage(118)).toBe(`118.0${NBSP}V`);
		expect(formatVoltage(118.45)).toBe(`118.5${NBSP}V`);
		expect(formatVoltage(27.5)).toBe(`27.5${NBSP}V`);
	});

	it('returns em dash for null', () => {
		expect(formatVoltage(null)).toBe('—');
	});
});

describe('formatCountdown', () => {
	it('returns null when target is null', () => {
		expect(formatCountdown(null, 10000)).toBeNull();
	});

	it('formats future target with zero-padded seconds and non-breaking space', () => {
		expect(formatCountdown(10000 + 95_000, 10000)).toBe(`1m${NBSP}35s`);
		expect(formatCountdown(10000 + 65_000, 10000)).toBe(`1m${NBSP}05s`);
		expect(formatCountdown(10000 + 42_000, 10000)).toBe('42s');
	});

	it('returns Imminent when target has arrived or passed', () => {
		expect(formatCountdown(10000, 10000)).toBe('Imminent');
		expect(formatCountdown(9000, 10000)).toBe('Imminent');
	});
});

describe('deriveUpsStatus', () => {
	it('returns loading state when snapshot is null', () => {
		const res = deriveUpsStatus(null);
		expect(res.key).toBe('loading');
		expect(res.label).toBe('Connecting…');
	});

	it('returns fault state with error when unreachable', () => {
		const res = deriveUpsStatus(mkUps({ reachable: false, error: 'ECONNREFUSED' }));
		expect(res.key).toBe('fault');
		expect(res.label).toBe('NUT unreachable');
		expect(res.error).toBe('ECONNREFUSED');
	});

	it('prioritizes lowBattery over onBattery', () => {
		const res = deriveUpsStatus(mkUps({ online: false, onBattery: true, lowBattery: true }));
		expect(res.key).toBe('lb');
		expect(res.label).toBe('Low battery');
	});

	it('identifies onBattery, online, and unknown states', () => {
		expect(deriveUpsStatus(mkUps({ online: false, onBattery: true })).key).toBe('ob');
		expect(deriveUpsStatus(mkUps({ online: true, onBattery: false })).key).toBe('ol');
		expect(deriveUpsStatus(mkUps({ online: false, onBattery: false, lowBattery: false })).key).toBe(
			'unknown'
		);
	});
});

describe('deriveClientStatus', () => {
	it('distinguishes online via agent heartbeat + version vs TCP fallback', () => {
		const agent = deriveClientStatus(mkClient({}, { health: 'online', agentVersion: '0.4.2' }));
		expect(agent).toMatchObject({ tone: 'mains', label: 'Online', source: 'Agent 0.4.2' });

		const tcp = deriveClientStatus(
			mkClient({}, { health: 'online', agentVersion: null, lastHeartbeat: null })
		);
		expect(tcp).toMatchObject({ tone: 'mains', label: 'Online', source: 'TCP probe' });
	});

	it('handles offline and unknown clients', () => {
		expect(deriveClientStatus(mkClient({ ip: '10.0.0.5' }, { health: 'offline' }))).toMatchObject({
			tone: 'fault',
			label: 'Offline',
			source: 'Unreachable'
		});
		expect(deriveClientStatus(mkClient({ ip: '' }, { health: 'offline' }))).toMatchObject({
			tone: 'fault',
			label: 'Offline',
			source: 'No IP configured'
		});
		expect(deriveClientStatus(mkClient({}, { health: 'unknown' }))).toMatchObject({
			tone: 'neutral',
			label: 'Unknown',
			source: 'No heartbeat yet'
		});
	});
});

describe('filterUserRwVariables', () => {
	it('strips driver.* variables and maps known NUT variables to readable labels', () => {
		const vars: RwVariable[] = [
			{ name: 'driver.debug', value: '0' },
			{ name: 'driver.flag.ignorelb', value: '0' },
			{ name: 'battery.charge.low', value: '10' },
			{ name: 'battery.runtime.low', value: '300' },
			{ name: 'ups.delay.shutdown', value: '20' },
			{ name: 'ups.delay.start', value: '30' },
			{ name: 'input.sensitivity', value: 'normal', description: 'Input power sensitivity' }
		];

		const filtered = filterUserRwVariables(vars);
		expect(filtered.map((v) => v.name)).toEqual([
			'battery.charge.low',
			'battery.runtime.low',
			'ups.delay.shutdown',
			'ups.delay.start',
			'input.sensitivity'
		]);
		expect(filtered[0]).toMatchObject({ label: 'Low battery charge threshold', unit: '%' });
		expect(filtered[1]).toMatchObject({ label: 'Low battery runtime threshold', unit: 's' });
		expect(filtered[2]).toMatchObject({ label: 'UPS shutdown delay', unit: 's' });
		expect(filtered[3]).toMatchObject({ label: 'UPS restart delay', unit: 's' });
		expect(filtered[4]).toMatchObject({ label: 'Input power sensitivity', unit: '' });
	});
});

describe('validateClientForm', () => {
	it('rejects blank name/mac, invalid ports, and negative order/delay', () => {
		const errs = validateClientForm({
			name: '   ',
			mac: '',
			agentPort: 0,
			wolPort: 70000,
			shutdownOrder: -1,
			shutdownDelaySec: -5
		});
		expect(errs.name).toBeTruthy();
		expect(errs.mac).toBeTruthy();
		expect(errs.agentPort).toBeTruthy();
		expect(errs.wolPort).toBeTruthy();
		expect(errs.shutdownOrder).toBeTruthy();
		expect(errs.shutdownDelaySec).toBeTruthy();
	});

	it('accepts valid client drafts', () => {
		const errs = validateClientForm({
			name: 'proxmox-01',
			mac: 'aa:bb:cc:dd:ee:ff',
			agentPort: 8765,
			wolPort: 9,
			shutdownOrder: 100,
			shutdownDelaySec: 5
		});
		expect(Object.keys(errs)).toHaveLength(0);
	});
});

describe('clampNonNegativeInt', () => {
	it('truncates decimals, clamps negatives to 0, and uses fallback on empty or NaN', () => {
		expect(clampNonNegativeInt('42', 10)).toBe(42);
		expect(clampNonNegativeInt(42.9, 10)).toBe(42);
		expect(clampNonNegativeInt(-7, 10)).toBe(0);
		expect(clampNonNegativeInt('', 10)).toBe(10);
		expect(clampNonNegativeInt('abc', 10)).toBe(10);
		expect(clampNonNegativeInt(Number.NaN, 15)).toBe(15);
	});
});
