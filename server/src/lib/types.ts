// Shared types used by both server and client code (type-only — no runtime imports).

export interface UpsSnapshot {
	/** True when upsd/driver responded on the last poll. */
	reachable: boolean;
	/** Raw NUT status tokens, e.g. ["OL"], ["OB", "LB"]. */
	status: string[];
	online: boolean; // OL present
	onBattery: boolean; // OB present
	lowBattery: boolean; // LB present
	charge: number | null; // battery.charge (%)
	runtime: number | null; // battery.runtime (seconds)
	load: number | null; // ups.load (%)
	realpowerNominal: number | null; // ups.realpower.nominal (W)
	inputVoltage: number | null;
	outputVoltage: number | null;
	batteryVoltage: number | null;
	beeper: string | null; // ups.beeper.status
	testResult: string | null; // ups.test.result
	model: string | null;
	mfr: string | null;
	serial: string | null;
	/** Full variable map straight from NUT. */
	vars: Record<string, string>;
	updatedAt: number; // epoch ms
	error?: string;
}

export interface UpsCapabilities {
	commands: string[]; // from LIST CMD
	rw: RwVariable[]; // from LIST RW
}

export interface RwVariable {
	name: string;
	value: string;
	type?: string;
	description?: string;
}

export interface Client {
	id: string;
	name: string;
	mac: string; // for Wake-on-LAN
	ip: string; // for agent shutdown + reachability
	agentPort: number; // agent HTTP port (default 8765)
	agentToken: string; // bearer token shared with the agent
	broadcastAddr: string; // WoL broadcast address (default 255.255.255.255)
	wolPort: number; // WoL UDP port (default 9)
	shutdownOrder: number; // lower = shut down first
	shutdownDelaySec: number; // wait this long after issuing before next client
	enabled: boolean; // include in automatic on-battery shutdown
	os: string; // informational, e.g. "linux"
	notes: string;
}

export type PublicClient = Omit<Client, 'agentToken'> & { hasAgentToken: boolean };

export type ClientHealth = 'online' | 'offline' | 'unknown';

export interface ClientStatus {
	id: string;
	health: ClientHealth;
	lastHeartbeat: number | null; // epoch ms
	agentVersion: string | null;
	reachable: boolean; // TCP reachability fallback
	lastShutdownAt: number | null;
	lastWakeAt: number | null;
}

export interface PushAlertEvents {
	onBattery: boolean;
	lowBattery: boolean;
	powerRestored: boolean;
	replaceBattery: boolean;
	upsUnreachable: boolean;
	shutdownTriggered: boolean;
}

export interface PushSettings {
	enabled: boolean;
	events: PushAlertEvents;
}

export interface VapidKeyPair {
	publicKey: string;
	privateKey: string;
}

export interface PushSubscriptionRecord {
	id: string;
	endpoint: string;
	keys: {
		p256dh: string;
		auth: string;
	};
	label: string;
	userAgent: string;
	createdAt: number;
	lastSuccessAt: number | null;
	lastErrorAt: number | null;
	lastError: string | null;
}

export interface PublicPushSubscription {
	id: string;
	label: string;
	endpointHost: string;
	endpointHash: string;
	createdAt: number;
	lastSuccessAt: number | null;
	lastErrorAt: number | null;
	lastError: string | null;
}

export interface PushPublicState {
	configured: boolean;
	vapidPublicKey: string | null;
	error: string | null;
	subscriptions: PublicPushSubscription[];
}

export interface Settings {
	/** Master switch for automatic shutdown on battery. */
	autoShutdownEnabled: boolean;
	/** Seconds on battery before shutdown is triggered (the grace period). */
	onBatteryGraceSec: number;
	/** Also trigger immediately when the UPS reports LB (low battery). */
	triggerOnLowBattery: boolean;
	/** Trigger when battery.charge falls to/below this percent (0 = disabled). */
	chargeThresholdPct: number;
	/** Trigger when battery.runtime falls to/below this many seconds (0 = disabled). */
	runtimeThresholdSec: number;
	/** After all clients are shut down, run the configured self-shutdown command on the host. */
	shutdownSelf: boolean;
	/** Web Push notification preferences. */
	push: PushSettings;
}

export interface LogEntry {
	ts: number;
	level: 'info' | 'warn' | 'error';
	msg: string;
}

export interface StoredPasskey {
	id: string;
	publicKey: string; // base64url-encoded COSE public key
	counter: number;
	transports?: string[];
	name: string;
	createdAt: number;
}

export interface PublicPasskey {
	id: string;
	name: string;
	createdAt: number;
}

export type AlertEventType =
	'power_loss' | 'low_battery' | 'ups_fault' | 'shutdown' | 'power_restored';

export type NotificationChannel = 'discord' | 'telegram';

export type CredentialSource = 'none' | 'stored' | 'env';

export interface NotificationEventsConfig {
	powerLoss: boolean;
	lowBattery: boolean;
	faults: boolean;
	shutdowns: boolean;
	powerRestored: boolean;
}

export interface NotificationConfig {
	discord: {
		enabled: boolean;
	};
	telegram: {
		enabled: boolean;
		chatId: string;
	};
	events: NotificationEventsConfig;
}

export interface ChannelDeliveryStatus {
	lastSentAt: number | null;
	lastOk: boolean | null;
	lastError: string | null;
	lastErrorAt: number | null;
}

export interface ChannelTestResult {
	ok: boolean;
	status: number | null;
	latencyMs: number;
	error: string | null;
}

export interface PublicNotificationState {
	discord: {
		enabled: boolean;
		hasWebhookUrl: boolean;
		source: CredentialSource;
		status: ChannelDeliveryStatus;
	};
	telegram: {
		enabled: boolean;
		hasBotToken: boolean;
		tokenSource: CredentialSource;
		chatId: string;
		chatIdSource: CredentialSource;
		status: ChannelDeliveryStatus;
	};
	events: NotificationEventsConfig;
	credentialsUnreadable: boolean;
}

/** The full state object pushed to the browser over SSE. */
export interface SentinelState {
	ups: UpsSnapshot | null;
	capabilities: UpsCapabilities | null;
	clients: Array<PublicClient & { status: ClientStatus }>;
	settings: Settings;
	policy: {
		onBatterySince: number | null;
		triggered: boolean;
		nextActionAt: number | null;
		message: string;
	};
	push: PushPublicState;
	notifications: PublicNotificationState;
	log: LogEntry[];
}
