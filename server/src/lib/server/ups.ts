import { config } from './config';
import { authEnabled } from './auth';
import { bus } from './events';
import * as nut from './nut';
import { getClients, getSettings, sanitizeClient } from './store';
import { refreshReachability, statusOf } from './clients';
import { evaluate, getPolicyState } from './policy';
import { ensureVapidKeys, evaluateUpsAlerts, getPushPublicState, handlePolicyAlert } from './push';
import { getPublicNotificationState, observeSnapshot } from './notifications';
import type { SentinelState, UpsCapabilities, UpsSnapshot } from '$lib/types';

function num(v: string | undefined): number | null {
	if (v === undefined) return null;
	const n = Number.parseFloat(v);
	return Number.isNaN(n) ? null : n;
}

function buildSnapshot(vars: Record<string, string>): UpsSnapshot {
	const status = (vars['ups.status'] ?? '').split(/\s+/).filter(Boolean);
	return {
		reachable: true,
		status,
		online: status.includes('OL'),
		onBattery: status.includes('OB'),
		lowBattery: status.includes('LB'),
		charge: num(vars['battery.charge']),
		runtime: num(vars['battery.runtime']),
		load: num(vars['ups.load']),
		realpowerNominal: num(vars['ups.realpower.nominal']),
		inputVoltage: num(vars['input.voltage']),
		outputVoltage: num(vars['output.voltage']),
		batteryVoltage: num(vars['battery.voltage']),
		beeper: vars['ups.beeper.status'] ?? null,
		testResult: vars['ups.test.result'] ?? null,
		model: vars['device.model'] ?? vars['ups.model'] ?? null,
		mfr: vars['device.mfr'] ?? vars['ups.mfr'] ?? null,
		serial: vars['device.serial'] ?? vars['ups.serial'] ?? null,
		vars,
		updatedAt: Date.now()
	};
}

const target: nut.NutTarget = {
	host: config.nut.host,
	port: config.nut.port,
	username: config.nut.username,
	password: config.nut.password
};

let snapshot: UpsSnapshot | null = null;
let capabilities: UpsCapabilities | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let running = false;
let capErrorLogged = false;
let inFlightPoll: Promise<void> | null = null;
let repollRequested = false;

export function getSnapshot(): UpsSnapshot | null {
	return snapshot;
}

export function getCapabilities(): UpsCapabilities | null {
	return capabilities;
}

export function buildState(): SentinelState {
	const clients = getClients()
		.map((c) => ({ ...sanitizeClient(c), status: statusOf(c) }))
		.sort((a, b) => a.shutdownOrder - b.shutdownOrder || a.name.localeCompare(b.name));
	return {
		ups: snapshot,
		capabilities,
		clients,
		settings: getSettings(),
		policy: getPolicyState(),
		push: getPushPublicState(),
		notifications: getPublicNotificationState(),
		log: bus.recentLog()
	};
}

export function publishState(): void {
	bus.publishState(buildState());
}

async function loadCapabilities() {
	if (capabilities) return;
	try {
		capabilities = await nut.readCapabilities(target, config.nut.ups);
		capErrorLogged = false;
	} catch (err) {
		if (!capErrorLogged) {
			capErrorLogged = true;
			bus.log('warn', `Could not read UPS capabilities: ${(err as Error).message}`);
		}
	}
}

async function doPoll() {
	try {
		const vars = await nut.readVars(target, config.nut.ups);
		snapshot = buildSnapshot(vars);
		await loadCapabilities();
	} catch (err) {
		const prev = snapshot;
		snapshot = {
			reachable: false,
			status: [],
			online: false,
			onBattery: false,
			lowBattery: false,
			charge: prev?.charge ?? null,
			runtime: prev?.runtime ?? null,
			load: null,
			realpowerNominal: prev?.realpowerNominal ?? null,
			inputVoltage: null,
			outputVoltage: null,
			batteryVoltage: null,
			beeper: prev?.beeper ?? null,
			testResult: prev?.testResult ?? null,
			model: prev?.model ?? null,
			mfr: prev?.mfr ?? null,
			serial: prev?.serial ?? null,
			vars: prev?.vars ?? {},
			updatedAt: Date.now(),
			error: (err as Error).message
		};
	}

	try {
		await refreshReachability();
	} catch {
		/* non-fatal */
	}

	if (snapshot) {
		evaluate(snapshot);
		evaluateUpsAlerts(snapshot);
		observeSnapshot(snapshot);
	}
	publishState();
}

function poll(): Promise<void> {
	if (inFlightPoll) {
		repollRequested = true;
		return inFlightPoll;
	}
	inFlightPoll = (async () => {
		do {
			repollRequested = false;
			await doPoll();
		} while (repollRequested);
	})().finally(() => {
		inFlightPoll = null;
	});
	return inFlightPoll;
}

function scheduleNext() {
	if (!running) return;
	timer = setTimeout(() => {
		timer = null;
		void poll().finally(() => scheduleNext());
	}, config.pollIntervalMs);
	timer.unref?.();
}

/** Force an immediate poll (used by the NUT event hook for low latency). */
export async function pollNow() {
	await poll();
}

export function start() {
	if (running) return;
	running = true;
	bus.log(
		'info',
		`Starting UPS poller (NUT ${config.nut.host}:${config.nut.port} ups=${config.nut.ups})`
	);
	if (authEnabled() && !config.apiToken) {
		bus.log(
			'warn',
			'Dashboard passkey auth is enabled but SENTINEL_API_TOKEN is empty; /api/ups/event is unauthenticated'
		);
	}
	bus.on?.('policy-changed', publishState);
	bus.on?.('push-changed', publishState);
	bus.on?.('policy-alert', handlePolicyAlert);
	bus.on?.('notifications-changed', publishState);
	void ensureVapidKeys().catch((err) => {
		bus.log('warn', `Failed to initialize VAPID keys: ${(err as Error).message}`);
	});
	process.once('sveltekit:shutdown', stop);
	void poll().finally(() => scheduleNext());
}

export function stop() {
	running = false;
	if (timer) {
		clearTimeout(timer);
		timer = null;
	}
	bus.off?.('policy-changed', publishState);
	bus.off?.('push-changed', publishState);
	bus.off?.('policy-alert', handlePolicyAlert);
	bus.off?.('notifications-changed', publishState);
}

// ---- Control operations ----

async function requireCapabilities(): Promise<UpsCapabilities> {
	if (!capabilities) await loadCapabilities();
	if (!capabilities) throw new Error('UPS capabilities are not available');
	return capabilities;
}

export async function runControlCommand(command: string): Promise<void> {
	const caps = await requireCapabilities();
	if (!caps.commands.includes(command)) {
		throw new Error(`Command not supported by this UPS: ${command}`);
	}
	await nut.runCommand(target, config.nut.ups, command);
	bus.log('info', `Ran UPS command: ${command}`);
	await poll();
}

export async function setControlVariable(name: string, value: string): Promise<void> {
	const caps = await requireCapabilities();
	if (!caps.rw.some((v) => v.name === name)) {
		throw new Error(`Variable not settable on this UPS: ${name}`);
	}
	await nut.setVariable(target, config.nut.ups, name, value);
	bus.log('info', `Set UPS variable ${name}=${value}`);
	await poll();
}
