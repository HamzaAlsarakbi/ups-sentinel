import type {
	ClientStatus,
	LogEntry,
	PublicClient,
	PublicNotificationState,
	PushAlertEvents,
	PushPublicState,
	RwVariable,
	SentinelState,
	Settings,
	UpsCapabilities,
	UpsSnapshot
} from '$lib/types';

export type DemoScenario = 'online' | 'on_battery' | 'low_battery' | 'unreachable';

export class DemoApiError extends Error {
	readonly status: number;

	constructor(status: number, message: string) {
		super(message);
		this.name = 'DemoApiError';
		this.status = status;
	}
}

export interface DemoEngineOptions {
	now?: () => number;
	random?: () => number;
	tickMs?: number;
}

export interface DemoEngine {
	start(): void;
	stop(): void;
	reset(): void;
	getScenario(): DemoScenario;
	setScenario(scenario: DemoScenario): void;
	getState(): SentinelState;
	subscribe(listener: (state: SentinelState) => void): () => void;
	request(path: string, method?: string, body?: unknown): Promise<unknown>;
}

interface DemoClientRecord {
	client: PublicClient;
	status: ClientStatus;
	loadWeight: number;
}

interface PolicyRuntime {
	onBatterySince: number | null;
	triggered: boolean;
	sequenceRunning: boolean;
	nextActionAt: number | null;
	message: string;
}

const MAC_PATTERNS = [
	/^[0-9a-fA-F]{2}(:[0-9a-fA-F]{2}){5}$/,
	/^[0-9a-fA-F]{2}(-[0-9a-fA-F]{2}){5}$/,
	/^[0-9a-fA-F]{4}(\.[0-9a-fA-F]{4}){2}$/,
	/^[0-9a-fA-F]{12}$/
];

const HOSTNAME_RE =
	/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;

const DEMO_COMMANDS = [
	'beeper.disable',
	'beeper.enable',
	'beeper.mute',
	'load.off',
	'load.on',
	'test.battery.start.quick',
	'test.battery.start.deep',
	'test.battery.stop'
];

const DEFAULT_RW: RwVariable[] = [
	{
		name: 'battery.charge.low',
		value: '10',
		type: 'NUMBER',
		description: 'Remaining battery level when UPS switches to LB (percent)'
	},
	{
		name: 'battery.runtime.low',
		value: '300',
		type: 'NUMBER',
		description: 'Remaining battery runtime when UPS switches to LB (seconds)'
	},
	{
		name: 'ups.delay.shutdown',
		value: '20',
		type: 'NUMBER',
		description: 'Interval to wait after shutdown with delay command (seconds)'
	},
	{
		name: 'ups.delay.start',
		value: '30',
		type: 'NUMBER',
		description: 'Interval to wait before restarting the load (seconds)'
	}
];

const BASE_LOAD_PCT = 6;
const NOMINAL_WATTS = 1000;
const MAX_LOG_ENTRIES = 100;

function isPlainObject(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isValidMac(mac: string): boolean {
	return MAC_PATTERNS.some((re) => re.test(mac));
}

function isValidHost(host: string): boolean {
	if (!host || host.length > 253 || /[\s/@?#\\[\]\p{Cc}]/u.test(host)) return false;
	if (host.includes(':')) {
		try {
			const u = new URL(`http://[${host}]:80/`);
			return u.hostname.startsWith('[') && u.hostname.endsWith(']');
		} catch {
			return false;
		}
	}
	return HOSTNAME_RE.test(host);
}

function assertBoolean(v: unknown, field: string): boolean {
	if (typeof v !== 'boolean') throw new DemoApiError(400, `${field} must be a boolean`);
	return v;
}

function assertNumberRange(v: unknown, field: string, min: number, max: number): number {
	if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
		throw new DemoApiError(400, `${field} must be a number between ${min} and ${max}`);
	}
	return v;
}

function assertIntRange(v: unknown, field: string, min: number, max: number): number {
	if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
		throw new DemoApiError(400, `${field} must be an integer between ${min} and ${max}`);
	}
	return v;
}

function assertString(v: unknown, field: string): string {
	if (typeof v !== 'string') throw new DemoApiError(400, `${field} must be a string`);
	return v;
}

function validateSettingsPatch(patch: unknown, current: Settings): Settings {
	if (!isPlainObject(patch)) throw new DemoApiError(400, 'settings patch must be an object');
	const next: Settings = {
		...current,
		push: { enabled: current.push.enabled, events: { ...current.push.events } }
	};
	if (patch.autoShutdownEnabled !== undefined) {
		next.autoShutdownEnabled = assertBoolean(patch.autoShutdownEnabled, 'autoShutdownEnabled');
	}
	if (patch.onBatteryGraceSec !== undefined) {
		next.onBatteryGraceSec = assertNumberRange(
			patch.onBatteryGraceSec,
			'onBatteryGraceSec',
			0,
			86400
		);
	}
	if (patch.triggerOnLowBattery !== undefined) {
		next.triggerOnLowBattery = assertBoolean(patch.triggerOnLowBattery, 'triggerOnLowBattery');
	}
	if (patch.chargeThresholdPct !== undefined) {
		next.chargeThresholdPct = assertNumberRange(
			patch.chargeThresholdPct,
			'chargeThresholdPct',
			0,
			100
		);
	}
	if (patch.runtimeThresholdSec !== undefined) {
		next.runtimeThresholdSec = assertNumberRange(
			patch.runtimeThresholdSec,
			'runtimeThresholdSec',
			0,
			86400
		);
	}
	if (patch.shutdownSelf !== undefined) {
		next.shutdownSelf = assertBoolean(patch.shutdownSelf, 'shutdownSelf');
	}
	if (patch.push !== undefined) {
		if (!isPlainObject(patch.push)) throw new DemoApiError(400, 'push must be an object');
		if (patch.push.enabled !== undefined) {
			next.push.enabled = assertBoolean(patch.push.enabled, 'push.enabled');
		}
		if (patch.push.events !== undefined) {
			if (!isPlainObject(patch.push.events)) {
				throw new DemoApiError(400, 'push.events must be an object');
			}
			const keys: Array<keyof PushAlertEvents> = [
				'onBattery',
				'lowBattery',
				'powerRestored',
				'replaceBattery',
				'upsUnreachable',
				'shutdownTriggered'
			];
			for (const k of keys) {
				if (patch.push.events[k] !== undefined) {
					next.push.events[k] = assertBoolean(patch.push.events[k], `push.events.${k}`);
				}
			}
		}
	}
	return next;
}

function normalizeClientInput(
	input: Record<string, unknown>,
	prevHasAgentToken: boolean
): Omit<PublicClient, 'id'> {
	const name = assertString(input.name ?? '', 'name').trim();
	if (!name) throw new DemoApiError(400, 'name is required');

	const mac = assertString(input.mac ?? '', 'mac').trim();
	const ip = assertString(input.ip ?? '', 'ip').trim();
	if (!mac && !ip) throw new DemoApiError(400, 'at least one of mac or ip is required');
	if (mac && !isValidMac(mac)) throw new DemoApiError(400, `invalid MAC address: ${mac}`);
	if (ip && !isValidHost(ip)) throw new DemoApiError(400, `invalid IP or hostname: ${ip}`);

	const agentPort = assertIntRange(input.agentPort ?? 8765, 'agentPort', 1, 65535);
	const rawToken =
		input.agentToken === undefined ? undefined : assertString(input.agentToken, 'agentToken');
	const hasAgentToken = rawToken !== undefined && rawToken.length > 0 ? true : prevHasAgentToken;

	const broadcastAddr = assertString(
		input.broadcastAddr ?? '255.255.255.255',
		'broadcastAddr'
	).trim();
	if (!isValidHost(broadcastAddr)) {
		throw new DemoApiError(400, `invalid broadcast address: ${broadcastAddr}`);
	}
	const wolPort = assertIntRange(input.wolPort ?? 9, 'wolPort', 1, 65535);
	const shutdownOrder =
		input.shutdownOrder === undefined
			? 100
			: assertIntRange(input.shutdownOrder, 'shutdownOrder', -1_000_000, 1_000_000);
	const shutdownDelaySec = assertNumberRange(
		input.shutdownDelaySec ?? 5,
		'shutdownDelaySec',
		0,
		3600
	);
	const enabled = assertBoolean(input.enabled ?? true, 'enabled');
	const os = assertString(input.os ?? 'linux', 'os').trim();
	const notes = assertString(input.notes ?? '', 'notes').trim();

	return {
		name,
		mac,
		ip,
		agentPort,
		hasAgentToken,
		broadcastAddr,
		wolPort,
		shutdownOrder,
		shutdownDelaySec,
		enabled,
		os,
		notes
	};
}

function defaultSettings(): Settings {
	return {
		autoShutdownEnabled: true,
		onBatteryGraceSec: 15,
		triggerOnLowBattery: true,
		chargeThresholdPct: 20,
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
		}
	};
}

function defaultPushState(): PushPublicState {
	return {
		configured: false,
		vapidPublicKey: null,
		error: null,
		subscriptions: []
	};
}

function defaultNotifications(): PublicNotificationState {
	return {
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
	};
}

function seedClients(now: number): DemoClientRecord[] {
	return [
		{
			client: {
				id: 'demo-pve-node-01',
				name: 'pve-node-01',
				ip: '192.0.2.10',
				mac: '02:00:5e:10:00:01',
				agentPort: 8765,
				hasAgentToken: true,
				broadcastAddr: '255.255.255.255',
				wolPort: 9,
				shutdownOrder: 10,
				shutdownDelaySec: 5,
				enabled: true,
				os: 'linux',
				notes: 'Proxmox VE hypervisor'
			},
			status: {
				id: 'demo-pve-node-01',
				health: 'online',
				lastHeartbeat: now,
				agentVersion: '0.1.0',
				reachable: true,
				lastShutdownAt: null,
				lastWakeAt: null
			},
			loadWeight: 10
		},
		{
			client: {
				id: 'demo-nas-storage',
				name: 'nas-storage',
				ip: '192.0.2.20',
				mac: '02:00:5e:10:00:02',
				agentPort: 8765,
				hasAgentToken: true,
				broadcastAddr: '255.255.255.255',
				wolPort: 9,
				shutdownOrder: 20,
				shutdownDelaySec: 8,
				enabled: true,
				os: 'linux',
				notes: 'TrueNAS ZFS storage'
			},
			status: {
				id: 'demo-nas-storage',
				health: 'online',
				lastHeartbeat: now,
				agentVersion: '0.1.0',
				reachable: true,
				lastShutdownAt: null,
				lastWakeAt: null
			},
			loadWeight: 6
		},
		{
			client: {
				id: 'demo-rpi-dns',
				name: 'rpi-dns',
				ip: '192.0.2.30',
				mac: '',
				agentPort: 8765,
				hasAgentToken: true,
				broadcastAddr: '255.255.255.255',
				wolPort: 9,
				shutdownOrder: 30,
				shutdownDelaySec: 3,
				enabled: true,
				os: 'linux',
				notes: 'Raspberry Pi DNS (no WoL)'
			},
			status: {
				id: 'demo-rpi-dns',
				health: 'online',
				lastHeartbeat: now,
				agentVersion: '0.1.0',
				reachable: true,
				lastShutdownAt: null,
				lastWakeAt: null
			},
			loadWeight: 2
		},
		{
			client: {
				id: 'demo-workstation-gpu',
				name: 'workstation-gpu',
				ip: '192.0.2.40',
				mac: '02:00:5e:10:00:04',
				agentPort: 8765,
				hasAgentToken: true,
				broadcastAddr: '255.255.255.255',
				wolPort: 9,
				shutdownOrder: 50,
				shutdownDelaySec: 5,
				enabled: false,
				os: 'linux',
				notes: 'GPU workstation (excluded)'
			},
			status: {
				id: 'demo-workstation-gpu',
				health: 'offline',
				lastHeartbeat: now - 1_800_000,
				agentVersion: '0.1.0',
				reachable: false,
				lastShutdownAt: null,
				lastWakeAt: null
			},
			loadWeight: 14
		}
	];
}

export function createDemoEngine(opts: DemoEngineOptions = {}): DemoEngine {
	const now = opts.now ?? (() => Date.now());
	const random = opts.random ?? (() => Math.random());
	const tickMs = opts.tickMs ?? 1000;

	const listeners = new Set<(state: SentinelState) => void>();
	const timers = new Set<ReturnType<typeof setTimeout>>();

	let tickTimer: ReturnType<typeof setInterval> | null = null;
	let selfTestTimer: ReturnType<typeof setTimeout> | null = null;
	let sequenceRunId = 0;
	let idCounter = 1;

	let scenario: DemoScenario = 'online';
	let loadOff = false;
	let charge = 100;
	let runtime = 2200;
	let inputVoltage = 120.0;
	let outputVoltage = 120.0;
	let batteryVoltage = 27.4;
	let beeper = 'enabled';
	let testResult = 'Done and passed';
	let lowBatteryFlag = false;
	let rwVars: RwVariable[] = [];
	let clients: DemoClientRecord[] = [];
	let settings: Settings = defaultSettings();
	let policy: PolicyRuntime = {
		onBatterySince: null,
		triggered: false,
		sequenceRunning: false,
		nextActionAt: null,
		message: 'On line power'
	};
	let logEntries: LogEntry[] = [];
	let snapshot: UpsSnapshot;

	function schedule(fn: () => void, ms: number): ReturnType<typeof setTimeout> {
		const handle = setTimeout(() => {
			timers.delete(handle);
			fn();
		}, ms);
		timers.add(handle);
		return handle;
	}

	function cancelTimer(handle: ReturnType<typeof setTimeout> | null): void {
		if (!handle) return;
		clearTimeout(handle);
		timers.delete(handle);
	}

	function clearAllTimers(): void {
		for (const t of timers) clearTimeout(t);
		timers.clear();
		selfTestTimer = null;
		sequenceRunId++;
	}

	function pushLog(level: LogEntry['level'], msg: string): void {
		logEntries.push({ ts: now(), level, msg });
		if (logEntries.length > MAX_LOG_ENTRIES) {
			logEntries.splice(0, logEntries.length - MAX_LOG_ENTRIES);
		}
	}

	function getRwNumber(name: string, fallback: number): number {
		const found = rwVars.find((v) => v.name === name);
		if (!found) return fallback;
		const parsed = Number.parseFloat(found.value);
		return Number.isFinite(parsed) ? parsed : fallback;
	}

	function computeLoad(withJitter: boolean): number {
		if (loadOff) return 0;
		const active = clients
			.filter((r) => r.status.health === 'online')
			.reduce((sum, r) => sum + r.loadWeight, 0);
		const jitter = withJitter ? Math.round((random() - 0.5) * 2) : 0;
		return Math.max(0, Math.min(98, BASE_LOAD_PCT + active + jitter));
	}

	function estimateRuntime(chargePct: number, loadPct: number): number {
		const effectiveLoad = Math.max(8, loadPct);
		return Math.max(0, Math.round((chargePct / 100) * (52_800 / effectiveLoad)));
	}

	function buildVars(currentLoad: number, statusTokens: string[]): Record<string, string> {
		const map: Record<string, string> = {
			'battery.charge': String(Math.round(charge)),
			'battery.runtime': String(Math.round(runtime)),
			'battery.voltage': batteryVoltage.toFixed(1),
			'device.mfr': 'CyberPower',
			'device.model': 'CP1500PFCLCDa',
			'device.serial': 'DEMO-CP1500-001',
			'input.voltage': inputVoltage.toFixed(1),
			'output.voltage': outputVoltage.toFixed(1),
			'ups.beeper.status': beeper,
			'ups.load': String(currentLoad),
			'ups.realpower.nominal': String(NOMINAL_WATTS),
			'ups.status': statusTokens.join(' '),
			'ups.test.result': testResult
		};
		for (const v of rwVars) {
			map[v.name] = v.value;
		}
		return map;
	}

	function refreshSnapshot(withJitter = false): void {
		if (scenario === 'unreachable') {
			const prev = snapshot;
			snapshot = {
				reachable: false,
				status: [],
				online: false,
				onBattery: false,
				lowBattery: false,
				charge: prev?.charge ?? charge,
				runtime: prev?.runtime ?? runtime,
				load: null,
				realpowerNominal: prev?.realpowerNominal ?? NOMINAL_WATTS,
				inputVoltage: null,
				outputVoltage: null,
				batteryVoltage: null,
				beeper: prev?.beeper ?? beeper,
				testResult: prev?.testResult ?? testResult,
				model: prev?.model ?? 'CP1500PFCLCDa',
				mfr: prev?.mfr ?? 'CyberPower',
				serial: prev?.serial ?? 'DEMO-CP1500-001',
				vars: prev?.vars ? { ...prev.vars } : {},
				updatedAt: now(),
				error: 'connect ECONNREFUSED 127.0.0.1:3493 (simulated)'
			};
			return;
		}

		const onBattery = scenario === 'on_battery' || scenario === 'low_battery';
		const online = !onBattery;
		const lowChargeLimit = getRwNumber('battery.charge.low', 10);
		const lowRuntimeLimit = getRwNumber('battery.runtime.low', 300);
		if (onBattery && (charge <= lowChargeLimit || runtime <= lowRuntimeLimit)) {
			lowBatteryFlag = true;
		}
		const lowBattery = onBattery && (scenario === 'low_battery' || lowBatteryFlag);

		const statusTokens: string[] = [onBattery ? 'OB' : 'OL'];
		if (lowBattery) statusTokens.push('LB');

		const loadPct = computeLoad(withJitter && online);
		outputVoltage = loadOff ? 0 : 120.0;
		const vars = buildVars(loadPct, statusTokens);

		snapshot = {
			reachable: true,
			status: statusTokens,
			online,
			onBattery,
			lowBattery,
			charge: Math.round(charge),
			runtime: Math.round(runtime),
			load: loadPct,
			realpowerNominal: NOMINAL_WATTS,
			inputVoltage: Number(inputVoltage.toFixed(1)),
			outputVoltage: Number(outputVoltage.toFixed(1)),
			batteryVoltage: Number(batteryVoltage.toFixed(1)),
			beeper,
			testResult,
			model: 'CP1500PFCLCDa',
			mfr: 'CyberPower',
			serial: 'DEMO-CP1500-001',
			vars,
			updatedAt: now()
		};
	}

	function cloneState(): SentinelState {
		const capabilities: UpsCapabilities = {
			commands: [...DEMO_COMMANDS],
			rw: rwVars.map((v) => ({ ...v }))
		};
		const sorted = clients
			.map((r) => ({ ...r.client, status: { ...r.status } }))
			.sort((a, b) => a.shutdownOrder - b.shutdownOrder || a.name.localeCompare(b.name));
		return {
			ups: { ...snapshot, status: [...snapshot.status], vars: { ...snapshot.vars } },
			capabilities,
			clients: sorted,
			settings: {
				...settings,
				push: { enabled: settings.push.enabled, events: { ...settings.push.events } }
			},
			policy: {
				onBatterySince: policy.onBatterySince,
				triggered: policy.triggered,
				nextActionAt: policy.nextActionAt,
				message: policy.message
			},
			push: defaultPushState(),
			notifications: defaultNotifications(),
			log: logEntries.map((entry) => ({ ...entry }))
		};
	}

	function notify(): void {
		const state = cloneState();
		for (const listener of listeners) {
			listener(state);
		}
	}

	function abortShutdownSequence(): void {
		if (!policy.sequenceRunning) return;
		sequenceRunId++;
		policy.sequenceRunning = false;
		pushLog('info', 'Client shutdown sequence aborted — power restored');
	}

	function runShutdownSequence(reason: string): void {
		if (policy.sequenceRunning) return;
		const runId = ++sequenceRunId;
		policy.sequenceRunning = true;
		policy.triggered = true;
		policy.message = `Shutting down clients (${reason})`;
		pushLog('warn', `Auto-shutdown triggered: ${reason}`);

		const targets = clients
			.filter((r) => r.client.enabled)
			.sort(
				(a, b) =>
					a.client.shutdownOrder - b.client.shutdownOrder ||
					a.client.name.localeCompare(b.client.name)
			);

		const step = (idx: number) => {
			if (runId !== sequenceRunId) return;
			if (idx >= targets.length) {
				pushLog('info', 'Client shutdown sequence complete');
				if (settings.shutdownSelf) {
					pushLog('warn', 'Self-shutdown enabled (simulated host shutdown skipped in demo)');
				}
				policy.message = `Shutdown sequence finished (${reason})`;
				policy.sequenceRunning = false;
				notify();
				return;
			}

			const rec = targets[idx];
			const stillExists = clients.find((c) => c.client.id === rec.client.id);
			if (stillExists && stillExists.client.ip && stillExists.client.hasAgentToken) {
				stillExists.status.lastShutdownAt = now();
				pushLog('info', `Shutdown command accepted by ${stillExists.client.name}`);
				schedule(() => {
					if (runId !== sequenceRunId) return;
					const target = clients.find((c) => c.client.id === rec.client.id);
					if (target) {
						target.status.health = 'offline';
						target.status.reachable = false;
						refreshSnapshot(false);
						notify();
					}
				}, 800);
			}

			const delayMs = Math.max(0, rec.client.shutdownDelaySec) * 1000;
			if (delayMs > 0 && idx < targets.length - 1) {
				schedule(() => step(idx + 1), delayMs);
			} else {
				schedule(() => step(idx + 1), 800);
			}
		};

		step(0);
	}

	function evaluatePolicy(): void {
		if (!snapshot.reachable) return;

		if (snapshot.onBattery) {
			const ts = now();
			if (policy.onBatterySince === null) {
				policy.onBatterySince = ts;
				policy.triggered = false;
				pushLog('warn', 'UPS switched to BATTERY power');
			}

			const onBatterySecs = (ts - policy.onBatterySince) / 1000;
			const graceElapsed = onBatterySecs >= settings.onBatteryGraceSec;
			const lowBatt = settings.triggerOnLowBattery && snapshot.lowBattery;
			const chargeHit =
				settings.chargeThresholdPct > 0 &&
				snapshot.charge !== null &&
				snapshot.charge <= settings.chargeThresholdPct;
			const runtimeHit =
				settings.runtimeThresholdSec > 0 &&
				snapshot.runtime !== null &&
				snapshot.runtime <= settings.runtimeThresholdSec;

			policy.nextActionAt = settings.autoShutdownEnabled
				? policy.onBatterySince + settings.onBatteryGraceSec * 1000
				: null;

			if (!policy.triggered) {
				policy.message = settings.autoShutdownEnabled
					? `On battery ${Math.round(onBatterySecs)}s — shutdown at grace/threshold`
					: 'On battery — auto-shutdown disabled';
			}

			if (settings.autoShutdownEnabled && !policy.triggered) {
				let reason = '';
				if (lowBatt) reason = 'UPS reports LOW BATTERY';
				else if (chargeHit) reason = `charge ${snapshot.charge}% ≤ ${settings.chargeThresholdPct}%`;
				else if (runtimeHit)
					reason = `runtime ${snapshot.runtime}s ≤ ${settings.runtimeThresholdSec}s`;
				else if (graceElapsed) reason = `on battery ${settings.onBatteryGraceSec}s grace elapsed`;

				if (reason) {
					runShutdownSequence(reason);
				}
			}
		} else if (snapshot.online) {
			if (policy.sequenceRunning) {
				abortShutdownSequence();
			}
			if (policy.onBatterySince !== null) {
				pushLog('info', 'Power restored — UPS back on line');
			}
			policy.onBatterySince = null;
			policy.triggered = false;
			policy.nextActionAt = null;
			policy.message = 'On line power';
		}
	}

	function tick(): void {
		const ts = now();
		for (const r of clients) {
			if (r.status.health === 'online') {
				r.status.lastHeartbeat = ts;
			}
		}

		if (scenario === 'online') {
			inputVoltage = Number((120.0 + (random() - 0.5) * 0.6).toFixed(1));
			batteryVoltage = 27.4;
			if (charge < 100) {
				charge = Math.min(100, charge + 2);
			}
			const loadPct = computeLoad(true);
			runtime = estimateRuntime(charge, loadPct);
		} else if (scenario === 'on_battery' || scenario === 'low_battery') {
			inputVoltage = 0.0;
			const loadPct = computeLoad(false);
			const drain = loadPct >= 30 ? 4 : loadPct >= 15 ? 3 : 2;
			charge = Math.max(0, charge - drain);
			batteryVoltage = Math.max(21.6, Number((batteryVoltage - 0.12).toFixed(1)));
			runtime = Math.max(0, Math.min(runtime - 35, estimateRuntime(charge, loadPct)));
		}

		refreshSnapshot(true);
		evaluatePolicy();
		notify();
	}

	function initCleanState(): void {
		clearAllTimers();
		const ts = now();
		scenario = 'online';
		loadOff = false;
		charge = 100;
		inputVoltage = 120.0;
		outputVoltage = 120.0;
		batteryVoltage = 27.4;
		beeper = 'enabled';
		testResult = 'Done and passed';
		lowBatteryFlag = false;
		rwVars = DEFAULT_RW.map((v) => ({ ...v }));
		clients = seedClients(ts);
		settings = defaultSettings();
		runtime = estimateRuntime(charge, computeLoad(false));
		policy = {
			onBatterySince: null,
			triggered: false,
			sequenceRunning: false,
			nextActionAt: null,
			message: 'On line power'
		};
		logEntries = [
			{
				ts: ts - 5000,
				level: 'info',
				msg: 'Demo simulation started (CyberPower CP1500PFCLCDa · 1000 W nominal)'
			},
			{
				ts,
				level: 'info',
				msg: '3 of 4 simulated homelab agents online on 192.0.2.0/24'
			}
		];
		refreshSnapshot(false);
	}

	initCleanState();

	function setScenario(next: DemoScenario): void {
		scenario = next;
		if (next === 'online') {
			lowBatteryFlag = false;
			inputVoltage = 120.0;
			batteryVoltage = 27.4;
			runtime = estimateRuntime(charge, computeLoad(false));
		} else if (next === 'on_battery') {
			lowBatteryFlag = false;
			inputVoltage = 0.0;
			batteryVoltage = Math.min(batteryVoltage, 24.8);
			if (charge <= getRwNumber('battery.charge.low', 10)) {
				charge = 100;
				runtime = estimateRuntime(charge, computeLoad(false));
			}
		} else if (next === 'low_battery') {
			lowBatteryFlag = true;
			charge = 12;
			runtime = 195;
			batteryVoltage = 22.1;
			inputVoltage = 0.0;
		} else if (next === 'unreachable') {
			pushLog('error', 'NUT poll failed: connect ECONNREFUSED 127.0.0.1:3493 (simulated)');
		}

		refreshSnapshot(false);
		evaluatePolicy();
		notify();
	}

	function handleUpsControl(body: unknown): { ok: true } {
		if (!isPlainObject(body)) throw new DemoApiError(400, 'invalid request body');

		if (typeof body.command === 'string' && body.command.length > 0) {
			const cmd = body.command;
			if (!DEMO_COMMANDS.includes(cmd)) {
				throw new DemoApiError(400, `Command not supported by this UPS: ${cmd}`);
			}

			if (cmd === 'beeper.mute') beeper = 'muted';
			else if (cmd === 'beeper.disable') beeper = 'disabled';
			else if (cmd === 'beeper.enable') beeper = 'enabled';
			else if (cmd === 'test.battery.start.quick' || cmd === 'test.battery.start.deep') {
				cancelTimer(selfTestTimer);
				testResult = 'In progress';
				const durationMs = cmd === 'test.battery.start.quick' ? 5000 : 10000;
				selfTestTimer = schedule(() => {
					selfTestTimer = null;
					testResult = 'Done and passed';
					pushLog('info', 'Battery self-test completed: Done and passed');
					refreshSnapshot(false);
					notify();
				}, durationMs);
			} else if (cmd === 'test.battery.stop') {
				cancelTimer(selfTestTimer);
				selfTestTimer = null;
				testResult = 'Aborted';
			} else if (cmd === 'load.off') {
				loadOff = true;
				for (const r of clients) {
					r.status.health = 'offline';
					r.status.reachable = false;
				}
			} else if (cmd === 'load.on') {
				loadOff = false;
			}

			pushLog(cmd === 'load.off' ? 'warn' : 'info', `Ran UPS command: ${cmd}`);
			refreshSnapshot(false);
			notify();
			return { ok: true };
		}

		if (typeof body.variable === 'string' && body.value !== undefined) {
			const name = body.variable;
			const found = rwVars.find((v) => v.name === name);
			if (!found) {
				throw new DemoApiError(400, `Variable not settable on this UPS: ${name}`);
			}
			const rawVal = String(body.value).trim();
			const parsed = Number(rawVal);
			if (!rawVal || !Number.isFinite(parsed) || parsed < 0) {
				throw new DemoApiError(400, `Invalid value for ${name}: ${rawVal}`);
			}
			if (name === 'battery.charge.low' && parsed > 100) {
				throw new DemoApiError(400, 'battery.charge.low must be between 0 and 100');
			}
			found.value = String(Math.round(parsed));
			pushLog('info', `Set UPS variable ${name}=${found.value}`);
			refreshSnapshot(false);
			evaluatePolicy();
			notify();
			return { ok: true };
		}

		throw new DemoApiError(400, 'command or variable/value is required');
	}

	async function request(path: string, method = 'GET', body?: unknown): Promise<unknown> {
		const verb = method.toUpperCase();
		const cleanPath = path.split('?')[0];

		if (cleanPath === '/api/state' && verb === 'GET') {
			return cloneState();
		}

		if (cleanPath === '/api/ups/control' && verb === 'POST') {
			return handleUpsControl(body);
		}

		if (cleanPath === '/api/settings' && verb === 'PATCH') {
			settings = validateSettingsPatch(body, settings);
			pushLog('info', 'Updated auto-shutdown settings');
			evaluatePolicy();
			notify();
			return { ...settings };
		}

		if (cleanPath === '/api/auth/logout' && verb === 'POST') {
			return { ok: true };
		}

		if (cleanPath === '/api/clients' && verb === 'GET') {
			return clients.map((r) => ({ ...r.client, status: { ...r.status } }));
		}

		if (cleanPath === '/api/clients' && verb === 'POST') {
			if (!isPlainObject(body)) throw new DemoApiError(400, 'client must be an object');
			const normalized = normalizeClientInput(body, false);
			const id = `demo-client-${idCounter++}`;
			const record: DemoClientRecord = {
				client: { id, ...normalized },
				status: {
					id,
					health: normalized.ip ? 'online' : 'unknown',
					lastHeartbeat: normalized.ip ? now() : null,
					agentVersion: normalized.ip ? '0.1.0' : null,
					reachable: Boolean(normalized.ip),
					lastShutdownAt: null,
					lastWakeAt: null
				},
				loadWeight: 4
			};
			clients.push(record);
			pushLog('info', `Added machine ${record.client.name}`);
			refreshSnapshot(false);
			notify();
			return { ...record.client };
		}

		const clientAction = /^\/api\/clients\/([^/]+)(?:\/(ping|wake|shutdown))?$/.exec(cleanPath);
		if (clientAction) {
			const id = decodeURIComponent(clientAction[1]);
			const action = clientAction[2];
			const idx = clients.findIndex((r) => r.client.id === id);
			if (idx === -1) throw new DemoApiError(404, 'Client not found');
			const rec = clients[idx];

			if (!action && verb === 'PATCH') {
				if (!isPlainObject(body)) throw new DemoApiError(400, 'client patch must be an object');
				const merged: Record<string, unknown> = { ...rec.client };
				for (const [k, v] of Object.entries(body)) {
					if (v !== undefined) merged[k] = v;
				}
				const normalized = normalizeClientInput(merged, rec.client.hasAgentToken);
				rec.client = { id, ...normalized };
				pushLog('info', `Updated machine ${rec.client.name}`);
				refreshSnapshot(false);
				notify();
				return { ...rec.client };
			}

			if (!action && verb === 'DELETE') {
				const [removed] = clients.splice(idx, 1);
				pushLog('info', `Deleted machine ${removed.client.name}`);
				refreshSnapshot(false);
				notify();
				return { ok: true };
			}

			if (action === 'ping' && verb === 'POST') {
				if (!rec.client.ip.trim()) {
					throw new DemoApiError(400, `${rec.client.name}: no IP configured`);
				}
				if (rec.status.health === 'online') {
					const latencyMs = Math.max(1, Math.round(1 + random() * 3));
					rec.status.lastHeartbeat = now();
					rec.status.reachable = true;
					pushLog(
						'info',
						`Ping of ${rec.client.name} ok (${latencyMs}ms, agent ${rec.status.agentVersion ?? '0.1.0'})`
					);
					notify();
					return {
						ok: true,
						status: 200,
						version: rec.status.agentVersion ?? '0.1.0',
						hostname: rec.client.name,
						latencyMs,
						error: null
					};
				}
				pushLog('warn', `Ping of ${rec.client.name} failed: EHOSTUNREACH`);
				notify();
				return {
					ok: false,
					status: null,
					version: null,
					hostname: null,
					latencyMs: 12,
					error: 'EHOSTUNREACH'
				};
			}

			if (action === 'wake' && verb === 'POST') {
				if (!rec.client.mac.trim()) {
					throw new DemoApiError(400, `${rec.client.name}: no MAC address configured`);
				}
				rec.status.lastWakeAt = now();
				pushLog('info', `Sent Wake-on-LAN to ${rec.client.name} (${rec.client.mac})`);
				notify();
				if (!loadOff) {
					schedule(() => {
						if (loadOff) return;
						const target = clients.find((c) => c.client.id === id);
						if (!target) return;
						target.status.health = 'online';
						target.status.reachable = true;
						target.status.lastHeartbeat = now();
						pushLog('info', `${target.client.name} came online after Wake-on-LAN`);
						refreshSnapshot(false);
						notify();
					}, 2000);
				}
				return { ok: true };
			}

			if (action === 'shutdown' && verb === 'POST') {
				if (!rec.client.ip.trim()) {
					throw new DemoApiError(400, `${rec.client.name}: no IP configured`);
				}
				if (!rec.client.hasAgentToken) {
					throw new DemoApiError(400, `${rec.client.name}: no agent token configured`);
				}
				rec.status.lastShutdownAt = now();
				pushLog('info', `Shutdown command accepted by ${rec.client.name}`);
				notify();
				schedule(() => {
					const target = clients.find((c) => c.client.id === id);
					if (!target) return;
					target.status.health = 'offline';
					target.status.reachable = false;
					refreshSnapshot(false);
					notify();
				}, 800);
				return { ok: true };
			}
		}

		throw new DemoApiError(404, `Unknown demo endpoint: ${verb} ${cleanPath}`);
	}

	return {
		start() {
			if (tickTimer !== null) return;
			tickTimer = setInterval(tick, tickMs);
		},
		stop() {
			if (tickTimer !== null) {
				clearInterval(tickTimer);
				tickTimer = null;
			}
			clearAllTimers();
		},
		reset() {
			initCleanState();
			notify();
		},
		getScenario() {
			return scenario;
		},
		setScenario,
		getState() {
			return cloneState();
		},
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		request
	};
}

let singleton: DemoEngine | null = null;

export function getDemoEngine(): DemoEngine {
	if (!singleton) {
		singleton = createDemoEngine();
	}
	return singleton;
}
