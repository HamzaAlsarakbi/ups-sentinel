import { config } from './config';
import { bus } from './events';
import {
	deletePushSubscription,
	getPushSubscription,
	getPushSubscriptions,
	getSettings,
	getVapidKeys,
	recordPushDelivery,
	sanitizePushSubscription,
	setVapidKeys
} from './store';
import {
	generateVapidKeys,
	isValidVapidSubject,
	sendWebPush,
	validateVapidKeys,
	type SendWebPushOptions,
	type WebPushPayload
} from './webpush';
import type {
	PushPublicState,
	PushSubscriptionRecord,
	UpsSnapshot,
	VapidKeyPair
} from '$lib/types';

export interface VapidRuntimeState {
	configured: boolean;
	keys: VapidKeyPair | null;
	subject: string | null;
	error: string | null;
}

export interface PolicyAlertEvent {
	type: 'shutdown-triggered' | 'shutdown-aborted';
	reason?: string;
	clientCount?: number;
}

export interface PushSendItemResult {
	id: string;
	label: string;
	ok: boolean;
	status: number;
	gone: boolean;
	error?: string;
}

export interface PushSendSummary {
	sent: number;
	failed: number;
	removed: number;
	results: PushSendItemResult[];
}

let vapidState: VapidRuntimeState | null = null;
let vapidErrorLogged: string | null = null;

function logVapidErrorOnce(msg: string) {
	if (vapidErrorLogged === msg) return;
	vapidErrorLogged = msg;
	bus.log('warn', msg);
}

function resolveEnvOrStoredVapid(): VapidRuntimeState | 'needs-generate' {
	const envPub = config.vapid.publicKey.trim();
	const envPriv = config.vapid.privateKey.trim();
	const subject = config.vapid.subject.trim();

	if (!isValidVapidSubject(subject)) {
		const error =
			'Invalid VAPID_SUBJECT: must be mailto:user@domain.tld or https://domain.tld (not localhost or IP)';
		logVapidErrorOnce(error);
		return { configured: false, keys: null, subject: null, error };
	}

	if (envPub || envPriv) {
		if (!envPub || !envPriv) {
			const error =
				'Partial VAPID configuration: both VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY must be set';
			logVapidErrorOnce(error);
			return { configured: false, keys: null, subject: null, error };
		}
		if (!validateVapidKeys(envPub, envPriv)) {
			const error =
				'Invalid VAPID key pair: VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY do not form a valid P-256 pair';
			logVapidErrorOnce(error);
			return { configured: false, keys: null, subject: null, error };
		}
		vapidErrorLogged = null;
		return {
			configured: true,
			keys: { publicKey: envPub, privateKey: envPriv },
			subject,
			error: null
		};
	}

	const stored = getVapidKeys();
	if (stored && validateVapidKeys(stored.publicKey, stored.privateKey)) {
		vapidErrorLogged = null;
		return { configured: true, keys: stored, subject, error: null };
	}

	return 'needs-generate';
}

export function getVapidState(): VapidRuntimeState {
	if (vapidState) return vapidState;
	const resolved = resolveEnvOrStoredVapid();
	if (resolved === 'needs-generate') {
		return { configured: false, keys: null, subject: null, error: null };
	}
	vapidState = resolved;
	return vapidState;
}

export async function ensureVapidKeys(): Promise<VapidRuntimeState> {
	const resolved = resolveEnvOrStoredVapid();
	if (resolved !== 'needs-generate') {
		vapidState = resolved;
		return vapidState;
	}
	const generated = generateVapidKeys();
	await setVapidKeys(generated);
	bus.log('info', 'Generated and persisted new VAPID key pair for Web Push');
	vapidErrorLogged = null;
	vapidState = {
		configured: true,
		keys: generated,
		subject: config.vapid.subject.trim(),
		error: null
	};
	return vapidState;
}

export function getPushPublicState(): PushPublicState {
	const state = getVapidState();
	return {
		configured: state.configured,
		vapidPublicKey: state.configured && state.keys ? state.keys.publicKey : null,
		error: state.error,
		subscriptions: getPushSubscriptions().map(sanitizePushSubscription)
	};
}

async function sendToSubscriptions(
	targets: PushSubscriptionRecord[],
	payload: WebPushPayload,
	opts?: SendWebPushOptions
): Promise<PushSendSummary> {
	const state = await ensureVapidKeys();
	if (!state.configured || !state.keys || !state.subject || targets.length === 0) {
		return { sent: 0, failed: 0, removed: 0, results: [] };
	}

	const vapid = { ...state.keys, subject: state.subject };
	const settled = await Promise.allSettled(
		targets.map(async (sub) => {
			const res = await sendWebPush(sub, payload, vapid, opts);
			if (res.ok) {
				await recordPushDelivery(sub.id, { ok: true });
			} else if (res.gone) {
				await deletePushSubscription(sub.id);
				bus.log('info', `Removed expired push subscription: ${sub.label} (${res.status})`);
			} else {
				await recordPushDelivery(sub.id, { ok: false, error: res.error });
				bus.log('warn', `Push delivery to ${sub.label} failed: ${res.error ?? 'unknown error'}`);
			}
			return {
				id: sub.id,
				label: sub.label,
				ok: res.ok,
				status: res.status,
				gone: res.gone,
				...(res.error ? { error: res.error } : {})
			} satisfies PushSendItemResult;
		})
	);

	const results: PushSendItemResult[] = [];
	let sent = 0;
	let failed = 0;
	let removed = 0;

	for (let i = 0; i < settled.length; i++) {
		const item = settled[i];
		if (item.status === 'fulfilled') {
			results.push(item.value);
			if (item.value.ok) sent++;
			else if (item.value.gone) removed++;
			else failed++;
		} else {
			const sub = targets[i];
			const msg = (item.reason as Error)?.message || 'Unexpected push error';
			await recordPushDelivery(sub.id, { ok: false, error: msg }).catch(() => {});
			bus.log('warn', `Push delivery to ${sub.label} threw: ${msg}`);
			failed++;
			results.push({ id: sub.id, label: sub.label, ok: false, status: 0, gone: false, error: msg });
		}
	}

	bus.emit?.('push-changed');
	return { sent, failed, removed, results };
}

export async function sendPushToAll(
	payload: WebPushPayload,
	opts?: SendWebPushOptions
): Promise<PushSendSummary> {
	return sendToSubscriptions(getPushSubscriptions(), payload, opts);
}

export async function sendTestNotification(
	id?: string,
	opts?: SendWebPushOptions
): Promise<PushSendSummary> {
	const targets = id
		? (() => {
				const found = getPushSubscription(id);
				return found ? [found] : [];
			})()
		: getPushSubscriptions();

	return sendToSubscriptions(
		targets,
		{
			title: 'UPS Sentinel',
			body: 'Test notification delivered successfully.',
			tag: 'ups-test',
			url: '/',
			urgent: false
		},
		{ ...opts, urgency: 'normal' }
	);
}

// ---- Alert transition tracking ----

let consecutiveUnreachable = 0;
let unreachableAlerted = false;
let wasOnBattery = false;
let onBatteryStartedAt: number | null = null;
let wasLowBattery = false;
let wasReplaceBattery = false;

export function resetAlertState(): void {
	consecutiveUnreachable = 0;
	unreachableAlerted = false;
	wasOnBattery = false;
	onBatteryStartedAt = null;
	wasLowBattery = false;
	wasReplaceBattery = false;
}

function fmtDurationSec(sec: number): string {
	const s = Math.max(0, Math.round(sec));
	if (s < 60) return `${s}s`;
	const m = Math.floor(s / 60);
	const rem = s % 60;
	if (m < 60) return rem > 0 ? `${m}m ${rem}s` : `${m}m`;
	const h = Math.floor(m / 60);
	return `${h}h ${m % 60}m`;
}

function dispatchNonBlocking(payload: WebPushPayload, urgency: 'high' | 'normal'): void {
	void sendPushToAll(payload, { urgency }).catch((err) => {
		bus.log('warn', `Push dispatch error: ${(err as Error).message}`);
	});
}

export function evaluateUpsAlerts(snapshot: UpsSnapshot): void {
	const pushSettings = getSettings().push;

	if (!snapshot.reachable) {
		consecutiveUnreachable++;
		if (consecutiveUnreachable >= 2 && !unreachableAlerted) {
			unreachableAlerted = true;
			if (pushSettings.enabled && pushSettings.events.upsUnreachable) {
				dispatchNonBlocking(
					{
						title: 'UPS unreachable',
						body: snapshot.error
							? `Lost connection to NUT: ${snapshot.error}`
							: 'Lost connection to NUT server.',
						tag: 'ups-unreachable',
						url: '/',
						urgent: false
					},
					'normal'
				);
			}
		}
		// Keep wasOnBattery/wasLowBattery intact across temporary unreachable polls.
		return;
	}

	consecutiveUnreachable = 0;
	if (unreachableAlerted) {
		unreachableAlerted = false;
		if (pushSettings.enabled && pushSettings.events.upsUnreachable) {
			dispatchNonBlocking(
				{
					title: 'UPS connection restored',
					body: 'Communication with NUT has been re-established.',
					tag: 'ups-unreachable',
					url: '/',
					urgent: false
				},
				'normal'
			);
		}
	}

	if (snapshot.onBattery && !wasOnBattery) {
		wasOnBattery = true;
		onBatteryStartedAt = Date.now();
		if (pushSettings.enabled && pushSettings.events.onBattery) {
			const parts: string[] = [];
			if (snapshot.charge !== null) parts.push(`Charge ${snapshot.charge}%`);
			if (snapshot.runtime !== null) parts.push(`Runtime ${fmtDurationSec(snapshot.runtime)}`);
			if (snapshot.load !== null) parts.push(`Load ${snapshot.load}%`);
			dispatchNonBlocking(
				{
					title: 'UPS on battery power',
					body: parts.length ? parts.join(' · ') : 'Mains power lost; running on battery.',
					tag: 'ups-power',
					url: '/',
					urgent: true
				},
				'high'
			);
		}
	}

	if (snapshot.lowBattery && !wasLowBattery) {
		wasLowBattery = true;
		if (pushSettings.enabled && pushSettings.events.lowBattery) {
			const chargeStr = snapshot.charge !== null ? ` (${snapshot.charge}% remaining)` : '';
			dispatchNonBlocking(
				{
					title: 'UPS low battery',
					body: `Battery critically low${chargeStr}. Shutdown imminent.`,
					tag: 'ups-lowbatt',
					url: '/',
					urgent: true
				},
				'high'
			);
		}
	} else if (!snapshot.lowBattery) {
		wasLowBattery = false;
	}

	if (wasOnBattery && snapshot.online && !snapshot.onBattery) {
		const durationSec = onBatteryStartedAt ? (Date.now() - onBatteryStartedAt) / 1000 : 0;
		wasOnBattery = false;
		onBatteryStartedAt = null;
		wasLowBattery = false;
		if (pushSettings.enabled && pushSettings.events.powerRestored) {
			const parts = [`Outage lasted ${fmtDurationSec(durationSec)}`];
			if (snapshot.charge !== null) parts.push(`Charge ${snapshot.charge}%`);
			dispatchNonBlocking(
				{
					title: 'Power restored',
					body: parts.join(' · '),
					tag: 'ups-power',
					url: '/',
					urgent: false
				},
				'normal'
			);
		}
	}

	const hasRb = snapshot.status.includes('RB');
	if (hasRb && !wasReplaceBattery) {
		wasReplaceBattery = true;
		if (pushSettings.enabled && pushSettings.events.replaceBattery) {
			dispatchNonBlocking(
				{
					title: 'Replace UPS battery',
					body: 'UPS reported the Replace Battery (RB) status flag.',
					tag: 'ups-battery',
					url: '/',
					urgent: false
				},
				'normal'
			);
		}
	} else if (!hasRb) {
		wasReplaceBattery = false;
	}
}

export function handlePolicyAlert(event: PolicyAlertEvent): void {
	const pushSettings = getSettings().push;
	if (!pushSettings.enabled || !pushSettings.events.shutdownTriggered) return;

	if (event.type === 'shutdown-triggered') {
		const count = event.clientCount ?? 0;
		const clientStr = count === 1 ? '1 client' : `${count} clients`;
		dispatchNonBlocking(
			{
				title: 'Shutdown sequence triggered',
				body: `Shutting down ${clientStr}: ${event.reason || 'policy threshold reached'}.`,
				tag: 'ups-shutdown',
				url: '/',
				urgent: true
			},
			'high'
		);
	} else if (event.type === 'shutdown-aborted') {
		dispatchNonBlocking(
			{
				title: 'Shutdown sequence aborted',
				body: 'Line power returned; remaining client shutdowns canceled.',
				tag: 'ups-shutdown',
				url: '/',
				urgent: false
			},
			'normal'
		);
	}
}

export function inferDeviceLabel(ua: string): string {
	if (!ua) return 'Browser';
	if (/iPhone/i.test(ua)) return 'iPhone';
	if (/iPad/i.test(ua)) return 'iPad';

	let browser = '';
	if (/Edg\//i.test(ua)) browser = 'Edge';
	else if (/Firefox\//i.test(ua)) browser = 'Firefox';
	else if (/Chrome\//i.test(ua) || /Chromium\//i.test(ua)) browser = 'Chrome';
	else if (/Safari\//i.test(ua)) browser = 'Safari';

	let os = '';
	if (/Android/i.test(ua)) os = 'Android';
	else if (/Macintosh|Mac OS X/i.test(ua)) os = 'macOS';
	else if (/Windows/i.test(ua)) os = 'Windows';
	else if (/Linux/i.test(ua)) os = 'Linux';

	if (browser && os) return `${browser} on ${os}`;
	return browser || os || 'Browser';
}
