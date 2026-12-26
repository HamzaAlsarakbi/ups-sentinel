import type { ClientHealth, PublicClient, UpsSnapshot } from '$lib/types';

export type ClientForm = Partial<PublicClient> & { agentToken?: string };

export function fmtRuntime(sec: number | null): string {
	if (sec === null) return '—';
	const m = Math.floor(sec / 60);
	const s = Math.floor(sec % 60);
	if (m >= 60) return `${Math.floor(m / 60)}h ${m % 60}m`;
	return `${m}m ${s}s`;
}

export function fmtTime(ts: number | null): string {
	if (!ts) return '—';
	return new Date(ts).toLocaleTimeString();
}

export function deriveUpsBadge(ups: UpsSnapshot | null): {
	cls: 'danger' | 'warn' | 'ok' | 'muted';
	text: string;
} {
	if (!ups || !ups.reachable) return { cls: 'danger', text: 'NUT UNREACHABLE' };
	if (ups.lowBattery) return { cls: 'danger', text: 'LOW BATTERY' };
	if (ups.onBattery) return { cls: 'warn', text: 'ON BATTERY' };
	if (ups.online) return { cls: 'ok', text: 'ON LINE' };
	return { cls: 'muted', text: 'UNKNOWN' };
}

export function clientBadge(health: ClientHealth | string): 'ok' | 'danger' | 'muted' {
	if (health === 'online') return 'ok';
	if (health === 'offline') return 'danger';
	return 'muted';
}

export function formatEstimatedWatts(
	load: number | null,
	realpowerNominal: number | null
): number | null {
	if (load === null || !realpowerNominal) return null;
	return Math.round((load / 100) * realpowerNominal);
}

export function formatPingMessage(r: {
	ok: boolean;
	latencyMs?: number;
	version?: string | null;
	error?: string | null;
}): { ok: boolean; text: string } {
	return r.ok
		? {
				ok: true,
				text: `reachable · ${r.latencyMs}ms${r.version ? ` · agent ${r.version}` : ''}`
			}
		: { ok: false, text: `unreachable · ${r.error ?? 'no response'}` };
}

export function buildClientPayload(editing: ClientForm): Record<string, unknown> {
	const payload: Record<string, unknown> = {
		name: editing.name,
		mac: editing.mac,
		ip: editing.ip,
		agentPort: editing.agentPort,
		broadcastAddr: editing.broadcastAddr,
		wolPort: editing.wolPort,
		shutdownOrder: editing.shutdownOrder,
		shutdownDelaySec: editing.shutdownDelaySec,
		enabled: editing.enabled,
		os: editing.os,
		notes: editing.notes
	};
	if (!editing.id || (editing.agentToken && editing.agentToken.length > 0)) {
		payload.agentToken = editing.agentToken ?? '';
	}
	return payload;
}

export function sanitizeRedirect(param: string | null): string {
	// Only honour internal paths ("/foo"), never "//host" or "https://host",
	// so a crafted ?redirect= can't bounce a signed-in user to another site.
	if (param && param.startsWith('/') && !param.startsWith('//')) return param;
	return '/';
}

export function loginErrorMessage(status: number): string {
	if (status === 429) return 'Too many failed attempts. Wait a minute and try again.';
	if (status === 401) return 'Incorrect password';
	return `Sign in failed (HTTP ${status})`;
}

/**
 * Copy text to the clipboard. navigator.clipboard is undefined in a
 * non-secure context — i.e. the default plain-HTTP LAN deployment — so fall
 * back to a hidden <textarea> + execCommand, which works over HTTP.
 */
export async function copyToClipboard(text: string): Promise<boolean> {
	try {
		if (window.isSecureContext && navigator.clipboard?.writeText) {
			await navigator.clipboard.writeText(text);
			return true;
		}
	} catch {
		// fall through to the legacy path
	}
	let ta: HTMLTextAreaElement | null = null;
	try {
		ta = document.createElement('textarea');
		ta.value = text;
		ta.style.position = 'fixed';
		ta.style.opacity = '0';
		document.body.appendChild(ta);
		ta.focus();
		ta.select();
		return document.execCommand('copy');
	} catch {
		return false;
	} finally {
		ta?.remove();
	}
}
