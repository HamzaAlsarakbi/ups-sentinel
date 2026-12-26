import type { Client, ClientStatus, PublicClient, RwVariable, UpsSnapshot } from '$lib/types';

const NBSP = '\u00a0';

export function formatRuntime(sec: number | null): string {
	if (sec === null || Number.isNaN(sec) || sec < 0) return '—';
	const total = Math.floor(sec);
	const m = Math.floor(total / 60);
	const s = total % 60;
	if (m >= 60) {
		return `${Math.floor(m / 60)}h${NBSP}${m % 60}m`;
	}
	return `${m}m${NBSP}${s}s`;
}

export function formatWatts(
	loadPct: number | null,
	realpowerNominal: number | null
): string | null {
	if (loadPct === null || realpowerNominal === null || realpowerNominal <= 0) return null;
	return `${Math.round((loadPct / 100) * realpowerNominal)}${NBSP}W`;
}

export function formatVoltage(volts: number | null): string {
	if (volts === null || Number.isNaN(volts)) return '—';
	return `${volts.toFixed(1)}${NBSP}V`;
}

export function formatCountdown(targetMs: number | null, nowMs = Date.now()): string | null {
	if (targetMs === null) return null;
	const diffSec = Math.ceil((targetMs - nowMs) / 1000);
	if (diffSec <= 0) return 'Imminent';
	const m = Math.floor(diffSec / 60);
	const s = diffSec % 60;
	if (m > 0) return `${m}m${NBSP}${String(s).padStart(2, '0')}s`;
	return `${s}s`;
}

export interface DerivedUpsStatus {
	key: 'loading' | 'fault' | 'lb' | 'ob' | 'ol' | 'unknown';
	tone: 'cyan' | 'fault' | 'battery' | 'mains' | 'neutral';
	label: string;
	sub: string;
	error?: string;
}

export function deriveUpsStatus(ups: UpsSnapshot | null): DerivedUpsStatus {
	if (!ups) {
		return { key: 'loading', tone: 'cyan', label: 'Connecting…', sub: 'Sync' };
	}
	if (!ups.reachable) {
		return {
			key: 'fault',
			tone: 'fault',
			label: 'NUT unreachable',
			sub: 'Offline',
			error: ups.error
		};
	}
	if (ups.lowBattery) {
		return { key: 'lb', tone: 'fault', label: 'Low battery', sub: 'Critical' };
	}
	if (ups.onBattery) {
		return { key: 'ob', tone: 'battery', label: 'On battery', sub: 'Inverter' };
	}
	if (ups.online) {
		return { key: 'ol', tone: 'mains', label: 'On line', sub: 'Float' };
	}
	return { key: 'unknown', tone: 'neutral', label: 'Unknown', sub: 'Unknown' };
}

export interface DerivedClientStatus {
	tone: 'mains' | 'fault' | 'neutral';
	label: string;
	source: string;
}

export function deriveClientStatus(
	client: Pick<Client | PublicClient, 'ip'> & { status: ClientStatus }
): DerivedClientStatus {
	if (client.status.health === 'online') {
		const source = client.status.agentVersion ? `Agent ${client.status.agentVersion}` : 'TCP probe';
		return { tone: 'mains', label: 'Online', source };
	}
	if (client.status.health === 'offline') {
		return {
			tone: 'fault',
			label: 'Offline',
			source: client.ip.trim() ? 'Unreachable' : 'No IP configured'
		};
	}
	return { tone: 'neutral', label: 'Unknown', source: 'No heartbeat yet' };
}

export interface UserRwVariable extends RwVariable {
	label: string;
	unit: string;
}

const KNOWN_RW_META: Record<string, { label: string; unit: string }> = {
	'battery.charge.low': { label: 'Low battery charge threshold', unit: '%' },
	'battery.runtime.low': { label: 'Low battery runtime threshold', unit: 's' },
	'ups.delay.shutdown': { label: 'UPS shutdown delay', unit: 's' },
	'ups.delay.start': { label: 'UPS restart delay', unit: 's' }
};

export function filterUserRwVariables(vars: RwVariable[]): UserRwVariable[] {
	return vars
		.filter((v) => !v.name.startsWith('driver.'))
		.map((v) => {
			const known = KNOWN_RW_META[v.name];
			return {
				...v,
				label: known?.label ?? v.description ?? v.name,
				unit: known?.unit ?? ''
			};
		});
}

export interface ClientFormErrors {
	name?: string;
	mac?: string;
	agentPort?: string;
	wolPort?: string;
	shutdownOrder?: string;
	shutdownDelaySec?: string;
}

export function validateClientForm(draft: Partial<Client>): ClientFormErrors {
	const errs: ClientFormErrors = {};
	if (!(draft.name ?? '').trim()) errs.name = 'Name is required.';
	if (!(draft.mac ?? '').trim()) errs.mac = 'MAC address is required.';

	const agentPort = Number(draft.agentPort);
	if (!Number.isInteger(agentPort) || agentPort < 1 || agentPort > 65535) {
		errs.agentPort = 'Port must be 1–65535.';
	}

	const wolPort = Number(draft.wolPort);
	if (!Number.isInteger(wolPort) || wolPort < 1 || wolPort > 65535) {
		errs.wolPort = 'Port must be 1–65535.';
	}

	const order = Number(draft.shutdownOrder);
	if (!Number.isInteger(order) || order < 0) {
		errs.shutdownOrder = 'Order must be 0 or greater.';
	}

	const delay = Number(draft.shutdownDelaySec);
	if (!Number.isInteger(delay) || delay < 0) {
		errs.shutdownDelaySec = 'Delay must be 0 or greater.';
	}

	return errs;
}

export function clampNonNegativeInt(raw: string | number, fallback: number): number {
	if (typeof raw === 'string' && raw.trim() === '') return fallback;
	const n = typeof raw === 'number' ? raw : Number(raw);
	if (!Number.isFinite(n)) return fallback;
	return Math.max(0, Math.trunc(n));
}
