import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config';
import type { Client, Settings } from '$lib/types';

interface StoreData {
	clients: Client[];
	settings: Settings;
}

const DEFAULT_SETTINGS: Settings = {
	autoShutdownEnabled: true,
	onBatteryGraceSec: 120,
	triggerOnLowBattery: true,
	chargeThresholdPct: 0,
	runtimeThresholdSec: 300,
	shutdownSelf: false
};

function dataFile(): string {
	return path.join(config.dataDir, 'sentinel.json');
}

let cache: StoreData | null = null;

function load(): StoreData {
	if (cache) return cache;
	try {
		const raw = fs.readFileSync(dataFile(), 'utf8');
		const parsed = JSON.parse(raw) as Partial<StoreData>;
		cache = {
			clients: parsed.clients ?? [],
			settings: { ...DEFAULT_SETTINGS, ...(parsed.settings ?? {}) }
		};
	} catch {
		cache = { clients: [], settings: { ...DEFAULT_SETTINGS } };
	}
	return cache;
}

async function persist(): Promise<void> {
	const data = load();
	await fsp.mkdir(config.dataDir, { recursive: true });
	const tmp = dataFile() + '.tmp';
	await fsp.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
	await fsp.rename(tmp, dataFile());
}

export function getSettings(): Settings {
	return { ...load().settings };
}

export async function updateSettings(patch: Partial<Settings>): Promise<Settings> {
	const data = load();
	data.settings = { ...data.settings, ...patch };
	await persist();
	return { ...data.settings };
}

export function getClients(): Client[] {
	return load().clients.map((c) => ({ ...c }));
}

export function getClient(id: string): Client | undefined {
	const c = load().clients.find((x) => x.id === id);
	return c ? { ...c } : undefined;
}

type ClientInput = Partial<Omit<Client, 'id'>> & { name: string; mac: string };

function normalize(input: Partial<Client>): Omit<Client, 'id'> {
	return {
		name: (input.name ?? '').trim(),
		mac: (input.mac ?? '').trim(),
		ip: (input.ip ?? '').trim(),
		agentPort: input.agentPort ?? 8765,
		agentToken: input.agentToken ?? '',
		broadcastAddr: (input.broadcastAddr ?? '255.255.255.255').trim(),
		wolPort: input.wolPort ?? 9,
		shutdownOrder: input.shutdownOrder ?? 100,
		shutdownDelaySec: input.shutdownDelaySec ?? 5,
		enabled: input.enabled ?? true,
		os: (input.os ?? 'linux').trim(),
		notes: (input.notes ?? '').trim()
	};
}

export async function addClient(input: ClientInput): Promise<Client> {
	const data = load();
	const client: Client = { id: crypto.randomUUID(), ...normalize(input) };
	data.clients.push(client);
	await persist();
	return { ...client };
}

export async function updateClient(
	id: string,
	patch: Partial<Client>
): Promise<Client | undefined> {
	const data = load();
	const idx = data.clients.findIndex((c) => c.id === id);
	if (idx === -1) return undefined;
	const merged = { ...data.clients[idx], ...patch, id };
	data.clients[idx] = { id, ...normalize(merged) };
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
