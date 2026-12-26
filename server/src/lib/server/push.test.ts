import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { PushSubscriptionRecord, Settings, UpsSnapshot, VapidKeyPair } from '$lib/types';
import { generateVapidKeys } from './webpush';

const envVapid = {
	publicKey: '',
	privateKey: '',
	subject: 'mailto:ups-sentinel@example.com'
};

let storedVapid: VapidKeyPair | null = null;
let subs: PushSubscriptionRecord[] = [];
let settings: Settings;

const sendWebPushMock = vi.fn();
const busLogMock = vi.fn();
const busEmitMock = vi.fn();
const setVapidKeysMock = vi.fn(async (k: VapidKeyPair) => {
	storedVapid = { ...k };
	return k;
});
const recordPushDeliveryMock = vi.fn(async () => true);
const deletePushSubscriptionMock = vi.fn(async (id: string) => {
	const before = subs.length;
	subs = subs.filter((s) => s.id !== id);
	return subs.length < before;
});

function defaultSettings(over?: Partial<Settings['push']>): Settings {
	return {
		autoShutdownEnabled: true,
		onBatteryGraceSec: 120,
		triggerOnLowBattery: true,
		chargeThresholdPct: 0,
		runtimeThresholdSec: 300,
		shutdownSelf: false,
		push: {
			enabled: over?.enabled ?? true,
			events: {
				onBattery: true,
				lowBattery: true,
				powerRestored: true,
				replaceBattery: true,
				upsUnreachable: true,
				shutdownTriggered: true,
				...(over?.events ?? {})
			}
		}
	};
}

function mkSub(
	id: string,
	endpoint = `https://web.push.apple.com/sub/${id}`
): PushSubscriptionRecord {
	return {
		id,
		endpoint,
		keys: { p256dh: 'p256dh-key', auth: 'auth-key' },
		label: `Device ${id}`,
		userAgent: 'TestUA',
		createdAt: 1000,
		lastSuccessAt: null,
		lastErrorAt: null,
		lastError: null
	};
}

function snap(over: Partial<UpsSnapshot> = {}): UpsSnapshot {
	return {
		reachable: true,
		status: ['OL'],
		online: true,
		onBattery: false,
		lowBattery: false,
		charge: 100,
		runtime: 2400,
		load: 25,
		realpowerNominal: 900,
		inputVoltage: 121,
		outputVoltage: 121,
		batteryVoltage: 27,
		beeper: 'enabled',
		testResult: null,
		model: 'CP1500',
		mfr: 'CyberPower',
		serial: null,
		vars: {},
		updatedAt: Date.now(),
		...over
	};
}

async function freshPush() {
	vi.resetModules();
	vi.doMock('./config', () => ({ config: { vapid: envVapid } }));
	vi.doMock('./events', () => ({ bus: { log: busLogMock, emit: busEmitMock } }));
	vi.doMock('./store', () => ({
		getSettings: () => settings,
		getVapidKeys: () => storedVapid,
		setVapidKeys: setVapidKeysMock,
		getPushSubscriptions: () => subs,
		getPushSubscription: (id: string) => subs.find((s) => s.id === id),
		recordPushDelivery: recordPushDeliveryMock,
		deletePushSubscription: deletePushSubscriptionMock,
		sanitizePushSubscription: (s: PushSubscriptionRecord) => ({
			id: s.id,
			label: s.label,
			endpointHost: new URL(s.endpoint).host,
			endpointHash: `hash-${s.id}`,
			createdAt: s.createdAt,
			lastSuccessAt: s.lastSuccessAt,
			lastErrorAt: s.lastErrorAt,
			lastError: s.lastError
		})
	}));
	vi.doMock('./webpush', async (importOriginal) => {
		const actual = await importOriginal<typeof import('./webpush')>();
		return {
			...actual,
			sendWebPush: sendWebPushMock
		};
	});
	return import('./push');
}

beforeEach(() => {
	vi.clearAllMocks();
	envVapid.publicKey = '';
	envVapid.privateKey = '';
	envVapid.subject = 'mailto:ups-sentinel@example.com';
	storedVapid = null;
	subs = [mkSub('s1')];
	settings = defaultSettings();
	sendWebPushMock.mockResolvedValue({ ok: true, status: 201, gone: false });
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe('VAPID initialization and public state', () => {
	it('auto-generates and persists VAPID keys when none are configured', async () => {
		const push = await freshPush();
		const state = await push.ensureVapidKeys();
		expect(state.configured).toBe(true);
		expect(state.keys?.publicKey).toBeTruthy();
		expect(setVapidKeysMock).toHaveBeenCalledOnce();

		const pub = push.getPushPublicState();
		expect(pub.configured).toBe(true);
		expect(pub.vapidPublicKey).toBe(state.keys?.publicKey);
		expect(pub.error).toBeNull();
		expect(pub.subscriptions).toHaveLength(1);
		expect('privateKey' in pub).toBe(false);
		expect('endpoint' in pub.subscriptions[0]).toBe(false);
	});

	it('uses valid env VAPID keys without writing to store', async () => {
		const pair = generateVapidKeys();
		envVapid.publicKey = pair.publicKey;
		envVapid.privateKey = pair.privateKey;
		envVapid.subject = 'https://ups.example.com';

		const push = await freshPush();
		const state = await push.ensureVapidKeys();
		expect(state.configured).toBe(true);
		expect(state.keys).toEqual(pair);
		expect(setVapidKeysMock).not.toHaveBeenCalled();
	});

	it('reports error without crashing on partial or invalid env VAPID keys or invalid subject, logging once', async () => {
		envVapid.publicKey = 'only-pub-set';
		envVapid.privateKey = '';
		const push1 = await freshPush();
		const s1 = await push1.ensureVapidKeys();
		expect(s1.configured).toBe(false);
		expect(s1.error).toMatch(/VAPID/);
		await push1.ensureVapidKeys();
		const warns1 = busLogMock.mock.calls.filter(([l]) => l === 'warn');
		expect(warns1).toHaveLength(1);

		vi.clearAllMocks();
		envVapid.publicKey = 'bad';
		envVapid.privateKey = 'bad';
		const push2 = await freshPush();
		expect((await push2.ensureVapidKeys()).configured).toBe(false);

		vi.clearAllMocks();
		envVapid.publicKey = '';
		envVapid.privateKey = '';
		envVapid.subject = 'mailto:admin@localhost';
		const push3 = await freshPush();
		const s3 = await push3.ensureVapidKeys();
		expect(s3.configured).toBe(false);
		expect(s3.error).toMatch(/VAPID_SUBJECT/);
	});
});

describe('delivery, pruning, and test notifications', () => {
	it('records delivery success, prunes 404/410 gone subscriptions, records errors, and emits push-changed', async () => {
		subs = [mkSub('ok-1'), mkSub('gone-2'), mkSub('err-3')];
		sendWebPushMock
			.mockResolvedValueOnce({ ok: true, status: 201, gone: false })
			.mockResolvedValueOnce({ ok: false, status: 410, gone: true, error: 'HTTP 410' })
			.mockResolvedValueOnce({ ok: false, status: 503, gone: false, error: 'HTTP 503' });

		const push = await freshPush();
		await push.ensureVapidKeys();
		const res = await push.sendTestNotification();

		expect(res.sent).toBe(1);
		expect(res.removed).toBe(1);
		expect(res.failed).toBe(1);
		expect(recordPushDeliveryMock).toHaveBeenCalledWith('ok-1', { ok: true });
		expect(deletePushSubscriptionMock).toHaveBeenCalledWith('gone-2');
		expect(recordPushDeliveryMock).toHaveBeenCalledWith('err-3', { ok: false, error: 'HTTP 503' });
		expect(busEmitMock).toHaveBeenCalledWith('push-changed');
	});

	it('sends test notification to a single subscription when id is given', async () => {
		subs = [mkSub('a'), mkSub('b')];
		const push = await freshPush();
		await push.ensureVapidKeys();
		const res = await push.sendTestNotification('b');
		expect(res.sent).toBe(1);
		expect(sendWebPushMock).toHaveBeenCalledTimes(1);
		expect(sendWebPushMock.mock.calls[0][0].endpoint).toContain('/sub/b');
	});
});

describe('UPS and policy alert state machine', () => {
	it('does not fire powerRestored on initial online startup poll', async () => {
		const push = await freshPush();
		await push.ensureVapidKeys();
		push.resetAlertState();

		push.evaluateUpsAlerts(snap({ online: true, onBattery: false }));
		await Promise.resolve();
		expect(sendWebPushMock).not.toHaveBeenCalled();
	});

	it('fires onBattery once per outage, lowBattery once, and powerRestored with duration on OL recovery', async () => {
		const push = await freshPush();
		await push.ensureVapidKeys();
		push.resetAlertState();

		// Startup online
		push.evaluateUpsAlerts(snap({ online: true, onBattery: false }));
		// Switch to battery (repeated polls must dedupe)
		push.evaluateUpsAlerts(
			snap({ online: false, onBattery: true, status: ['OB'], charge: 85, runtime: 1500, load: 30 })
		);
		push.evaluateUpsAlerts(
			snap({ online: false, onBattery: true, status: ['OB'], charge: 84, runtime: 1480, load: 30 })
		);
		await vi.waitFor(() => expect(sendWebPushMock).toHaveBeenCalledTimes(1));
		expect(sendWebPushMock.mock.calls[0][1]).toMatchObject({
			tag: 'ups-power',
			urgent: true
		});
		expect(sendWebPushMock.mock.calls[0][1].body).toMatch(/85%/);
		expect(sendWebPushMock.mock.calls[0][3]).toMatchObject({ urgency: 'high' });

		// Low battery transition
		push.evaluateUpsAlerts(
			snap({
				online: false,
				onBattery: true,
				lowBattery: true,
				status: ['OB', 'LB'],
				charge: 18,
				runtime: 180
			})
		);
		push.evaluateUpsAlerts(
			snap({
				online: false,
				onBattery: true,
				lowBattery: true,
				status: ['OB', 'LB'],
				charge: 17,
				runtime: 170
			})
		);
		await vi.waitFor(() => expect(sendWebPushMock).toHaveBeenCalledTimes(2));
		expect(sendWebPushMock.mock.calls[1][1]).toMatchObject({
			tag: 'ups-lowbatt',
			urgent: true
		});

		// Power restored
		push.evaluateUpsAlerts(snap({ online: true, onBattery: false, lowBattery: false, charge: 20 }));
		push.evaluateUpsAlerts(snap({ online: true, onBattery: false, lowBattery: false, charge: 22 }));
		await vi.waitFor(() => expect(sendWebPushMock).toHaveBeenCalledTimes(3));
		expect(sendWebPushMock.mock.calls[2][1]).toMatchObject({
			tag: 'ups-power',
			urgent: false
		});
		expect(sendWebPushMock.mock.calls[2][1].body).toMatch(/20%/);
		expect(sendWebPushMock.mock.calls[2][3]).toMatchObject({ urgency: 'normal' });
	});

	it('debounces upsUnreachable for 2 consecutive polls, preserves onBattery state, and alerts on restore', async () => {
		const push = await freshPush();
		await push.ensureVapidKeys();
		push.resetAlertState();

		// Go on battery first
		push.evaluateUpsAlerts(snap({ online: false, onBattery: true, status: ['OB'], charge: 90 }));
		await vi.waitFor(() => expect(sendWebPushMock).toHaveBeenCalledTimes(1));

		// 1st unreachable poll -> no alert yet
		push.evaluateUpsAlerts(
			snap({ reachable: false, online: false, onBattery: false, error: 'timeout' })
		);
		await Promise.resolve();
		expect(sendWebPushMock).toHaveBeenCalledTimes(1);

		// 2nd unreachable poll -> fires upsUnreachable
		push.evaluateUpsAlerts(
			snap({ reachable: false, online: false, onBattery: false, error: 'timeout' })
		);
		await vi.waitFor(() => expect(sendWebPushMock).toHaveBeenCalledTimes(2));
		expect(sendWebPushMock.mock.calls[1][1].tag).toBe('ups-unreachable');

		// 3rd unreachable poll -> deduped
		push.evaluateUpsAlerts(
			snap({ reachable: false, online: false, onBattery: false, error: 'timeout' })
		);
		await Promise.resolve();
		expect(sendWebPushMock).toHaveBeenCalledTimes(2);

		// Reachable again and back online -> fires connection restored AND powerRestored (since wasOnBattery was preserved!)
		push.evaluateUpsAlerts(snap({ reachable: true, online: true, onBattery: false, charge: 88 }));
		await vi.waitFor(() => expect(sendWebPushMock).toHaveBeenCalledTimes(4));
		const tags = sendWebPushMock.mock.calls.slice(2).map((c) => c[1].tag);
		expect(tags).toEqual(['ups-unreachable', 'ups-power']);
	});

	it('does not send connection restored if upsUnreachable alert was suppressed while disabled', async () => {
		const push = await freshPush();
		await push.ensureVapidKeys();
		push.resetAlertState();

		settings = defaultSettings({ enabled: true, events: { upsUnreachable: false } as never });
		push.evaluateUpsAlerts(snap({ reachable: false, online: false, onBattery: false }));
		push.evaluateUpsAlerts(snap({ reachable: false, online: false, onBattery: false }));
		await Promise.resolve();
		expect(sendWebPushMock).not.toHaveBeenCalled();

		// Re-enable toggle before NUT recovers -> should NOT emit a false "connection restored" alert.
		settings = defaultSettings({ enabled: true, events: { upsUnreachable: true } as never });
		push.evaluateUpsAlerts(snap({ reachable: true, online: true, onBattery: false }));
		await Promise.resolve();
		expect(sendWebPushMock).not.toHaveBeenCalled();
	});

	it('fires replaceBattery on RB flag edge and handles policy shutdown triggered/aborted', async () => {
		const push = await freshPush();
		await push.ensureVapidKeys();
		push.resetAlertState();

		push.evaluateUpsAlerts(snap({ status: ['OL', 'RB'] }));
		push.evaluateUpsAlerts(snap({ status: ['OL', 'RB'] }));
		await vi.waitFor(() => expect(sendWebPushMock).toHaveBeenCalledTimes(1));
		expect(sendWebPushMock.mock.calls[0][1].tag).toBe('ups-battery');

		push.handlePolicyAlert({
			type: 'shutdown-triggered',
			reason: 'UPS reports LOW BATTERY',
			clientCount: 3
		});
		await vi.waitFor(() => expect(sendWebPushMock).toHaveBeenCalledTimes(2));
		expect(sendWebPushMock.mock.calls[1][1]).toMatchObject({
			tag: 'ups-shutdown',
			urgent: true
		});
		expect(sendWebPushMock.mock.calls[1][1].body).toMatch(/3 clients/);

		push.handlePolicyAlert({ type: 'shutdown-aborted' });
		await vi.waitFor(() => expect(sendWebPushMock).toHaveBeenCalledTimes(3));
		expect(sendWebPushMock.mock.calls[2][1]).toMatchObject({
			tag: 'ups-shutdown',
			urgent: false
		});
	});

	it('respects master push.enabled and individual event toggles, and never throws on dispatch failure', async () => {
		const push = await freshPush();
		await push.ensureVapidKeys();
		push.resetAlertState();

		settings = defaultSettings({ enabled: false });
		push.evaluateUpsAlerts(snap({ online: false, onBattery: true, status: ['OB'] }));
		push.handlePolicyAlert({ type: 'shutdown-triggered', reason: 'test', clientCount: 1 });
		await Promise.resolve();
		expect(sendWebPushMock).not.toHaveBeenCalled();

		push.resetAlertState();
		settings = defaultSettings({ enabled: true, events: { onBattery: false } as never });
		push.evaluateUpsAlerts(snap({ online: false, onBattery: true, status: ['OB'] }));
		await Promise.resolve();
		expect(sendWebPushMock).not.toHaveBeenCalled();

		// Non-throwing dispatch even if sendWebPush rejects unexpectedly
		sendWebPushMock.mockRejectedValueOnce(new Error('unexpected boom'));
		settings = defaultSettings({ enabled: true });
		expect(() =>
			push.handlePolicyAlert({ type: 'shutdown-triggered', reason: 'boom', clientCount: 1 })
		).not.toThrow();
	});
});

describe('inferDeviceLabel', () => {
	it('produces concise human-readable labels for common user agents', async () => {
		const { inferDeviceLabel } = await freshPush();
		expect(
			inferDeviceLabel(
				'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'
			)
		).toBe('iPhone');
		expect(
			inferDeviceLabel(
				'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'
			)
		).toBe('iPad');
		expect(
			inferDeviceLabel(
				'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15'
			)
		).toBe('Safari on macOS');
		expect(
			inferDeviceLabel(
				'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
			)
		).toBe('Chrome on Linux');
		expect(
			inferDeviceLabel(
				'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36'
			)
		).toBe('Chrome on Android');
		expect(
			inferDeviceLabel(
				'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:127.0) Gecko/20100101 Firefox/127.0'
			)
		).toBe('Firefox on Windows');
		expect(inferDeviceLabel('')).toBe('Browser');
	});
});
