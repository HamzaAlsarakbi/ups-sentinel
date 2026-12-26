import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { NotificationConfig, Settings, UpsSnapshot } from '$lib/types';

const DISCORD_URL =
	'https://discord.com/api/webhooks/111222333444/SuperSecretDiscordWebhookToken_XYZ123';
const TG_TOKEN = '987654321:SuperSecretTelegramBotToken_ABCDEF12345';

const stateMocks = vi.hoisted(() => ({
	notifConfig: {
		discord: { enabled: true },
		telegram: { enabled: true, chatId: '-1001234567890' },
		events: {
			powerLoss: true,
			lowBattery: true,
			faults: true,
			shutdowns: true,
			powerRestored: true
		}
	} as NotificationConfig,
	settings: {
		autoShutdownEnabled: true,
		onBatteryGraceSec: 120,
		triggerOnLowBattery: true,
		chargeThresholdPct: 20,
		runtimeThresholdSec: 300,
		shutdownSelf: false
	} as Settings,
	discordSecret: { value: null as string | null, source: 'none' as 'none' | 'stored' | 'env' },
	telegramSecret: { value: null as string | null, source: 'none' as 'none' | 'stored' | 'env' },
	unreadable: false,
	envChatId: ''
}));

const busMock = vi.hoisted(() => ({
	log: vi.fn(),
	emit: vi.fn()
}));

vi.mock('./config', () => ({
	config: {
		nut: { ups: 'cyberpower' },
		notifications: {
			get telegramChatId() {
				return stateMocks.envChatId;
			},
			discordWebhookUrl: '',
			telegramBotToken: ''
		}
	}
}));

vi.mock('./store', () => {
	class ValidationError extends Error {
		constructor(msg: string) {
			super(msg);
			this.name = 'ValidationError';
		}
	}
	return {
		ValidationError,
		getNotificationConfig: () => ({
			discord: { ...stateMocks.notifConfig.discord },
			telegram: { ...stateMocks.notifConfig.telegram },
			events: { ...stateMocks.notifConfig.events }
		}),
		getSettings: () => ({ ...stateMocks.settings })
	};
});

vi.mock('./secrets', () => ({
	getResolvedDiscordWebhook: () => ({ ...stateMocks.discordSecret }),
	getResolvedTelegramBotToken: () => ({ ...stateMocks.telegramSecret }),
	isCredentialsUnreadable: () => stateMocks.unreadable
}));

vi.mock('./events', () => ({ bus: busMock }));

import {
	getPublicNotificationState,
	observeSnapshot,
	observeNutEvent,
	notifyShutdownStarted,
	notifyShutdownAborted,
	notifyShutdownFinished,
	sendTestAlert,
	resetNotificationState
} from './notifications';

function mkSnap(over: Partial<UpsSnapshot> = {}): UpsSnapshot {
	return {
		reachable: true,
		status: ['OL'],
		online: true,
		onBattery: false,
		lowBattery: false,
		charge: 100,
		runtime: 2400,
		load: 25,
		realpowerNominal: 1000,
		inputVoltage: 120.4,
		outputVoltage: 120.1,
		batteryVoltage: 27.2,
		beeper: 'enabled',
		testResult: 'Done and passed',
		model: 'CP1500PFCLCDa',
		mfr: 'CyberPower',
		serial: 'S1',
		vars: {},
		updatedAt: Date.now(),
		...over
	};
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
	vi.clearAllMocks();
	stateMocks.notifConfig = {
		discord: { enabled: true },
		telegram: { enabled: true, chatId: '-1001234567890' },
		events: {
			powerLoss: true,
			lowBattery: true,
			faults: true,
			shutdowns: true,
			powerRestored: true
		}
	};
	stateMocks.settings = {
		autoShutdownEnabled: true,
		onBatteryGraceSec: 120,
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
	stateMocks.discordSecret = { value: DISCORD_URL, source: 'stored' };
	stateMocks.telegramSecret = { value: TG_TOKEN, source: 'stored' };
	stateMocks.unreadable = false;
	stateMocks.envChatId = '';
	resetNotificationState();

	fetchMock = vi.fn(async (url: string) => {
		if (String(url).includes('discord.com')) {
			return new Response(null, { status: 204 });
		}
		return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
			status: 200,
			headers: { 'content-type': 'application/json' }
		});
	});
	vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe('public notification state redaction', () => {
	it('returns redacted metadata and env fallback for Telegram chatId', () => {
		stateMocks.notifConfig.telegram.chatId = '';
		stateMocks.envChatId = '@homelab_alerts';
		stateMocks.unreadable = true;

		const pub = getPublicNotificationState();
		const serialized = JSON.stringify(pub);
		expect(serialized).not.toContain(DISCORD_URL);
		expect(serialized).not.toContain(TG_TOKEN);
		expect(pub.discord.hasWebhookUrl).toBe(true);
		expect(pub.discord.source).toBe('stored');
		expect(pub.telegram.hasBotToken).toBe(true);
		expect(pub.telegram.chatId).toBe('@homelab_alerts');
		expect(pub.telegram.chatIdSource).toBe('env');
		expect(pub.credentialsUnreadable).toBe(true);
	});
});

describe('Discord & Telegram delivery formatting, retries, and scrubbing', () => {
	it('sends Discord embed with allowed_mentions: { parse: [] } and Telegram HTML with escaped special chars', async () => {
		observeSnapshot(
			mkSnap({
				online: false,
				onBattery: true,
				status: ['OB'],
				model: 'UPS <Main> & "Rack"',
				charge: 85,
				runtime: 1200
			})
		);

		await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

		const discordCall = fetchMock.mock.calls.find(([u]) => String(u).includes('discord.com'))!;
		const discordBody = JSON.parse(discordCall[1].body as string);
		expect(discordBody.username).toBe('UPS Sentinel');
		expect(discordBody.allowed_mentions).toEqual({ parse: [] });
		expect(discordBody.embeds[0].color).toBe(0xf59e0b);
		expect(discordBody.embeds[0].fields.length).toBeGreaterThan(0);

		const tgCall = fetchMock.mock.calls.find(([u]) => String(u).includes('api.telegram.org'))!;
		expect(String(tgCall[0])).toBe(
			`https://api.telegram.org/bot${encodeURIComponent(TG_TOKEN)}/sendMessage`
		);
		const tgBody = JSON.parse(tgCall[1].body as string);
		expect(tgBody.chat_id).toBe('-1001234567890');
		expect(tgBody.parse_mode).toBe('HTML');
		expect(tgBody.disable_web_page_preview).toBe(true);
		expect(tgBody.text).toContain('UPS &lt;Main&gt; &amp; "Rack"');
		expect(tgBody.text).not.toContain('<Main>');
		await vi.waitFor(() => expect(busMock.emit).toHaveBeenCalledWith('notifications-changed'));
	});

	it('retries once on 429/5xx respecting Retry-After capped at 5000ms and scrubs secrets from errors and logs', async () => {
		vi.useFakeTimers();
		stateMocks.notifConfig.telegram.enabled = false;
		fetchMock
			.mockResolvedValueOnce(
				new Response('rate limited', { status: 429, headers: { 'retry-after': '10' } })
			)
			.mockResolvedValueOnce(new Response(null, { status: 204 }));

		observeSnapshot(mkSnap({ online: false, onBattery: true, status: ['OB'] }));
		await vi.advanceTimersByTimeAsync(10);
		expect(fetchMock).toHaveBeenCalledTimes(1);

		// Should cap Retry-After (10s -> 5000ms)
		await vi.advanceTimersByTimeAsync(5000);
		expect(fetchMock).toHaveBeenCalledTimes(2);
		expect(getPublicNotificationState().discord.status.lastOk).toBe(true);

		// Now test permanent network error with secret embedded in message — must be scrubbed
		vi.useRealTimers();
		fetchMock.mockRejectedValue(
			Object.assign(new Error(`failed posting to ${DISCORD_URL}`), {
				cause: { code: 'ECONNREFUSED' }
			})
		);

		const res = await sendTestAlert('discord');
		expect(res.ok).toBe(false);
		expect(res.results.discord?.error).toBe('ECONNREFUSED');
		expect(res.results.discord?.error).not.toContain(DISCORD_URL);
		for (const call of busMock.log.mock.calls) {
			expect(JSON.stringify(call)).not.toContain(DISCORD_URL);
			expect(JSON.stringify(call)).not.toContain(TG_TOKEN);
		}
	});

	it('treats Telegram HTTP 200 with ok: false as failure and scrubs bot token', async () => {
		fetchMock.mockResolvedValueOnce(
			new Response(
				JSON.stringify({
					ok: false,
					description: `Bad Request: chat not found for ${TG_TOKEN}`
				}),
				{ status: 200, headers: { 'content-type': 'application/json' } }
			)
		);

		const res = await sendTestAlert('telegram');
		expect(res.ok).toBe(false);
		expect(res.results.telegram?.error).toContain('Bad Request: chat not found');
		expect(res.results.telegram?.error).not.toContain(TG_TOKEN);
	});
});

describe('UPS state-machine transitions', () => {
	it('suppresses spurious restore on healthy boot, alerts on battery + low battery + restore with duration', async () => {
		stateMocks.notifConfig.telegram.enabled = false;

		// Healthy boot: no alert
		observeSnapshot(mkSnap({ online: true, onBattery: false }));
		await Promise.resolve();
		expect(fetchMock).not.toHaveBeenCalled();

		// Transition to battery -> power_loss (amber)
		observeSnapshot(
			mkSnap({ online: false, onBattery: true, status: ['OB'], charge: 80, runtime: 900 })
		);
		await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
		expect(JSON.parse(fetchMock.mock.calls[0][1].body).embeds[0].color).toBe(0xf59e0b);

		// Second OB poll -> no duplicate power_loss
		observeSnapshot(
			mkSnap({ online: false, onBattery: true, status: ['OB'], charge: 75, runtime: 800 })
		);
		await Promise.resolve();
		expect(fetchMock).toHaveBeenCalledTimes(1);

		// Indeterminate status preserves onBatteryAlerted (no false restore)
		observeSnapshot(mkSnap({ reachable: true, online: false, onBattery: false, status: [] }));
		await Promise.resolve();
		expect(fetchMock).toHaveBeenCalledTimes(1);

		// Charge breaches threshold (20%) -> low_battery (red)
		observeSnapshot(
			mkSnap({ online: false, onBattery: true, status: ['OB'], charge: 18, runtime: 600 })
		);
		await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
		expect(JSON.parse(fetchMock.mock.calls[1][1].body).embeds[0].color).toBe(0xef4444);

		// Return to online -> power_restored (green)
		observeSnapshot(mkSnap({ online: true, onBattery: false, status: ['OL'] }));
		await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
		expect(JSON.parse(fetchMock.mock.calls[2][1].body).embeds[0].color).toBe(0x22c55e);
	});

	it('requires 2 consecutive unreachable polls before firing NUT unreachable, then alerts on recovery', async () => {
		stateMocks.notifConfig.telegram.enabled = false;
		observeSnapshot(mkSnap({ online: true }));

		observeSnapshot(mkSnap({ reachable: false, online: false, error: 'timeout' }));
		await Promise.resolve();
		expect(fetchMock).not.toHaveBeenCalled();

		observeSnapshot(mkSnap({ reachable: false, online: false, error: 'timeout' }));
		await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
		expect(JSON.parse(fetchMock.mock.calls[0][1].body).embeds[0].title).toMatch(/unreachable/i);

		// 3rd unreachable -> deduplicated
		observeSnapshot(mkSnap({ reachable: false, online: false, error: 'timeout' }));
		await Promise.resolve();
		expect(fetchMock).toHaveBeenCalledTimes(1);

		// Reachable again -> comms restored
		observeSnapshot(mkSnap({ reachable: true, online: true }));
		await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
		expect(JSON.parse(fetchMock.mock.calls[1][1].body).embeds[0].title).toMatch(/restored/i);
	});

	it('fires faults only for fault tokens + ups.alarm with 60s cooldown, ignores normal tokens, and fires FSD once', async () => {
		vi.useFakeTimers();
		stateMocks.notifConfig.telegram.enabled = false;

		// Normal tokens only -> zero alerts
		observeSnapshot(mkSnap({ status: ['OL', 'CHRG', 'TRIM', 'BOOST', 'CAL'] }));
		await vi.advanceTimersByTimeAsync(10);
		expect(fetchMock).not.toHaveBeenCalled();

		// RB + alarm -> 2 fault alerts
		observeSnapshot(mkSnap({ status: ['OL', 'RB'], vars: { 'ups.alarm': 'Overheat' } }));
		await vi.advanceTimersByTimeAsync(10);
		expect(fetchMock).toHaveBeenCalledTimes(2);

		// Clear RB and re-raise within 60s cooldown -> suppressed
		observeSnapshot(mkSnap({ status: ['OL'], vars: {} }));
		await vi.advanceTimersByTimeAsync(10_000);
		observeSnapshot(mkSnap({ status: ['OL', 'RB'], vars: {} }));
		await vi.advanceTimersByTimeAsync(10);
		expect(fetchMock).toHaveBeenCalledTimes(2);

		// Clear RB, pass 60s cooldown, re-raise -> fires again
		observeSnapshot(mkSnap({ status: ['OL'], vars: {} }));
		await vi.advanceTimersByTimeAsync(61_000);
		observeSnapshot(mkSnap({ status: ['OL', 'RB'], vars: {} }));
		await vi.advanceTimersByTimeAsync(10);
		expect(fetchMock).toHaveBeenCalledTimes(3);

		// FSD fires shutdown once
		observeSnapshot(mkSnap({ status: ['OB', 'FSD'], online: false, onBattery: true }));
		await vi.advanceTimersByTimeAsync(10);
		// power_loss + shutdown = +2
		expect(fetchMock).toHaveBeenCalledTimes(5);
		observeSnapshot(mkSnap({ status: ['OB', 'FSD'], online: false, onBattery: true }));
		await vi.advanceTimersByTimeAsync(10);
		expect(fetchMock).toHaveBeenCalledTimes(5);
	});

	it('deduplicates observeNutEvent against snapshot state and ignores ONBATT/LOWBATT/ONLINE', async () => {
		stateMocks.notifConfig.telegram.enabled = false;
		observeSnapshot(mkSnap({ status: ['OL'] }));

		observeNutEvent('ONBATT', 'on batt');
		observeNutEvent('LOWBATT', 'low batt');
		observeNutEvent('ONLINE', 'online');
		await Promise.resolve();
		expect(fetchMock).not.toHaveBeenCalled();

		observeNutEvent('COMMBAD', 'lost');
		await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
		observeNutEvent('NOCOMM', 'still lost');
		await Promise.resolve();
		expect(fetchMock).toHaveBeenCalledTimes(1);

		observeNutEvent('COMMOK', 'back');
		await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

		observeNutEvent('REPLBATT', 'replace');
		await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
		// Already active -> no double alert
		observeNutEvent('REPLBATT', 'replace');
		await Promise.resolve();
		expect(fetchMock).toHaveBeenCalledTimes(3);

		observeNutEvent('SHUTDOWN', 'fsd');
		await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
		observeNutEvent('FSD', 'fsd');
		await Promise.resolve();
		expect(fetchMock).toHaveBeenCalledTimes(4);
	});

	it('respects event toggles, disabled channels, policy hooks, and sendTestAlert modes', async () => {
		stateMocks.notifConfig.events.powerLoss = false;
		observeSnapshot(mkSnap({ online: false, onBattery: true, status: ['OB'] }));
		await Promise.resolve();
		expect(fetchMock).not.toHaveBeenCalled();

		// Policy hooks respect events.shutdowns
		stateMocks.notifConfig.telegram.enabled = false;
		await notifyShutdownStarted('grace elapsed', ['golem', 'nas']);
		await notifyShutdownAborted(['golem'], []);
		await notifyShutdownFinished('grace elapsed', {
			succeeded: ['golem'],
			failed: [{ name: 'nas', error: 'timeout' }],
			shutdownSelf: true
		});
		expect(fetchMock).toHaveBeenCalledTimes(3);

		// sendTestAlert('telegram') works even while telegram is disabled!
		fetchMock.mockClear();
		const single = await sendTestAlert('telegram');
		expect(single.ok).toBe(true);
		expect(single.results.telegram?.ok).toBe(true);
		expect(single.results.discord).toBeUndefined();

		// sendTestAlert('all') only tests enabled configured channels
		fetchMock.mockClear();
		const allRes = await sendTestAlert('all');
		expect(allRes.ok).toBe(true);
		expect(allRes.results.discord?.ok).toBe(true);
		expect(allRes.results.telegram).toBeUndefined();

		// Missing credentials -> throws ValidationError
		stateMocks.discordSecret = { value: null, source: 'none' };
		await expect(sendTestAlert('discord')).rejects.toThrow(/configured/i);
		await expect(sendTestAlert('all')).rejects.toThrow(/no enabled/i);
	});
});
