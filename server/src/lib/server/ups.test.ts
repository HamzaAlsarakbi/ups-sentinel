import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => ({
	readVars: vi.fn(),
	readCapabilities: vi.fn(),
	runCommand: vi.fn().mockResolvedValue(undefined),
	setVariable: vi.fn().mockResolvedValue(undefined),
	refreshReachability: vi.fn().mockResolvedValue(undefined),
	evaluate: vi.fn(),
	ensureVapidKeys: vi.fn().mockResolvedValue({ configured: true }),
	getPushPublicState: vi.fn(() => ({
		configured: true,
		vapidPublicKey: 'pub-test',
		error: null,
		subscriptions: []
	})),
	evaluateUpsAlerts: vi.fn(),
	handlePolicyAlert: vi.fn(),
	observeSnapshot: vi.fn()
}));

vi.mock('./nut', () => ({
	readVars: h.readVars,
	readCapabilities: h.readCapabilities,
	runCommand: h.runCommand,
	setVariable: h.setVariable
}));
const busMock = vi.hoisted(() => ({
	log: vi.fn(),
	publishState: vi.fn(),
	recentLog: () => [],
	on: vi.fn(),
	off: vi.fn()
}));

const storeMock = vi.hoisted(() => ({
	clients: [
		{ id: 'c1', name: 'box', shutdownOrder: 1, agentToken: 'super-secret' },
		{ id: 'c2', name: 'pi', shutdownOrder: 2, agentToken: '' }
	],
	passkeys: [] as Array<{ id: string }>
}));

vi.mock('./store', () => ({
	getClients: () => storeMock.clients,
	getPasskeys: () => storeMock.passkeys,
	getSettings: () => ({ autoShutdownEnabled: true }),
	sanitizeClient: (c: { agentToken?: string; [k: string]: unknown }) => {
		const { agentToken, ...rest } = c;
		return { ...rest, hasAgentToken: Boolean(agentToken) };
	}
}));
vi.mock('./clients', () => ({
	refreshReachability: h.refreshReachability,
	statusOf: (c: { id: string }) => ({ id: c.id, health: 'unknown' })
}));
vi.mock('./policy', () => ({
	evaluate: h.evaluate,
	getPolicyState: () => ({
		onBatterySince: null,
		triggered: false,
		nextActionAt: null,
		message: 'ok'
	})
}));
vi.mock('./push', () => ({
	ensureVapidKeys: h.ensureVapidKeys,
	getPushPublicState: h.getPushPublicState,
	evaluateUpsAlerts: h.evaluateUpsAlerts,
	handlePolicyAlert: h.handlePolicyAlert
}));
vi.mock('./notifications', () => ({
	observeSnapshot: h.observeSnapshot,
	getPublicNotificationState: () => ({
		discord: {
			enabled: false,
			hasWebhookUrl: false,
			source: 'none',
			status: { lastSentAt: null, lastOk: null, lastError: null, lastErrorAt: null }
		},
		telegram: {
			enabled: false,
			hasBotToken: false,
			tokenSource: 'none',
			chatId: '',
			chatIdSource: 'none',
			status: { lastSentAt: null, lastOk: null, lastError: null, lastErrorAt: null }
		},
		events: {
			powerLoss: true,
			lowBattery: true,
			faults: true,
			shutdowns: true,
			powerRestored: true
		},
		credentialsUnreadable: false
	})
}));
vi.mock('./events', () => ({
	bus: busMock
}));
const cfgMock = vi.hoisted(() => ({
	config: {
		nut: { host: '127.0.0.1', port: 3493, ups: 'cyberpower', username: '', password: '' },
		pollIntervalMs: 3000,
		webauthn: { rpId: '', rpName: 'UPS Sentinel', origin: '' },
		apiToken: ''
	}
}));
vi.mock('./config', () => cfgMock);

async function freshUps() {
	vi.resetModules();
	return import('./ups');
}

beforeEach(() => {
	vi.clearAllMocks();
	storeMock.clients = [
		{ id: 'c1', name: 'box', shutdownOrder: 1, agentToken: 'super-secret' },
		{ id: 'c2', name: 'pi', shutdownOrder: 2, agentToken: '' }
	];
	storeMock.passkeys = [];
	cfgMock.config.apiToken = '';
	h.readCapabilities.mockResolvedValue({ commands: [], rw: [] });
	h.refreshReachability.mockResolvedValue(undefined);
});

describe('buildState', () => {
	it('returns a null UPS snapshot before the first poll and redacts agentToken', async () => {
		const ups = await freshUps();
		const state = ups.buildState();
		expect(state.ups).toBeNull();
		expect(state.clients).toHaveLength(2);
		expect('agentToken' in state.clients[0]).toBe(false);
		expect(state.clients[0].hasAgentToken).toBe(true);
		expect(state.clients[1].hasAgentToken).toBe(false);
		expect(state.settings.autoShutdownEnabled).toBe(true);
		expect(state.policy.message).toBe('ok');
		expect(state.push.vapidPublicKey).toBe('pub-test');
		expect(state.notifications.discord.hasWebhookUrl).toBe(false);
		expect(state.notifications.events.powerLoss).toBe(true);
	});

	it('sorts clients by shutdownOrder then name tiebreaker', async () => {
		storeMock.clients = [
			{ id: 'c3', name: 'zeta', shutdownOrder: 10, agentToken: '' },
			{ id: 'c1', name: 'alpha', shutdownOrder: 10, agentToken: '' },
			{ id: 'c2', name: 'beta', shutdownOrder: 5, agentToken: '' }
		];
		const ups = await freshUps();
		const names = ups.buildState().clients.map((c) => c.name);
		expect(names).toEqual(['beta', 'alpha', 'zeta']);
	});
});

describe('poll', () => {
	it('builds a snapshot from NUT vars and parses status/numbers', async () => {
		h.readVars.mockResolvedValue({
			'ups.status': 'OL',
			'battery.charge': '95',
			'battery.runtime': '1800',
			'input.voltage': '230.5'
		});
		const ups = await freshUps();
		await ups.pollNow();
		const snap = ups.getSnapshot()!;
		expect(snap.reachable).toBe(true);
		expect(snap.online).toBe(true);
		expect(snap.onBattery).toBe(false);
		expect(snap.charge).toBe(95);
		expect(snap.runtime).toBe(1800);
		expect(snap.inputVoltage).toBe(230.5);
		expect(h.evaluate).toHaveBeenCalledWith(snap);
		expect(h.evaluateUpsAlerts).toHaveBeenCalledWith(snap);
		expect(h.observeSnapshot).toHaveBeenCalledWith(snap);
	});

	it('detects on-battery + low-battery status', async () => {
		h.readVars.mockResolvedValue({ 'ups.status': 'OB LB', 'battery.charge': '40' });
		const ups = await freshUps();
		await ups.pollNow();
		const snap = ups.getSnapshot()!;
		expect(snap.onBattery).toBe(true);
		expect(snap.lowBattery).toBe(true);
		expect(snap.online).toBe(false);
	});

	it('marks the snapshot unreachable when the read fails', async () => {
		h.readVars.mockRejectedValue(new Error('connection refused'));
		const ups = await freshUps();
		await ups.pollNow();
		const snap = ups.getSnapshot()!;
		expect(snap.reachable).toBe(false);
		expect(snap.error).toMatch(/connection refused/);
	});

	it('loads capabilities after a successful poll', async () => {
		h.readVars.mockResolvedValue({ 'ups.status': 'OL' });
		h.readCapabilities.mockResolvedValue({ commands: ['beeper.disable'], rw: [] });
		const ups = await freshUps();
		await ups.pollNow();
		expect(ups.getCapabilities()).toEqual({ commands: ['beeper.disable'], rw: [] });
	});

	it('populates all snapshot fields, supports ups.* metadata fallbacks, and maps non-numeric strings to null', async () => {
		h.readVars.mockResolvedValue({
			'ups.status': 'OL',
			'battery.charge': '88',
			'battery.runtime': 'not-a-number',
			'ups.load': '22',
			'ups.realpower.nominal': '900',
			'input.voltage': '121.2',
			'output.voltage': '120.0',
			'battery.voltage': '27.4',
			'ups.beeper.status': 'muted',
			'ups.test.result': 'Done and passed',
			'ups.model': 'FallbackModel',
			'ups.mfr': 'FallbackMfr',
			'ups.serial': 'SER-1'
		});
		const ups = await freshUps();
		await ups.pollNow();
		const snap = ups.getSnapshot()!;
		expect(snap.charge).toBe(88);
		expect(snap.runtime).toBeNull();
		expect(snap.load).toBe(22);
		expect(snap.realpowerNominal).toBe(900);
		expect(snap.inputVoltage).toBe(121.2);
		expect(snap.outputVoltage).toBe(120);
		expect(snap.batteryVoltage).toBe(27.4);
		expect(snap.beeper).toBe('muted');
		expect(snap.testResult).toBe('Done and passed');
		expect(snap.model).toBe('FallbackModel');
		expect(snap.mfr).toBe('FallbackMfr');
		expect(snap.serial).toBe('SER-1');
	});

	it('preserves static metadata on failed poll while nulling live voltages and load', async () => {
		h.readVars.mockResolvedValueOnce({
			'ups.status': 'OL',
			'battery.charge': '90',
			'battery.runtime': '1200',
			'ups.load': '30',
			'ups.realpower.nominal': '900',
			'input.voltage': '120',
			'output.voltage': '120',
			'battery.voltage': '27',
			'device.model': 'CP1500',
			'device.mfr': 'CyberPower',
			'device.serial': 'ABC'
		});
		const ups = await freshUps();
		await ups.pollNow();

		h.readVars.mockRejectedValueOnce(new Error('upsd gone'));
		await ups.pollNow();
		const snap = ups.getSnapshot()!;
		expect(snap.reachable).toBe(false);
		expect(snap.model).toBe('CP1500');
		expect(snap.mfr).toBe('CyberPower');
		expect(snap.serial).toBe('ABC');
		expect(snap.realpowerNominal).toBe(900);
		expect(snap.charge).toBe(90);
		expect(snap.load).toBeNull();
		expect(snap.inputVoltage).toBeNull();
		expect(snap.outputVoltage).toBeNull();
		expect(snap.batteryVoltage).toBeNull();
	});

	it('treats refreshReachability errors as non-fatal during poll', async () => {
		h.readVars.mockResolvedValue({ 'ups.status': 'OL' });
		h.refreshReachability.mockRejectedValueOnce(new Error('probe exploded'));
		const ups = await freshUps();
		await expect(ups.pollNow()).resolves.toBeUndefined();
		expect(h.evaluate).toHaveBeenCalledOnce();
		expect(busMock.publishState).toHaveBeenCalledOnce();
	});
});

describe('control operations', () => {
	it('rejects a command the UPS does not advertise', async () => {
		h.readVars.mockResolvedValue({ 'ups.status': 'OL' });
		h.readCapabilities.mockResolvedValue({ commands: ['beeper.disable'], rw: [] });
		const ups = await freshUps();
		await ups.pollNow(); // load capabilities
		await expect(ups.runControlCommand('test.battery.start')).rejects.toThrow(/not supported/);
		expect(h.runCommand).not.toHaveBeenCalled();
	});

	it('runs a supported command', async () => {
		h.readVars.mockResolvedValue({ 'ups.status': 'OL' });
		h.readCapabilities.mockResolvedValue({ commands: ['beeper.disable'], rw: [] });
		const ups = await freshUps();
		await ups.pollNow();
		await ups.runControlCommand('beeper.disable');
		expect(h.runCommand).toHaveBeenCalledWith(expect.anything(), 'cyberpower', 'beeper.disable');
	});

	it('rejects setting a variable the UPS does not expose', async () => {
		h.readVars.mockResolvedValue({ 'ups.status': 'OL' });
		h.readCapabilities.mockResolvedValue({
			commands: [],
			rw: [{ name: 'battery.charge.low', value: '10' }]
		});
		const ups = await freshUps();
		await ups.pollNow();
		await expect(ups.setControlVariable('ups.delay.start', '60')).rejects.toThrow(/not settable/);
	});

	it('sets a supported variable', async () => {
		h.readVars.mockResolvedValue({ 'ups.status': 'OL' });
		h.readCapabilities.mockResolvedValue({
			commands: [],
			rw: [{ name: 'battery.charge.low', value: '10' }]
		});
		const ups = await freshUps();
		await ups.pollNow();
		await ups.setControlVariable('battery.charge.low', '15');
		expect(h.setVariable).toHaveBeenCalledWith(
			expect.anything(),
			'cyberpower',
			'battery.charge.low',
			'15'
		);
	});

	it('fails control operations when capabilities cannot be loaded', async () => {
		h.readCapabilities.mockRejectedValue(new Error('upsd down'));
		const ups = await freshUps();
		await expect(ups.runControlCommand('beeper.mute')).rejects.toThrow(/capabilities/i);
		await expect(ups.setControlVariable('battery.charge.low', '15')).rejects.toThrow(
			/capabilities/i
		);
		expect(h.runCommand).not.toHaveBeenCalled();
		expect(h.setVariable).not.toHaveBeenCalled();
	});

	it('lazy-loads capabilities and triggers a follow-up poll on control operations', async () => {
		h.readVars.mockResolvedValue({ 'ups.status': 'OL' });
		h.readCapabilities.mockResolvedValue({
			commands: ['beeper.mute'],
			rw: [{ name: 'battery.charge.low', value: '10' }]
		});
		const ups = await freshUps();
		await ups.runControlCommand('beeper.mute');
		expect(h.readCapabilities).toHaveBeenCalledTimes(1);
		expect(h.readVars).toHaveBeenCalledTimes(1);

		await ups.setControlVariable('battery.charge.low', '20');
		expect(h.readCapabilities).toHaveBeenCalledTimes(1); // cached
		expect(h.readVars).toHaveBeenCalledTimes(2);
	});
});

describe('polling concurrency, capability logging, and lifecycle', () => {
	it('coalesces overlapping pollNow() calls and runs one follow-up poll', async () => {
		let resolveFirst!: (v: Record<string, string>) => void;
		h.readVars
			.mockImplementationOnce(() => new Promise<Record<string, string>>((r) => (resolveFirst = r)))
			.mockResolvedValue({ 'ups.status': 'OL' });

		const ups = await freshUps();
		const p1 = ups.pollNow();
		const p2 = ups.pollNow();
		const p3 = ups.pollNow();

		resolveFirst({ 'ups.status': 'OB' });
		await Promise.all([p1, p2, p3]);
		expect(h.readVars).toHaveBeenCalledTimes(2);
	});

	it('logs repeated capability read errors only once per failure streak', async () => {
		h.readVars.mockResolvedValue({ 'ups.status': 'OL' });
		h.readCapabilities.mockRejectedValue(new Error('timeout'));
		const ups = await freshUps();
		await ups.pollNow();
		await ups.pollNow();
		await ups.pollNow();
		const capWarns = busMock.log.mock.calls.filter(
			([lvl, msg]) => lvl === 'warn' && String(msg).includes('capabilities')
		);
		expect(capWarns).toHaveLength(1);
	});

	it('stop() clears the scheduled poll timer', async () => {
		vi.useFakeTimers();
		try {
			h.readVars.mockResolvedValue({ 'ups.status': 'OL' });
			const ups = await freshUps();
			ups.start();
			await vi.advanceTimersByTimeAsync(0);
			const callsAfterStart = h.readVars.mock.calls.length;
			ups.stop();
			await vi.advanceTimersByTimeAsync(15_000);
			expect(h.readVars.mock.calls.length).toBe(callsAfterStart);
		} finally {
			vi.useRealTimers();
		}
	});

	it('start() is idempotent and warns when passkey auth is enabled without SENTINEL_API_TOKEN', async () => {
		vi.useFakeTimers();
		try {
			storeMock.passkeys = [{ id: 'pk-1' }];
			cfgMock.config.apiToken = '';
			h.readVars.mockResolvedValue({ 'ups.status': 'OL' });
			const ups = await freshUps();
			ups.start();
			ups.start();
			await vi.advanceTimersByTimeAsync(0);

			const startLogs = busMock.log.mock.calls.filter(([, msg]) =>
				String(msg).includes('Starting UPS poller')
			);
			expect(startLogs).toHaveLength(1);
			expect(busMock.log).toHaveBeenCalledWith(
				'warn',
				expect.stringContaining('SENTINEL_API_TOKEN is empty')
			);
			expect(h.ensureVapidKeys).toHaveBeenCalledOnce();
			expect(busMock.on).toHaveBeenCalledWith('push-changed', expect.any(Function));
			expect(busMock.on).toHaveBeenCalledWith('policy-alert', h.handlePolicyAlert);
			ups.stop();
			expect(busMock.off).toHaveBeenCalledWith('push-changed', expect.any(Function));
			expect(busMock.off).toHaveBeenCalledWith('policy-alert', h.handlePolicyAlert);
		} finally {
			vi.useRealTimers();
		}
	});
});
