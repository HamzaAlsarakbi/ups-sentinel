import { describe, it, expect, beforeEach, vi } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

let tmpDir: string;

/** Fresh store module backed by an isolated temp data dir (clears the cache). */
async function freshStore() {
	vi.resetModules();
	tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-store-'));
	vi.doMock('./config', () => ({ config: { dataDir: tmpDir } }));
	return import('./store');
}

beforeEach(() => {
	vi.resetModules();
});

describe('settings', () => {
	it('returns defaults when no file exists', async () => {
		const { getSettings } = await freshStore();
		const s = getSettings();
		expect(s.autoShutdownEnabled).toBe(true);
		expect(s.onBatteryGraceSec).toBe(120);
		expect(s.shutdownSelf).toBe(false);
	});

	it('merges and persists a settings patch', async () => {
		const { updateSettings, getSettings } = await freshStore();
		const updated = await updateSettings({ onBatteryGraceSec: 30, shutdownSelf: true });
		expect(updated.onBatteryGraceSec).toBe(30);
		expect(updated.shutdownSelf).toBe(true);
		expect(getSettings().onBatteryGraceSec).toBe(30);
		// Default keys we didn't touch survive.
		expect(getSettings().triggerOnLowBattery).toBe(true);
	});
});

describe('clients CRUD', () => {
	it('adds a client with an id and normalized defaults', async () => {
		const { addClient } = await freshStore();
		const c = await addClient({ name: '  Box  ', mac: ' aa:bb:cc:dd:ee:ff ' });
		expect(c.id).toMatch(/[0-9a-f-]{36}/);
		expect(c.name).toBe('Box'); // trimmed
		expect(c.agentPort).toBe(8765);
		expect(c.wolPort).toBe(9);
		expect(c.shutdownOrder).toBe(100);
		expect(c.enabled).toBe(true);
		expect(c.broadcastAddr).toBe('255.255.255.255');
	});

	it('gets a client by id and returns undefined for unknown ids', async () => {
		const { addClient, getClient } = await freshStore();
		const c = await addClient({ name: 'A', mac: '01:02:03:04:05:06' });
		expect(getClient(c.id)?.name).toBe('A');
		expect(getClient('missing')).toBeUndefined();
	});

	it('lists all clients', async () => {
		const { addClient, getClients } = await freshStore();
		await addClient({ name: 'A', mac: '01:02:03:04:05:06' });
		await addClient({ name: 'B', mac: '01:02:03:04:05:07' });
		expect(getClients()).toHaveLength(2);
	});

	it('updates a client and keeps its id', async () => {
		const { addClient, updateClient } = await freshStore();
		const c = await addClient({ name: 'A', mac: '01:02:03:04:05:06' });
		const updated = await updateClient(c.id, { name: 'A2', shutdownOrder: 5 });
		expect(updated?.id).toBe(c.id);
		expect(updated?.name).toBe('A2');
		expect(updated?.shutdownOrder).toBe(5);
	});

	it('returns undefined when updating an unknown client', async () => {
		const { updateClient } = await freshStore();
		expect(await updateClient('nope', { name: 'x' })).toBeUndefined();
	});

	it('deletes a client and reports success/failure', async () => {
		const { addClient, deleteClient, getClients } = await freshStore();
		const c = await addClient({ name: 'A', mac: '01:02:03:04:05:06' });
		expect(await deleteClient(c.id)).toBe(true);
		expect(getClients()).toHaveLength(0);
		expect(await deleteClient(c.id)).toBe(false);
	});
});

describe('persistence', () => {
	it('writes to disk so a fresh load sees the data', async () => {
		const { addClient } = await freshStore();
		await addClient({ name: 'Persisted', mac: '01:02:03:04:05:06' });
		const file = path.join(tmpDir, 'sentinel.json');
		expect(fs.existsSync(file)).toBe(true);

		// Re-import with the cache cleared but the same dir → loads from disk.
		vi.resetModules();
		vi.doMock('./config', () => ({ config: { dataDir: tmpDir } }));
		const { getClients } = await import('./store');
		expect(getClients()[0].name).toBe('Persisted');
	});

	it('falls back to defaults when the data file is corrupt', async () => {
		tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-store-'));
		fs.writeFileSync(path.join(tmpDir, 'sentinel.json'), '{ not valid json');
		vi.resetModules();
		vi.doMock('./config', () => ({ config: { dataDir: tmpDir } }));
		const { getClients, getSettings } = await import('./store');
		expect(getClients()).toEqual([]);
		expect(getSettings().autoShutdownEnabled).toBe(true);
	});
});
