import { config } from './config';
import { bus } from './events';
import { getNotificationConfig, getSettings, ValidationError } from './store';
import {
	getResolvedDiscordWebhook,
	getResolvedTelegramBotToken,
	isCredentialsUnreadable
} from './secrets';
import type {
	AlertEventType,
	ChannelDeliveryStatus,
	ChannelTestResult,
	CredentialSource,
	NotificationChannel,
	NotificationEventsConfig,
	PublicNotificationState,
	UpsSnapshot
} from '$lib/types';

const REQUEST_TIMEOUT_MS = 8000;
const DEFAULT_RETRY_MS = 1500;
const MAX_RETRY_AFTER_MS = 5000;
const FAULT_COOLDOWN_MS = 60_000;

const FAULT_TOKENS = new Set(['RB', 'OVER', 'BYPASS', 'OFF']);
const FAULT_LABELS: Record<string, string> = {
	RB: 'Replace battery (RB)',
	OVER: 'UPS overload (OVER)',
	BYPASS: 'UPS on bypass (BYPASS)',
	OFF: 'UPS output off (OFF)'
};

const EVENT_TOGGLE_KEY: Record<AlertEventType, keyof NotificationEventsConfig> = {
	power_loss: 'powerLoss',
	low_battery: 'lowBattery',
	ups_fault: 'faults',
	shutdown: 'shutdowns',
	power_restored: 'powerRestored'
};

interface AlertPayload {
	event: AlertEventType | 'test';
	title: string;
	description: string;
	color: number;
	snapshot?: UpsSnapshot | null;
	extraFields?: Array<{ name: string; value: string; inline?: boolean }>;
}

const COLOR_CRITICAL = 0xef4444;
const COLOR_WARN = 0xf59e0b;
const COLOR_OK = 0x22c55e;
const COLOR_INFO = 0x3b82f6;

function emptyStatus(): ChannelDeliveryStatus {
	return { lastSentAt: null, lastOk: null, lastError: null, lastErrorAt: null };
}

let deliveryStatus: Record<NotificationChannel, ChannelDeliveryStatus> = {
	discord: emptyStatus(),
	telegram: emptyStatus()
};

// In-memory UPS event transition state
let initialized = false;
let onBatteryAlerted = false;
let onBatteryStartedAt: number | null = null;
let lowBatteryAlerted = false;
let commLostStreak = 0;
let commLostAlerted = false;
let fsdAlerted = false;
let activeFaults = new Set<string>();
let faultCooldownUntil = new Map<string, number>();
let lastSnapshot: UpsSnapshot | null = null;

export function resetNotificationState(): void {
	initialized = false;
	onBatteryAlerted = false;
	onBatteryStartedAt = null;
	lowBatteryAlerted = false;
	commLostStreak = 0;
	commLostAlerted = false;
	fsdAlerted = false;
	activeFaults = new Set<string>();
	faultCooldownUntil = new Map<string, number>();
	lastSnapshot = null;
	deliveryStatus = {
		discord: emptyStatus(),
		telegram: emptyStatus()
	};
}

function resolveTelegramChatId(): { value: string; source: CredentialSource } {
	const cfg = getNotificationConfig();
	if (cfg.telegram.chatId) {
		return { value: cfg.telegram.chatId, source: 'stored' };
	}
	const envChat = config.notifications?.telegramChatId?.trim() || '';
	if (envChat) {
		return { value: envChat, source: 'env' };
	}
	return { value: '', source: 'none' };
}

export function getPublicNotificationState(): PublicNotificationState {
	const cfg = getNotificationConfig();
	const discordSecret = getResolvedDiscordWebhook();
	const telegramSecret = getResolvedTelegramBotToken();
	const chat = resolveTelegramChatId();
	return {
		discord: {
			enabled: cfg.discord.enabled,
			hasWebhookUrl: discordSecret.value !== null,
			source: discordSecret.source,
			status: { ...deliveryStatus.discord }
		},
		telegram: {
			enabled: cfg.telegram.enabled,
			hasBotToken: telegramSecret.value !== null,
			tokenSource: telegramSecret.source,
			chatId: chat.value,
			chatIdSource: chat.source,
			status: { ...deliveryStatus.telegram }
		},
		events: { ...cfg.events },
		credentialsUnreadable: isCredentialsUnreadable()
	};
}

function escapeHtml(text: string): string {
	return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function scrubSecrets(text: string, secrets: Array<string | null | undefined>): string {
	let out = text;
	for (const s of secrets) {
		if (s) out = out.split(s).join('[redacted]');
	}
	out = out.replace(/https?:\/\/\S+/gi, '[redacted-url]');
	out = out.replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot[redacted]');
	return out.slice(0, 200);
}

function formatDuration(ms: number): string {
	const totalSec = Math.max(0, Math.round(ms / 1000));
	const m = Math.floor(totalSec / 60);
	const s = totalSec % 60;
	if (m === 0) return `${s}s`;
	return s === 0 ? `${m}m` : `${m}m ${s}s`;
}

function buildSnapshotFields(
	snap: UpsSnapshot | null | undefined
): Array<{ name: string; value: string; inline: boolean }> {
	if (!snap) return [];
	const fields: Array<{ name: string; value: string; inline: boolean }> = [];
	const upsLabel = [snap.mfr, snap.model].filter(Boolean).join(' ') || config.nut?.ups || 'UPS';
	fields.push({ name: 'UPS', value: upsLabel, inline: true });
	fields.push({
		name: 'Status',
		value: snap.reachable ? snap.status.join(' ') || 'UNKNOWN' : 'UNREACHABLE',
		inline: true
	});
	if (snap.charge !== null || snap.runtime !== null) {
		const parts: string[] = [];
		if (snap.charge !== null) parts.push(`${snap.charge}%`);
		if (snap.runtime !== null) parts.push(`${formatDuration(snap.runtime * 1000)} left`);
		fields.push({ name: 'Battery', value: parts.join(' · '), inline: true });
	}
	if (snap.load !== null) {
		const watts =
			snap.realpowerNominal && snap.realpowerNominal > 0
				? ` (${Math.round((snap.load / 100) * snap.realpowerNominal)} W)`
				: '';
		fields.push({ name: 'Load', value: `${snap.load}%${watts}`, inline: true });
	}
	const voltParts: string[] = [];
	if (snap.inputVoltage !== null) voltParts.push(`In ${snap.inputVoltage}V`);
	if (snap.outputVoltage !== null) voltParts.push(`Out ${snap.outputVoltage}V`);
	if (snap.batteryVoltage !== null) voltParts.push(`Batt ${snap.batteryVoltage}V`);
	if (voltParts.length > 0) {
		fields.push({ name: 'Voltage', value: voltParts.join(' · '), inline: false });
	}
	return fields;
}

function parseRetryDelayMs(res: Response): number {
	const header = res.headers.get('retry-after');
	if (header) {
		const secs = Number(header.trim());
		if (Number.isFinite(secs) && secs > 0) {
			return Math.min(Math.round(secs * 1000), MAX_RETRY_AFTER_MS);
		}
	}
	return DEFAULT_RETRY_MS;
}

function extractNetworkError(err: unknown, secrets: Array<string | null | undefined>): string {
	if (err instanceof Error && err.name === 'AbortError') {
		return 'Request timed out';
	}
	const cause = (err as { cause?: { code?: unknown } })?.cause;
	if (cause && typeof cause.code === 'string' && cause.code) {
		return scrubSecrets(cause.code, secrets);
	}
	return 'Network error';
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function recordDelivery(channel: NotificationChannel, result: ChannelTestResult): void {
	const now = Date.now();
	if (result.ok) {
		deliveryStatus[channel] = {
			lastSentAt: now,
			lastOk: true,
			lastError: null,
			lastErrorAt: null
		};
	} else {
		deliveryStatus[channel] = {
			...deliveryStatus[channel],
			lastOk: false,
			lastError: result.error || 'Delivery failed',
			lastErrorAt: now
		};
	}
	bus.emit?.('notifications-changed');
}

async function postDiscordOnce(
	webhookUrl: string,
	payload: AlertPayload
): Promise<{
	result: ChannelTestResult;
	retryable: boolean;
	retryAfterMs: number;
}> {
	const fields = [...buildSnapshotFields(payload.snapshot), ...(payload.extraFields ?? [])];
	const body = {
		username: 'UPS Sentinel',
		allowed_mentions: { parse: [] },
		embeds: [
			{
				title: payload.title,
				description: payload.description,
				color: payload.color,
				fields,
				timestamp: new Date().toISOString()
			}
		]
	};

	const ac = new AbortController();
	const timer = setTimeout(() => ac.abort(), REQUEST_TIMEOUT_MS);
	const started = Date.now();
	try {
		const res = await fetch(webhookUrl, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(body),
			signal: ac.signal
		});
		const latencyMs = Date.now() - started;
		if (res.ok) {
			return {
				result: { ok: true, status: res.status, latencyMs, error: null },
				retryable: false,
				retryAfterMs: 0
			};
		}
		const retryable = res.status === 429 || res.status >= 500;
		return {
			result: { ok: false, status: res.status, latencyMs, error: `HTTP ${res.status}` },
			retryable,
			retryAfterMs: retryable ? parseRetryDelayMs(res) : 0
		};
	} catch (err) {
		return {
			result: {
				ok: false,
				status: null,
				latencyMs: Date.now() - started,
				error: extractNetworkError(err, [webhookUrl])
			},
			retryable: true,
			retryAfterMs: DEFAULT_RETRY_MS
		};
	} finally {
		clearTimeout(timer);
	}
}

async function postTelegramOnce(
	botToken: string,
	chatId: string,
	payload: AlertPayload
): Promise<{
	result: ChannelTestResult;
	retryable: boolean;
	retryAfterMs: number;
}> {
	const fields = [...buildSnapshotFields(payload.snapshot), ...(payload.extraFields ?? [])];
	const lines = [`<b>${escapeHtml(payload.title)}</b>`, escapeHtml(payload.description)];
	for (const f of fields) {
		lines.push(`<b>${escapeHtml(f.name)}:</b> ${escapeHtml(f.value)}`);
	}
	const url = `https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`;
	const ac = new AbortController();
	const timer = setTimeout(() => ac.abort(), REQUEST_TIMEOUT_MS);
	const started = Date.now();
	try {
		const res = await fetch(url, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				chat_id: chatId,
				text: lines.join('\n'),
				parse_mode: 'HTML',
				disable_web_page_preview: true
			}),
			signal: ac.signal
		});
		const latencyMs = Date.now() - started;
		let parsed: { ok?: unknown; description?: unknown } | null = null;
		try {
			parsed = (await res.json()) as { ok?: unknown; description?: unknown };
		} catch {
			parsed = null;
		}
		if (res.ok && parsed?.ok === true) {
			return {
				result: { ok: true, status: res.status, latencyMs, error: null },
				retryable: false,
				retryAfterMs: 0
			};
		}
		const desc =
			typeof parsed?.description === 'string' && parsed.description.trim()
				? scrubSecrets(parsed.description.trim(), [botToken])
				: `HTTP ${res.status}`;
		const retryable = res.status === 429 || res.status >= 500;
		return {
			result: { ok: false, status: res.status, latencyMs, error: desc },
			retryable,
			retryAfterMs: retryable ? parseRetryDelayMs(res) : 0
		};
	} catch (err) {
		return {
			result: {
				ok: false,
				status: null,
				latencyMs: Date.now() - started,
				error: extractNetworkError(err, [botToken])
			},
			retryable: true,
			retryAfterMs: DEFAULT_RETRY_MS
		};
	} finally {
		clearTimeout(timer);
	}
}

async function deliverDiscord(
	webhookUrl: string,
	payload: AlertPayload,
	allowRetry: boolean
): Promise<ChannelTestResult> {
	let attempt = await postDiscordOnce(webhookUrl, payload);
	if (!attempt.result.ok && allowRetry && attempt.retryable) {
		await sleep(attempt.retryAfterMs);
		attempt = await postDiscordOnce(webhookUrl, payload);
	}
	recordDelivery('discord', attempt.result);
	if (!attempt.result.ok) {
		bus.log('error', `Discord alert failed (${payload.event}): ${attempt.result.error}`);
	}
	return attempt.result;
}

async function deliverTelegram(
	botToken: string,
	chatId: string,
	payload: AlertPayload,
	allowRetry: boolean
): Promise<ChannelTestResult> {
	let attempt = await postTelegramOnce(botToken, chatId, payload);
	if (!attempt.result.ok && allowRetry && attempt.retryable) {
		await sleep(attempt.retryAfterMs);
		attempt = await postTelegramOnce(botToken, chatId, payload);
	}
	recordDelivery('telegram', attempt.result);
	if (!attempt.result.ok) {
		bus.log('error', `Telegram alert failed (${payload.event}): ${attempt.result.error}`);
	}
	return attempt.result;
}

async function dispatchAlert(payload: AlertPayload): Promise<void> {
	if (payload.event !== 'test') {
		const cfg = getNotificationConfig();
		if (!cfg.events[EVENT_TOGGLE_KEY[payload.event]]) return;

		const jobs: Promise<unknown>[] = [];
		const discord = getResolvedDiscordWebhook();
		if (cfg.discord.enabled && discord.value) {
			jobs.push(deliverDiscord(discord.value, payload, true));
		}
		const tgToken = getResolvedTelegramBotToken();
		const tgChat = resolveTelegramChatId();
		if (cfg.telegram.enabled && tgToken.value && tgChat.value) {
			jobs.push(deliverTelegram(tgToken.value, tgChat.value, payload, true));
		}
		if (jobs.length > 0) {
			await Promise.allSettled(jobs);
		}
	}
}

function fireAsync(payload: AlertPayload): void {
	void dispatchAlert(payload).catch(() => {});
}

export async function sendTestAlert(
	channel: NotificationChannel | 'all' = 'all'
): Promise<{ ok: boolean; results: Partial<Record<NotificationChannel, ChannelTestResult>> }> {
	const cfg = getNotificationConfig();
	const discord = getResolvedDiscordWebhook();
	const tgToken = getResolvedTelegramBotToken();
	const tgChat = resolveTelegramChatId();

	const payload: AlertPayload = {
		event: 'test',
		title: 'UPS Sentinel test alert',
		description: 'Notification delivery is working.',
		color: COLOR_INFO,
		snapshot: lastSnapshot
	};

	const targets: NotificationChannel[] = [];
	if (channel === 'discord') {
		if (!discord.value) throw new ValidationError('Discord webhook URL is not configured');
		targets.push('discord');
	} else if (channel === 'telegram') {
		if (!tgToken.value || !tgChat.value) {
			throw new ValidationError('Telegram bot token and chat ID must be configured');
		}
		targets.push('telegram');
	} else if (channel === 'all') {
		if (cfg.discord.enabled && discord.value) targets.push('discord');
		if (cfg.telegram.enabled && tgToken.value && tgChat.value) targets.push('telegram');
		if (targets.length === 0) {
			throw new ValidationError('No enabled alert channels are configured');
		}
	} else {
		throw new ValidationError('channel must be discord, telegram, or all');
	}

	const results: Partial<Record<NotificationChannel, ChannelTestResult>> = {};
	await Promise.all(
		targets.map(async (ch) => {
			if (ch === 'discord' && discord.value) {
				results.discord = await deliverDiscord(discord.value, payload, false);
			} else if (ch === 'telegram' && tgToken.value && tgChat.value) {
				results.telegram = await deliverTelegram(tgToken.value, tgChat.value, payload, false);
			}
		})
	);

	const ok = Object.values(results).every((r) => r?.ok === true);
	return { ok, results };
}

function fireFaultIfCooledDown(
	key: string,
	title: string,
	description: string,
	snapshot: UpsSnapshot | null
): void {
	const now = Date.now();
	if ((faultCooldownUntil.get(key) ?? 0) > now) return;
	faultCooldownUntil.set(key, now + FAULT_COOLDOWN_MS);
	fireAsync({
		event: 'ups_fault',
		title,
		description,
		color: COLOR_CRITICAL,
		snapshot
	});
}

export function observeSnapshot(snapshot: UpsSnapshot): void {
	const now = Date.now();

	if (!snapshot.reachable) {
		commLostStreak += 1;
		if (commLostStreak >= 2 && !commLostAlerted) {
			commLostAlerted = true;
			fireAsync({
				event: 'ups_fault',
				title: 'NUT unreachable',
				description: snapshot.error || 'Lost communication with NUT upsd',
				color: COLOR_CRITICAL,
				snapshot
			});
		}
		initialized = true;
		lastSnapshot = snapshot;
		return;
	}

	commLostStreak = 0;
	if (commLostAlerted) {
		commLostAlerted = false;
		fireAsync({
			event: 'power_restored',
			title: 'NUT communication restored',
			description: 'Telemetry connection to NUT upsd has recovered.',
			color: COLOR_OK,
			snapshot
		});
	}

	if (snapshot.onBattery) {
		if (!onBatteryAlerted) {
			onBatteryAlerted = true;
			onBatteryStartedAt = now;
			fireAsync({
				event: 'power_loss',
				title: 'UPS on battery power',
				description: 'Mains power lost; UPS is running on battery.',
				color: COLOR_WARN,
				snapshot
			});
		}
	}

	const settings = getSettings();
	let lowBattReason: string | null = null;
	if (snapshot.lowBattery) {
		lowBattReason = 'UPS reports low battery (LB)';
	} else if (snapshot.onBattery) {
		if (
			settings.chargeThresholdPct > 0 &&
			snapshot.charge !== null &&
			snapshot.charge <= settings.chargeThresholdPct
		) {
			lowBattReason = `Battery charge ${snapshot.charge}% reached threshold (${settings.chargeThresholdPct}%)`;
		} else if (
			settings.runtimeThresholdSec > 0 &&
			snapshot.runtime !== null &&
			snapshot.runtime <= settings.runtimeThresholdSec
		) {
			lowBattReason = `Battery runtime ${formatDuration(snapshot.runtime * 1000)} reached threshold (${formatDuration(settings.runtimeThresholdSec * 1000)})`;
		}
	}

	if (lowBattReason && !lowBatteryAlerted) {
		lowBatteryAlerted = true;
		fireAsync({
			event: 'low_battery',
			title: 'UPS low battery',
			description: lowBattReason,
			color: COLOR_CRITICAL,
			snapshot
		});
	}

	if (snapshot.online && !snapshot.onBattery) {
		if (onBatteryAlerted) {
			const elapsed = onBatteryStartedAt ? formatDuration(now - onBatteryStartedAt) : null;
			onBatteryAlerted = false;
			onBatteryStartedAt = null;
			lowBatteryAlerted = false;
			fsdAlerted = false;
			fireAsync({
				event: 'power_restored',
				title: 'Line power restored',
				description: elapsed
					? `Mains power returned after ${elapsed} on battery.`
					: 'Mains power returned.',
				color: COLOR_OK,
				snapshot
			});
		} else if (!initialized) {
			initialized = true;
		}
	}

	// Fault tokens + ups.alarm
	const currentFaults = new Set<string>();
	for (const token of snapshot.status) {
		if (FAULT_TOKENS.has(token)) currentFaults.add(token);
	}
	const alarm = snapshot.vars?.['ups.alarm']?.trim();
	if (alarm) currentFaults.add(`ALARM:${alarm}`);

	for (const existing of [...activeFaults]) {
		if (!currentFaults.has(existing)) activeFaults.delete(existing);
	}
	for (const key of currentFaults) {
		if (!activeFaults.has(key)) {
			activeFaults.add(key);
			const isAlarm = key.startsWith('ALARM:');
			const title = isAlarm ? 'UPS alarm active' : `UPS fault: ${FAULT_LABELS[key] ?? key}`;
			const desc = isAlarm ? key.slice('ALARM:'.length) : `UPS status reported ${key}.`;
			fireFaultIfCooledDown(key, title, desc, snapshot);
		}
	}

	if (snapshot.status.includes('FSD') && !fsdAlerted) {
		fsdAlerted = true;
		fireAsync({
			event: 'shutdown',
			title: 'UPS forced shutdown (FSD)',
			description: 'UPS reported forced shutdown flag (FSD).',
			color: COLOR_CRITICAL,
			snapshot
		});
	}

	initialized = true;
	lastSnapshot = snapshot;
}

export function observeNutEvent(type: string, message = ''): void {
	const upper = type.toUpperCase();
	if (upper === 'ONBATT' || upper === 'LOWBATT' || upper === 'ONLINE') return;

	if (upper === 'REPLBATT') {
		if (!activeFaults.has('RB')) {
			activeFaults.add('RB');
			fireFaultIfCooledDown(
				'RB',
				'UPS fault: Replace battery (REPLBATT)',
				message || 'NUT reported battery replacement needed.',
				lastSnapshot
			);
		}
		return;
	}

	if (upper === 'COMMBAD' || upper === 'NOCOMM') {
		if (!commLostAlerted) {
			commLostAlerted = true;
			fireAsync({
				event: 'ups_fault',
				title: 'NUT communication lost',
				description: message || `NUT reported ${upper}.`,
				color: COLOR_CRITICAL,
				snapshot: lastSnapshot
			});
		}
		return;
	}

	if (upper === 'COMMOK') {
		if (commLostAlerted) {
			commLostAlerted = false;
			commLostStreak = 0;
			fireAsync({
				event: 'power_restored',
				title: 'NUT communication restored',
				description: message || 'NUT reported COMMOK.',
				color: COLOR_OK,
				snapshot: lastSnapshot
			});
		}
		return;
	}

	if (upper === 'SHUTDOWN' || upper === 'FSD') {
		if (!fsdAlerted) {
			fsdAlerted = true;
			fireAsync({
				event: 'shutdown',
				title: 'UPS shutdown initiated',
				description: message || `NUT reported ${upper}.`,
				color: COLOR_CRITICAL,
				snapshot: lastSnapshot
			});
		}
	}
}

export function notifyShutdownStarted(reason: string, clientNames: string[]): Promise<void> {
	return dispatchAlert({
		event: 'shutdown',
		title: 'Auto-shutdown sequence started',
		description: `Triggered: ${reason}`,
		color: COLOR_CRITICAL,
		snapshot: lastSnapshot,
		extraFields: [
			{
				name: 'Targets',
				value: clientNames.length > 0 ? clientNames.join(', ') : 'No enabled clients',
				inline: false
			}
		]
	});
}

export function notifyShutdownAborted(
	succeeded: string[],
	failed: Array<{ name: string; error: string }>
): Promise<void> {
	const extraFields: Array<{ name: string; value: string; inline?: boolean }> = [];
	if (succeeded.length > 0) {
		extraFields.push({ name: 'Already shut down', value: succeeded.join(', '), inline: false });
	}
	if (failed.length > 0) {
		extraFields.push({
			name: 'Failed',
			value: failed.map((f) => `${f.name} (${f.error})`).join(', '),
			inline: false
		});
	}
	return dispatchAlert({
		event: 'shutdown',
		title: 'Auto-shutdown sequence aborted',
		description: 'Mains power returned before all clients were shut down.',
		color: COLOR_OK,
		snapshot: lastSnapshot,
		extraFields
	});
}

export function notifyShutdownFinished(
	reason: string,
	summary: {
		succeeded: string[];
		failed: Array<{ name: string; error: string }>;
		shutdownSelf: boolean;
	}
): Promise<void> {
	const extraFields: Array<{ name: string; value: string; inline?: boolean }> = [
		{
			name: 'Succeeded',
			value: summary.succeeded.length > 0 ? summary.succeeded.join(', ') : 'None',
			inline: true
		},
		{
			name: 'Failed',
			value:
				summary.failed.length > 0
					? summary.failed.map((f) => `${f.name} (${f.error})`).join(', ')
					: 'None',
			inline: true
		}
	];
	if (summary.shutdownSelf) {
		extraFields.push({
			name: 'Host shutdown',
			value: 'Initiating SELF_SHUTDOWN_CMD',
			inline: false
		});
	}
	return dispatchAlert({
		event: 'shutdown',
		title: 'Auto-shutdown sequence complete',
		description: `Completed (${reason})`,
		color: COLOR_CRITICAL,
		snapshot: lastSnapshot,
		extraFields
	});
}
