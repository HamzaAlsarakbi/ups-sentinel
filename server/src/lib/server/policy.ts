import { exec } from 'node:child_process';
import { config } from './config';
import { bus } from './events';
import { getClients, getSettings } from './store';
import { shutdown } from './clients';
import {
	notifyShutdownAborted,
	notifyShutdownFinished,
	notifyShutdownStarted
} from './notifications';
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

let sequenceAbort: AbortController | null = null;

export function getPolicyState() {
	return {
		onBatterySince: state.onBatterySince,
		triggered: state.triggered,
		nextActionAt: state.nextActionAt,
		message: state.message
	};
}

function interruptibleSleep(ms: number, signal: AbortSignal): Promise<boolean> {
	if (signal.aborted) return Promise.resolve(false);
	return new Promise((resolve) => {
		const onAbort = () => {
			clearTimeout(timer);
			resolve(false);
		};
		const timer = setTimeout(() => {
			signal.removeEventListener('abort', onAbort);
			resolve(true);
		}, ms);
		signal.addEventListener('abort', onAbort, { once: true });
	});
}

async function runSequence(reason: string) {
	if (state.sequenceRunning) return;
	const ac = new AbortController();
	sequenceAbort = ac;
	state.sequenceRunning = true;
	state.triggered = true;
	state.message = `Shutting down clients (${reason})`;
	bus.log('warn', `Auto-shutdown triggered: ${reason}`);
	bus.emit?.('policy-changed');

	const settings = getSettings();
	const clients = getClients()
		.filter((c) => c.enabled)
		.sort((a, b) => a.shutdownOrder - b.shutdownOrder);

	bus.emit?.('policy-alert', {
		type: 'shutdown-triggered',
		reason,
		clientCount: clients.length
	});

	const succeeded: string[] = [];
	const failed: Array<{ name: string; error: string }> = [];
	void notifyShutdownStarted(
		reason,
		clients.map((c) => c.name)
	).catch(() => {});

	for (const client of clients) {
		if (ac.signal.aborted) break;
		try {
			await shutdown(client);
			succeeded.push(client.name);
		} catch (err) {
			// shutdown() already logged the failure; continue with the rest.
			failed.push({
				name: client.name,
				error: err instanceof Error ? err.message : 'shutdown failed'
			});
		}
		if (ac.signal.aborted) break;
		if (client.shutdownDelaySec > 0) {
			const completed = await interruptibleSleep(client.shutdownDelaySec * 1000, ac.signal);
			if (!completed) break;
		}
	}

	if (ac.signal.aborted) {
		bus.log('info', 'Client shutdown sequence aborted — power restored');
		void notifyShutdownAborted(succeeded, failed).catch(() => {});
		state.sequenceRunning = false;
		if (sequenceAbort === ac) sequenceAbort = null;
		state.message = 'On line power';
		bus.emit?.('policy-alert', { type: 'shutdown-aborted' });
		bus.emit?.('policy-changed');
		return;
	}

	bus.log('info', 'Client shutdown sequence complete');

	const willShutdownSelf = settings.shutdownSelf && Boolean(config.selfShutdownCmd);
	const finishAlert = notifyShutdownFinished(reason, {
		succeeded,
		failed,
		shutdownSelf: willShutdownSelf
	}).catch(() => {});

	if (settings.shutdownSelf) {
		if (config.selfShutdownCmd) {
			await Promise.race([finishAlert, new Promise<void>((resolve) => setTimeout(resolve, 5000))]);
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
	if (sequenceAbort === ac) sequenceAbort = null;
	bus.emit?.('policy-changed');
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
	} else if (snapshot.online) {
		// Explicit return to line power.
		if (state.sequenceRunning && sequenceAbort) {
			sequenceAbort.abort();
		}
		if (state.onBatterySince !== null) {
			bus.log('info', 'Power restored — UPS back on line');
		}
		state.onBatterySince = null;
		state.triggered = false;
		state.nextActionAt = null;
		state.message = 'On line power';
	}
	// If reachable but neither onBattery nor online (indeterminate status),
	// preserve onBatterySince and avoid falsely treating power as restored.
}
