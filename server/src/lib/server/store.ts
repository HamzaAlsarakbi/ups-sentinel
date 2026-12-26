import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config';
import { isValidMac } from './wol';
import type {
	Client,
	NotificationConfig,
	NotificationEventsConfig,
	PublicClient,
	PublicPushSubscription,
	PushAlertEvents,
	PushSettings,
	PushSubscriptionRecord,
	Settings,
	StoredPasskey,
	VapidKeyPair
} from '$lib/types';

interface StoreData {
	clients: Client[];
	settings: Settings;
	passkeys: StoredPasskey[];
	vapid: VapidKeyPair | null;
	pushSubscriptions: PushSubscriptionRecord[];
	notifications: NotificationConfig;
}

export class ValidationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'ValidationError';
	}
}

export function sanitizeClient(c: Client): PublicClient {
	const { agentToken, ...rest } = c;
	return { ...rest, hasAgentToken: agentToken.length > 0 };
}

const MAX_PUSH_SUBSCRIPTIONS = 50;

const PUSH_EVENT_KEYS: Array<keyof PushAlertEvents> = [
	'onBattery',
	'lowBattery',
	'powerRestored',
	'replaceBattery',
	'upsUnreachable',
	'shutdownTriggered'
];

const DEFAULT_PUSH_EVENTS: PushAlertEvents = {
	onBattery: true,
	lowBattery: true,
	powerRestored: true,
	replaceBattery: true,
	upsUnreachable: true,
	shutdownTriggered: true
};

const DEFAULT_PUSH_SETTINGS: PushSettings = {
	enabled: true,
	events: { ...DEFAULT_PUSH_EVENTS }
};

const DEFAULT_SETTINGS: Settings = {
	autoShutdownEnabled: true,
	onBatteryGraceSec: 120,
	triggerOnLowBattery: true,
	chargeThresholdPct: 0,
	runtimeThresholdSec: 300,
	shutdownSelf: false,
	push: {
		enabled: DEFAULT_PUSH_SETTINGS.enabled,
		events: { ...DEFAULT_PUSH_EVENTS }
	}
};

function cloneSettings(s: Settings): Settings {
	return {
		...s,
		push: {
			enabled: s.push.enabled,
			events: { ...s.push.events }
		}
	};
}

function hydrateSettings(raw: unknown): Settings {
	const base = cloneSettings(DEFAULT_SETTINGS);
	if (!isPlainObject(raw)) return base;
	if (typeof raw.autoShutdownEnabled === 'boolean') {
		base.autoShutdownEnabled = raw.autoShutdownEnabled;
	}
	if (typeof raw.onBatteryGraceSec === 'number' && Number.isFinite(raw.onBatteryGraceSec)) {
		base.onBatteryGraceSec = raw.onBatteryGraceSec;
	}
	if (typeof raw.triggerOnLowBattery === 'boolean') {
		base.triggerOnLowBattery = raw.triggerOnLowBattery;
	}
	if (typeof raw.chargeThresholdPct === 'number' && Number.isFinite(raw.chargeThresholdPct)) {
		base.chargeThresholdPct = raw.chargeThresholdPct;
	}
	if (typeof raw.runtimeThresholdSec === 'number' && Number.isFinite(raw.runtimeThresholdSec)) {
		base.runtimeThresholdSec = raw.runtimeThresholdSec;
	}
	if (typeof raw.shutdownSelf === 'boolean') {
		base.shutdownSelf = raw.shutdownSelf;
	}
	if (isPlainObject(raw.push)) {
		if (typeof raw.push.enabled === 'boolean') {
			base.push.enabled = raw.push.enabled;
		}
		if (isPlainObject(raw.push.events)) {
			for (const key of PUSH_EVENT_KEYS) {
				if (typeof raw.push.events[key] === 'boolean') {
					base.push.events[key] = raw.push.events[key];
				}
			}
		}
	}
	return base;
}

export function sanitizePushSubscription(sub: PushSubscriptionRecord): PublicPushSubscription {
	let endpointHost = 'unknown';
	try {
		endpointHost = new URL(sub.endpoint).host;
	} catch {
		/* fallback */
	}
	const endpointHash = crypto.createHash('sha256').update(sub.endpoint).digest('hex');
	return {
		id: sub.id,
		label: sub.label,
		endpointHost,
		endpointHash,
		createdAt: sub.createdAt,
		lastSuccessAt: sub.lastSuccessAt,
		lastErrorAt: sub.lastErrorAt,
		lastError: sub.lastError
	};
}

const DEFAULT_NOTIFICATION_EVENTS: NotificationEventsConfig = {
	powerLoss: true,
	lowBattery: true,
	faults: true,
	shutdowns: true,
	powerRestored: true
};

const TELEGRAM_CHAT_ID_RE = /^(?:-?\d+|@[A-Za-z0-9_]{5,})$/;

function defaultNotifications(): NotificationConfig {
	const envNotif = config.notifications;
	return {
		discord: {
			enabled: Boolean(envNotif?.discordWebhookUrl)
		},
		telegram: {
			enabled: Boolean(envNotif?.telegramBotToken && envNotif?.telegramChatId),
			chatId: ''
		},
		events: { ...DEFAULT_NOTIFICATION_EVENTS }
	};
}

function mergeNotifications(raw: unknown): NotificationConfig {
	const base = defaultNotifications();
	if (!isPlainObject(raw)) return base;
	const discord = isPlainObject(raw.discord) ? raw.discord : {};
	const telegram = isPlainObject(raw.telegram) ? raw.telegram : {};
	const events = isPlainObject(raw.events) ? raw.events : {};
	return {
		discord: {
			enabled: typeof discord.enabled === 'boolean' ? discord.enabled : base.discord.enabled
		},
		telegram: {
			enabled: typeof telegram.enabled === 'boolean' ? telegram.enabled : base.telegram.enabled,
			chatId: typeof telegram.chatId === 'string' ? telegram.chatId : base.telegram.chatId
		},
		events: {
			powerLoss: typeof events.powerLoss === 'boolean' ? events.powerLoss : base.events.powerLoss,
			lowBattery:
				typeof events.lowBattery === 'boolean' ? events.lowBattery : base.events.lowBattery,
			faults: typeof events.faults === 'boolean' ? events.faults : base.events.faults,
			shutdowns: typeof events.shutdowns === 'boolean' ? events.shutdowns : base.events.shutdowns,
			powerRestored:
				typeof events.powerRestored === 'boolean' ? events.powerRestored : base.events.powerRestored
		}
	};
}

export interface NotificationConfigPatch {
	discord?: { enabled?: boolean };
	telegram?: { enabled?: boolean; chatId?: string };
	events?: Partial<NotificationEventsConfig>;
}

function validateNotificationPatch(
	patch: unknown,
	current: NotificationConfig
): NotificationConfig {
	if (!isPlainObject(patch)) {
		throw new ValidationError('notification config patch must be an object');
	}
	const next: NotificationConfig = {
		discord: { ...current.discord },
		telegram: { ...current.telegram },
		events: { ...current.events }
	};

	if (patch.discord !== undefined) {
		if (!isPlainObject(patch.discord)) {
			throw new ValidationError('discord config must be an object');
		}
		if (patch.discord.enabled !== undefined) {
			next.discord.enabled = assertBoolean(patch.discord.enabled, 'discord.enabled');
		}
	}

	if (patch.telegram !== undefined) {
		if (!isPlainObject(patch.telegram)) {
			throw new ValidationError('telegram config must be an object');
		}
		if (patch.telegram.enabled !== undefined) {
			next.telegram.enabled = assertBoolean(patch.telegram.enabled, 'telegram.enabled');
		}
		if (patch.telegram.chatId !== undefined) {
			const trimmed = assertString(patch.telegram.chatId, 'telegram.chatId').trim();
			if (trimmed !== '' && !TELEGRAM_CHAT_ID_RE.test(trimmed)) {
				throw new ValidationError('telegram.chatId must be numeric or @username');
			}
			next.telegram.chatId = trimmed;
		}
	}

	if (patch.events !== undefined) {
		if (!isPlainObject(patch.events)) {
			throw new ValidationError('events config must be an object');
		}
		const keys: Array<keyof NotificationEventsConfig> = [
			'powerLoss',
			'lowBattery',
			'faults',
			'shutdowns',
			'powerRestored'
		];
		for (const k of keys) {
			if (patch.events[k] !== undefined) {
				next.events[k] = assertBoolean(patch.events[k], `events.${k}`);
			}
		}
	}

	return next;
}

const HOSTNAME_RE =
	/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;

function isPlainObject(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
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
	if (typeof v !== 'boolean') throw new ValidationError(`${field} must be a boolean`);
	return v;
}

function assertNumberRange(v: unknown, field: string, min: number, max: number): number {
	if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
		throw new ValidationError(`${field} must be a number between ${min} and ${max}`);
	}
	return v;
}

function assertIntRange(v: unknown, field: string, min: number, max: number): number {
	if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
		throw new ValidationError(`${field} must be an integer between ${min} and ${max}`);
	}
	return v;
}

function assertString(v: unknown, field: string): string {
	if (typeof v !== 'string') throw new ValidationError(`${field} must be a string`);
	return v;
}

function validateSettingsPatch(patch: unknown, current: Settings): Settings {
	if (!isPlainObject(patch)) throw new ValidationError('settings patch must be an object');
	const next: Settings = cloneSettings(current);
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
		if (!isPlainObject(patch.push)) throw new ValidationError('push must be an object');
		if (patch.push.enabled !== undefined) {
			next.push.enabled = assertBoolean(patch.push.enabled, 'push.enabled');
		}
		if (patch.push.events !== undefined) {
			if (!isPlainObject(patch.push.events)) {
				throw new ValidationError('push.events must be an object');
			}
			for (const key of PUSH_EVENT_KEYS) {
				if (patch.push.events[key] !== undefined) {
					next.push.events[key] = assertBoolean(patch.push.events[key], `push.events.${key}`);
				}
			}
		}
	}
	return next;
}

function dataFile(): string {
	return path.join(config.dataDir, 'sentinel.json');
}

let cache: StoreData | null = null;
let persistQueue: Promise<void> = Promise.resolve();

function load(): StoreData {
	if (cache) return cache;
	const file = dataFile();
	try {
		const raw = fs.readFileSync(file, 'utf8');
		const parsed = JSON.parse(raw) as Partial<StoreData>;
		const vapid =
			isPlainObject(parsed.vapid) &&
			typeof parsed.vapid.publicKey === 'string' &&
			typeof parsed.vapid.privateKey === 'string'
				? { publicKey: parsed.vapid.publicKey, privateKey: parsed.vapid.privateKey }
				: null;
		cache = {
			clients: Array.isArray(parsed.clients) ? parsed.clients : [],
			settings: hydrateSettings(parsed.settings),
			passkeys: Array.isArray(parsed.passkeys) ? parsed.passkeys : [],
			vapid,
			pushSubscriptions: Array.isArray(parsed.pushSubscriptions) ? parsed.pushSubscriptions : [],
			notifications: mergeNotifications(parsed.notifications)
		};
	} catch (err) {
		if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
			console.error(`[sentinel] Failed to load ${file}: ${(err as Error).message}`);
			try {
				fs.renameSync(file, `${file}.corrupt.${Date.now()}`);
			} catch {
				/* best-effort backup */
			}
		}
		cache = {
			clients: [],
			settings: cloneSettings(DEFAULT_SETTINGS),
			passkeys: [],
			vapid: null,
			pushSubscriptions: [],
			notifications: defaultNotifications()
		};
	}
	return cache;
}

async function writeAtomic(): Promise<void> {
	const data = load();
	await fsp.mkdir(config.dataDir, { recursive: true });
	const tmp = `${dataFile()}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
	let fh: fsp.FileHandle | null = null;
	try {
		fh = await fsp.open(tmp, 'w', 0o600);
		await fh.writeFile(JSON.stringify(data, null, 2), 'utf8');
		await fh.sync();
		await fh.close();
		fh = null;
		await fsp.rename(tmp, dataFile());
	} catch (err) {
		if (fh) await fh.close().catch(() => {});
		await fsp.unlink(tmp).catch(() => {});
		throw err;
	}
}

function persist(): Promise<void> {
	const next = persistQueue.then(writeAtomic, writeAtomic);
	persistQueue = next.catch(() => {});
	return next;
}

export function getSettings(): Settings {
	return cloneSettings(load().settings);
}

export async function updateSettings(patch: Partial<Settings>): Promise<Settings> {
	const data = load();
	data.settings = validateSettingsPatch(patch, data.settings);
	await persist();
	return cloneSettings(data.settings);
}

export function getClients(): Client[] {
	return load().clients.map((c) => ({ ...c }));
}

export function getClient(id: string): Client | undefined {
	const c = load().clients.find((x) => x.id === id);
	return c ? { ...c } : undefined;
}

export type ClientInput = Partial<Omit<Client, 'id'>> & { name: string };

function normalizeAndValidate(input: Record<string, unknown>): Omit<Client, 'id'> {
	const name = assertString(input.name ?? '', 'name').trim();
	if (!name) throw new ValidationError('name is required');

	const mac = assertString(input.mac ?? '', 'mac').trim();
	const ip = assertString(input.ip ?? '', 'ip').trim();
	if (!mac && !ip) throw new ValidationError('at least one of mac or ip is required');
	if (mac && !isValidMac(mac)) throw new ValidationError(`invalid MAC address: ${mac}`);
	if (ip && !isValidHost(ip)) throw new ValidationError(`invalid IP or hostname: ${ip}`);

	const agentPort = assertIntRange(input.agentPort ?? 8765, 'agentPort', 1, 65535);
	const agentToken = assertString(input.agentToken ?? '', 'agentToken');
	const broadcastAddr = assertString(
		input.broadcastAddr ?? '255.255.255.255',
		'broadcastAddr'
	).trim();
	if (!isValidHost(broadcastAddr)) {
		throw new ValidationError(`invalid broadcast address: ${broadcastAddr}`);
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
		agentToken,
		broadcastAddr,
		wolPort,
		shutdownOrder,
		shutdownDelaySec,
		enabled,
		os,
		notes
	};
}

const CLIENT_KEYS: Array<keyof Omit<Client, 'id'>> = [
	'name',
	'mac',
	'ip',
	'agentPort',
	'agentToken',
	'broadcastAddr',
	'wolPort',
	'shutdownOrder',
	'shutdownDelaySec',
	'enabled',
	'os',
	'notes'
];

export async function addClient(input: ClientInput): Promise<Client> {
	if (!isPlainObject(input)) throw new ValidationError('client must be an object');
	const data = load();
	const client: Client = { id: crypto.randomUUID(), ...normalizeAndValidate(input) };
	data.clients.push(client);
	await persist();
	return { ...client };
}

export async function updateClient(
	id: string,
	patch: Partial<Client>
): Promise<Client | undefined> {
	if (!isPlainObject(patch)) throw new ValidationError('client patch must be an object');
	const data = load();
	const idx = data.clients.findIndex((c) => c.id === id);
	if (idx === -1) return undefined;
	const merged: Record<string, unknown> = { ...data.clients[idx] };
	for (const key of CLIENT_KEYS) {
		if (patch[key] !== undefined) merged[key] = patch[key];
	}
	data.clients[idx] = { id, ...normalizeAndValidate(merged) };
	await persist();
	return { ...data.clients[idx] };
}

export async function deleteClient(id: string): Promise<boolean> {
	const data = load();
	const before = data.clients.length;
	data.clients = data.clients.filter((c) => c.id !== id);
	if (data.clients.length === before) return false;
	await persist();
	return true;
}

export function getPasskeys(): StoredPasskey[] {
	return load().passkeys.map((p) => ({ ...p }));
}

export function getPasskey(id: string): StoredPasskey | undefined {
	const p = load().passkeys.find((x) => x.id === id);
	return p ? { ...p } : undefined;
}

export async function addPasskey(pk: StoredPasskey): Promise<StoredPasskey> {
	const data = load();
	const next: StoredPasskey = { ...pk };
	data.passkeys = data.passkeys.filter((x) => x.id !== next.id);
	data.passkeys.push(next);
	await persist();
	return { ...next };
}

export async function updatePasskeyCounter(id: string, counter: number): Promise<boolean> {
	const data = load();
	const found = data.passkeys.find((x) => x.id === id);
	if (!found) return false;
	found.counter = counter;
	await persist();
	return true;
}

export async function deletePasskey(id: string): Promise<boolean> {
	const data = load();
	const before = data.passkeys.length;
	data.passkeys = data.passkeys.filter((x) => x.id !== id);
	if (data.passkeys.length === before) return false;
	await persist();
	return true;
}

export function getVapidKeys(): VapidKeyPair | null {
	const v = load().vapid;
	return v ? { ...v } : null;
}

export async function setVapidKeys(keys: VapidKeyPair): Promise<VapidKeyPair> {
	const data = load();
	data.vapid = { publicKey: keys.publicKey, privateKey: keys.privateKey };
	await persist();
	return { ...data.vapid };
}

function clonePushSubscription(sub: PushSubscriptionRecord): PushSubscriptionRecord {
	return { ...sub, keys: { ...sub.keys } };
}

export function getPushSubscriptions(): PushSubscriptionRecord[] {
	return load().pushSubscriptions.map(clonePushSubscription);
}

export function getPushSubscription(id: string): PushSubscriptionRecord | undefined {
	const found = load().pushSubscriptions.find((s) => s.id === id);
	return found ? clonePushSubscription(found) : undefined;
}

export interface UpsertPushSubscriptionInput {
	endpoint: string;
	keys: {
		p256dh: string;
		auth: string;
	};
	label: string;
	userAgent?: string;
}

export async function upsertPushSubscription(
	input: UpsertPushSubscriptionInput
): Promise<PushSubscriptionRecord> {
	const data = load();
	const endpoint = assertString(input.endpoint, 'endpoint').trim();
	const p256dh = assertString(input.keys?.p256dh, 'keys.p256dh').trim();
	const auth = assertString(input.keys?.auth, 'keys.auth').trim();
	const rawLabel = assertString(input.label ?? '', 'label')
		.trim()
		.slice(0, 64);
	const label = rawLabel || 'Browser';
	const userAgent = assertString(input.userAgent ?? '', 'userAgent').slice(0, 256);

	const existing = data.pushSubscriptions.find((s) => s.endpoint === endpoint);
	if (existing) {
		existing.keys = { p256dh, auth };
		existing.label = label;
		existing.userAgent = userAgent;
		existing.lastError = null;
		existing.lastErrorAt = null;
		await persist();
		return clonePushSubscription(existing);
	}

	if (data.pushSubscriptions.length >= MAX_PUSH_SUBSCRIPTIONS) {
		throw new ValidationError(`maximum of ${MAX_PUSH_SUBSCRIPTIONS} push subscriptions reached`);
	}

	const record: PushSubscriptionRecord = {
		id: crypto.randomUUID(),
		endpoint,
		keys: { p256dh, auth },
		label,
		userAgent,
		createdAt: Date.now(),
		lastSuccessAt: null,
		lastErrorAt: null,
		lastError: null
	};
	data.pushSubscriptions.push(record);
	await persist();
	return clonePushSubscription(record);
}

export async function recordPushDelivery(
	id: string,
	result: { ok: boolean; error?: string | null }
): Promise<boolean> {
	const data = load();
	const found = data.pushSubscriptions.find((s) => s.id === id);
	if (!found) return false;
	const now = Date.now();
	if (result.ok) {
		found.lastSuccessAt = now;
		found.lastError = null;
		found.lastErrorAt = null;
	} else {
		found.lastErrorAt = now;
		found.lastError = (result.error || 'Delivery failed').slice(0, 200);
	}
	await persist();
	return true;
}

export async function deletePushSubscription(id: string): Promise<boolean> {
	const data = load();
	const before = data.pushSubscriptions.length;
	data.pushSubscriptions = data.pushSubscriptions.filter((s) => s.id !== id);
	if (data.pushSubscriptions.length === before) return false;
	await persist();
	return true;
}

export async function deletePushSubscriptionByEndpoint(endpoint: string): Promise<boolean> {
	const data = load();
	const before = data.pushSubscriptions.length;
	data.pushSubscriptions = data.pushSubscriptions.filter((s) => s.endpoint !== endpoint);
	if (data.pushSubscriptions.length === before) return false;
	await persist();
	return true;
}

export function getNotificationConfig(): NotificationConfig {
	const n = load().notifications;
	return {
		discord: { ...n.discord },
		telegram: { ...n.telegram },
		events: { ...n.events }
	};
}

export async function updateNotificationConfig(
	patch: NotificationConfigPatch
): Promise<NotificationConfig> {
	const data = load();
	data.notifications = validateNotificationPatch(patch, data.notifications);
	await persist();
	return getNotificationConfig();
}
