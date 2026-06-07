import { exec } from 'node:child_process';
import { config } from './config';
import { bus } from './events';
import { getClients, getSettings } from './store';
import { shutdown } from './clients';
import type { UpsSnapshot } from '$lib/types';

interface PolicyState {
	onBatterySince: number | null;
	triggered: boolean;
	sequenceRunning: boolean;
	nextActionAt: number | null;
	message: string;
}

const state: PolicyState = {
	onBatterySince: null,
	triggered: false,
	sequenceRunning: false,
	nextActionAt: null,
	message: 'On line power'
};

export function getPolicyState() {
	return {
		onBatterySince: state.onBatterySince,
		triggered: state.triggered,
		nextActionAt: state.nextActionAt,
		message: state.message
	};
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function runSequence(reason: string) {
	if (state.sequenceRunning) return;
	state.sequenceRunning = true;
	state.triggered = true;
	state.message = `Shutting down clients (${reason})`;
	bus.log('warn', `Auto-shutdown triggered: ${reason}`);

	const settings = getSettings();
	const clients = getClients()
		.filter((c) => c.enabled)
		.sort((a, b) => a.shutdownOrder - b.shutdownOrder);

	for (const client of clients) {
		try {
			await shutdown(client);
		} catch {
			// shutdown() already logged the failure; continue with the rest.
		}
		if (client.shutdownDelaySec > 0) await sleep(client.shutdownDelaySec * 1000);
	}

	bus.log('info', 'Client shutdown sequence complete');

	if (settings.shutdownSelf) {
		if (config.selfShutdownCmd) {
			bus.log('warn', `Running self-shutdown command: ${config.selfShutdownCmd}`);
			exec(config.selfShutdownCmd, (err: Error | null) => {
				if (err) bus.log('error', `Self-shutdown command failed: ${err.message}`);
			});
		} else {
			bus.log(
				'warn',
				'shutdownSelf is enabled but SELF_SHUTDOWN_CMD is not set; skipping host shutdown'
			);
		}
	}

	state.message = `Shutdown sequence finished (${reason})`;
	state.sequenceRunning = false;
}

/** Called on every poll with the latest UPS snapshot. */
export function evaluate(snapshot: UpsSnapshot) {
	const settings = getSettings();

	if (!snapshot.reachable) {
		// Don't make shutdown decisions on stale/failed reads.
		return;
	}

	if (snapshot.onBattery) {
		const now = Date.now();
		if (state.onBatterySince === null) {
			state.onBatterySince = now;
			state.triggered = false;
			bus.log('warn', 'UPS switched to BATTERY power');
		}

		const onBatterySecs = (now - state.onBatterySince) / 1000;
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

		state.nextActionAt = settings.autoShutdownEnabled
			? state.onBatterySince + settings.onBatteryGraceSec * 1000
			: null;

		if (!state.triggered) {
			state.message = settings.autoShutdownEnabled
				? `On battery ${Math.round(onBatterySecs)}s — shutdown at grace/threshold`
				: 'On battery — auto-shutdown disabled';
		}

		if (settings.autoShutdownEnabled && !state.triggered) {
			let reason = '';
			if (lowBatt) reason = 'UPS reports LOW BATTERY';
			else if (chargeHit) reason = `charge ${snapshot.charge}% ≤ ${settings.chargeThresholdPct}%`;
			else if (runtimeHit)
				reason = `runtime ${snapshot.runtime}s ≤ ${settings.runtimeThresholdSec}s`;
			else if (graceElapsed) reason = `on battery ${settings.onBatteryGraceSec}s grace elapsed`;

			if (reason) {
				void runSequence(reason);
			}
		}
	} else {
		// On line power.
		if (state.onBatterySince !== null) {
			bus.log('info', 'Power restored — UPS back on line');
		}
		state.onBatterySince = null;
		state.triggered = false;
		state.nextActionAt = null;
		if (!state.sequenceRunning) state.message = 'On line power';
	}
}
