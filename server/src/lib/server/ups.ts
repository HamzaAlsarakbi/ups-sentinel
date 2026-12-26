import { config } from './config';
import { bus } from './events';
import * as nut from './nut';
import { getClients, getSettings } from './store';
import { refreshReachability, statusOf } from './clients';
import { evaluate, getPolicyState } from './policy';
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
let timer: ReturnType<typeof setInterval> | null = null;
let capsAttempted = false;

export function getSnapshot(): UpsSnapshot | null {
	return snapshot;
}

export function getCapabilities(): UpsCapabilities | null {
	return capabilities;
}

export function buildState(): SentinelState {
	const clients = getClients()
		.map((c) => ({ ...c, status: statusOf(c) }))
		.sort((a, b) => a.shutdownOrder - b.shutdownOrder || a.name.localeCompare(b.name));
	return {
		ups: snapshot,
		capabilities,
		clients,
		settings: getSettings(),
		policy: getPolicyState(),
		log: bus.recentLog()
	};
}

function publish() {
	bus.publishState(buildState());
}

async function loadCapabilities() {
	if (capsAttempted && capabilities) return;
	capsAttempted = true;
	try {
		capabilities = await nut.readCapabilities(target, config.nut.ups);
	} catch (err) {
		bus.log('warn', `Could not read UPS capabilities: ${(err as Error).message}`);
	}
}

async function poll() {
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

	if (snapshot) evaluate(snapshot);
	publish();
}

/** Force an immediate poll (used by the NUT event hook for low latency). */
export async function pollNow() {
	await poll();
}

export function start() {
	if (timer) return;
	bus.log(
		'info',
		`Starting UPS poller (NUT ${config.nut.host}:${config.nut.port} ups=${config.nut.ups})`
	);
	void poll();
	timer = setInterval(() => void poll(), config.pollIntervalMs);
}

// ---- Control operations ----

export async function runControlCommand(command: string): Promise<void> {
	if (capabilities && !capabilities.commands.includes(command)) {
		throw new Error(`Command not supported by this UPS: ${command}`);
	}
	await nut.runCommand(target, config.nut.ups, command);
	bus.log('info', `Ran UPS command: ${command}`);
	await poll();
}

export async function setControlVariable(name: string, value: string): Promise<void> {
	if (capabilities && !capabilities.rw.some((v) => v.name === name)) {
		throw new Error(`Variable not settable on this UPS: ${name}`);
	}
	await nut.setVariable(target, config.nut.ups, name, value);
	bus.log('info', `Set UPS variable ${name}=${value}`);
	await poll();
}
