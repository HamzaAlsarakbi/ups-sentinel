import net from 'node:net';
import { config } from './config';
import { safeEqual } from './auth';
import { bus } from './events';
import { sendMagicPacket } from './wol';
import { getClient, getClients } from './store';
import type { Client, ClientStatus } from '$lib/types';

interface RuntimeStatus {
	lastHeartbeat: number | null;
	agentVersion: string | null;
	reachable: boolean;
	everSeen: boolean;
	probed: boolean;
	lastShutdownAt: number | null;
	lastWakeAt: number | null;
}

const runtime = new Map<string, RuntimeStatus>();

const HOSTNAME_RE =
	/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;

function rt(id: string): RuntimeStatus {
	let s = runtime.get(id);
	if (!s) {
		s = {
			lastHeartbeat: null,
			agentVersion: null,
			reachable: false,
			everSeen: false,
			probed: false,
			lastShutdownAt: null,
			lastWakeAt: null
		};
		runtime.set(id, s);
	}
	return s;
}

export function removeClientStatus(id: string): void {
	runtime.delete(id);
}

function buildAgentUrl(ip: string, port: number, pathname: string): string {
	if (!ip || /[\s/@?#\\[\]\x00-\x1f\x7f]/.test(ip)) {
		throw new Error(`Invalid agent host: ${ip}`);
	}
	if (!Number.isInteger(port) || port < 1 || port > 65535) {
		throw new Error(`Invalid agent port: ${port}`);
	}
	const isV6 = ip.includes(':');
	if (!isV6 && !HOSTNAME_RE.test(ip)) {
		throw new Error(`Invalid agent host: ${ip}`);
	}
	const host = isV6 ? `[${ip}]` : ip;
	try {
		return new URL(`http://${host}:${port}${pathname}`).toString();
	} catch {
		throw new Error(`Invalid agent host: ${ip}`);
	}
}

/** Record a heartbeat from a client agent. Returns false if the token is wrong. */
export function recordHeartbeat(id: string, token: string, agentVersion?: string): boolean {
	const client = getClient(id);
	if (!client) return false;
	if (!client.agentToken || !safeEqual(client.agentToken, token)) return false;
	const s = rt(id);
	s.lastHeartbeat = Date.now();
	s.reachable = true;
	s.everSeen = true;
	s.agentVersion = agentVersion ?? s.agentVersion;
	return true;
}

/** TCP reachability probe against the agent port (fallback when no heartbeat). */
function tcpProbe(host: string, port: number, timeoutMs = 1500): Promise<boolean> {
	return new Promise((resolve) => {
		if (!host || !Number.isInteger(port) || port < 1 || port > 65535) return resolve(false);
		const sock = new net.Socket();
		let done = false;
		const finish = (ok: boolean) => {
			if (done) return;
			done = true;
			sock.destroy();
			resolve(ok);
		};
		sock.setTimeout(timeoutMs);
		sock.once('connect', () => finish(true));
		sock.once('timeout', () => finish(false));
		sock.once('error', () => finish(false));
		sock.connect(port, host);
	});
}

export function statusOf(client: Client): ClientStatus {
	const s = rt(client.id);
	const fresh =
		s.lastHeartbeat !== null && Date.now() - s.lastHeartbeat < config.heartbeatTimeoutMs;
	const health = fresh || s.reachable ? 'online' : s.everSeen || s.probed ? 'offline' : 'unknown';
	return {
		id: client.id,
		health,
		lastHeartbeat: s.lastHeartbeat,
		agentVersion: s.agentVersion,
		reachable: s.reachable,
		lastShutdownAt: s.lastShutdownAt,
		lastWakeAt: s.lastWakeAt
	};
}

/** Refresh TCP reachability for all clients (called from the poller). */
export async function refreshReachability(): Promise<void> {
	const clients = getClients();
	await Promise.all(
		clients.map(async (c) => {
			const s = rt(c.id);
			const fresh =
				s.lastHeartbeat !== null && Date.now() - s.lastHeartbeat < config.heartbeatTimeoutMs;
			if (fresh) {
				s.reachable = true;
				return;
			}
			if (!c.ip) {
				s.reachable = false;
				return;
			}
			const ok = await tcpProbe(c.ip, c.agentPort);
			s.reachable = ok;
			s.probed = true;
			if (ok) s.everSeen = true;
		})
	);
}

export async function wake(client: Client): Promise<void> {
	await sendMagicPacket(client.mac, {
		address: client.broadcastAddr || '255.255.255.255',
		port: client.wolPort || 9
	});
	rt(client.id).lastWakeAt = Date.now();
	bus.log('info', `Sent Wake-on-LAN to ${client.name} (${client.mac})`);
}

export async function shutdown(client: Client): Promise<void> {
	if (!client.ip) throw new Error(`${client.name}: no IP configured`);
	if (!client.agentToken) throw new Error(`${client.name}: no agent token configured`);
	const url = buildAgentUrl(client.ip, client.agentPort, '/shutdown');
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 5000);
	try {
		const res = await fetch(url, {
			method: 'POST',
			headers: { authorization: `Bearer ${client.agentToken}` },
			signal: controller.signal
		});
		if (!res.ok) {
			const body = await res.text().catch(() => '');
			throw new Error(`agent returned ${res.status} ${body}`.trim());
		}
		await res.body?.cancel().catch(() => {});
		rt(client.id).lastShutdownAt = Date.now();
		bus.log('info', `Shutdown command accepted by ${client.name}`);
	} catch (err) {
		bus.log('error', `Shutdown of ${client.name} failed: ${(err as Error).message}`);
		throw err;
	} finally {
		clearTimeout(timer);
	}
}

export interface PingResult {
	ok: boolean;
	/** HTTP status from the agent, or null if we never got a response. */
	status: number | null;
	version: string | null;
	hostname: string | null;
	/** Round-trip time in ms. */
	latencyMs: number;
	/** Human-readable failure reason when ok is false. */
	error: string | null;
}

/**
 * Manually probe a client's agent over HTTP (`GET /status`) and update its
 * reachability. Unlike the passive heartbeat, this is an active check the user
 * can trigger from the dashboard to confirm the server can reach the machine
 * right now. Always resolves — failures come back as `ok: false`.
 */
export async function ping(client: Client): Promise<PingResult> {
	if (!client.ip) throw new Error(`${client.name}: no IP configured`);
	const url = buildAgentUrl(client.ip, client.agentPort, '/status');
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 4000);
	const started = Date.now();
	try {
		const res = await fetch(url, { signal: controller.signal });
		const latencyMs = Date.now() - started;
		const s = rt(client.id);
		s.probed = true;
		if (!res.ok) {
			await res.body?.cancel().catch(() => {});
			s.reachable = false;
			bus.log('warn', `Ping of ${client.name} returned HTTP ${res.status}`);
			return {
				ok: false,
				status: res.status,
				version: null,
				hostname: null,
				latencyMs,
				error: `HTTP ${res.status}`
			};
		}
		const body = (await res.json().catch(() => ({}))) as { version?: string; hostname?: string };
		s.reachable = true;
		s.everSeen = true;
		if (body.version) s.agentVersion = body.version;
		bus.log('info', `Ping of ${client.name} ok (${latencyMs}ms, agent ${body.version ?? '?'})`);
		return {
			ok: true,
			status: res.status,
			version: body.version ?? null,
			hostname: body.hostname ?? null,
			latencyMs,
			error: null
		};
	} catch (err) {
		const latencyMs = Date.now() - started;
		const s = rt(client.id);
		s.probed = true;
		s.reachable = false;
		const e = err as Error & { cause?: { code?: string } };
		// Node's fetch reports connection failures as a generic "fetch failed";
		// the real reason (ECONNREFUSED, EHOSTUNREACH, ...) is on err.cause.code.
		const reason = e.name === 'AbortError' ? 'timed out' : (e.cause?.code ?? e.message);
		bus.log('warn', `Ping of ${client.name} failed: ${reason}`);
		return { ok: false, status: null, version: null, hostname: null, latencyMs, error: reason };
	} finally {
		clearTimeout(timer);
	}
}
