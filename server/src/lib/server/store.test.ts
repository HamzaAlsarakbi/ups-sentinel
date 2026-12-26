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

	it('falls back to defaults when the data file is corrupt and backs it up', async () => {
		const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
		tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-store-'));
		fs.writeFileSync(path.join(tmpDir, 'sentinel.json'), '{ not valid json');
		vi.resetModules();
		vi.doMock('./config', () => ({ config: { dataDir: tmpDir } }));
		const { getClients, getSettings } = await import('./store');
		expect(getClients()).toEqual([]);
		expect(getSettings().autoShutdownEnabled).toBe(true);
		const files = fs.readdirSync(tmpDir);
		expect(files.some((f) => f.startsWith('sentinel.json.corrupt.'))).toBe(true);
		errSpy.mockRestore();
	});

	it('writes sentinel.json with 0o600 permissions and serializes concurrent saves', async () => {
		const { addClient, getClients } = await freshStore();
		await Promise.all([
			addClient({ name: 'C1', mac: '01:02:03:04:05:01' }),
			addClient({ name: 'C2', mac: '01:02:03:04:05:02' }),
			addClient({ name: 'C3', mac: '01:02:03:04:05:03' }),
			addClient({ name: 'C4', mac: '01:02:03:04:05:04' })
		]);
		expect(getClients()).toHaveLength(4);
		const file = path.join(tmpDir, 'sentinel.json');
		const mode = fs.statSync(file).mode & 0o777;
		expect(mode).toBe(0o600);
		const leftoverTmp = fs.readdirSync(tmpDir).filter((f) => f.endsWith('.tmp'));
		expect(leftoverTmp).toEqual([]);
	});
});

describe('validation and sanitization', () => {
	it('throws ValidationError on invalid settings and strips unknown keys', async () => {
		const { updateSettings, ValidationError } = await freshStore();
		await expect(updateSettings({ onBatteryGraceSec: -1 })).rejects.toBeInstanceOf(ValidationError);
		await expect(updateSettings({ runtimeThresholdSec: -5 })).rejects.toBeInstanceOf(
			ValidationError
		);
		await expect(updateSettings({ chargeThresholdPct: 101 })).rejects.toBeInstanceOf(
			ValidationError
		);
		await expect(
			updateSettings({ autoShutdownEnabled: 'yes' as unknown as boolean })
		).rejects.toBeInstanceOf(ValidationError);
		await expect(updateSettings({ onBatteryGraceSec: Number.NaN })).rejects.toBeInstanceOf(
			ValidationError
		);
		await expect(updateSettings(null as unknown as Record<string, unknown>)).rejects.toBeInstanceOf(
			ValidationError
		);
		await expect(updateSettings([] as unknown as Record<string, unknown>)).rejects.toBeInstanceOf(
			ValidationError
		);

		const updated = await updateSettings({
			onBatteryGraceSec: 60,
			extraKey: 'drop-me'
		} as Record<string, unknown>);
		expect(updated.onBatteryGraceSec).toBe(60);
		expect('extraKey' in updated).toBe(false);
	});

	it('throws ValidationError on invalid clients and allows IP-only clients with empty MAC', async () => {
		const { addClient, ValidationError, sanitizeClient } = await freshStore();
		await expect(addClient({ name: '   ', mac: '01:02:03:04:05:06' })).rejects.toBeInstanceOf(
			ValidationError
		);
		await expect(addClient({ name: 'NoAddr', mac: '', ip: '' })).rejects.toBeInstanceOf(
			ValidationError
		);
		await expect(addClient({ name: 'BadMac', mac: 'not-a-mac' })).rejects.toBeInstanceOf(
			ValidationError
		);
		await expect(
			addClient({ name: 'BadIp1', mac: '', ip: '10.0.0.1/path' })
		).rejects.toBeInstanceOf(ValidationError);
		await expect(
			addClient({ name: 'BadIp2', mac: '', ip: 'user@10.0.0.1' })
		).rejects.toBeInstanceOf(ValidationError);
		await expect(
			addClient({ name: 'BadIp3', mac: '', ip: '10.0.0.1 extra' })
		).rejects.toBeInstanceOf(ValidationError);
		await expect(
			addClient({ name: 'BadPort', mac: '', ip: '10.0.0.1', agentPort: 70000 })
		).rejects.toBeInstanceOf(ValidationError);
		await expect(
			addClient({ name: 'BadDelay', mac: '', ip: '10.0.0.1', shutdownDelaySec: -1 })
		).rejects.toBeInstanceOf(ValidationError);

		const pi = await addClient({
			name: 'pi-hole',
			mac: '',
			ip: '192.168.1.40',
			agentToken: 'secret'
		});
		expect(pi.mac).toBe('');
		expect(pi.ip).toBe('192.168.1.40');

		const pub = sanitizeClient(pi);
		expect('agentToken' in pub).toBe(false);
		expect(pub.hasAgentToken).toBe(true);
	});
});
