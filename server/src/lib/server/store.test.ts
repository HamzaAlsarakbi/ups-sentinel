import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

let tmpDir: string;
const createdDirs: string[] = [];

function mkTmpDir(): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-store-'));
	createdDirs.push(dir);
	return dir;
}

/** Fresh store module backed by an isolated temp data dir (clears the cache). */
async function freshStore() {
	vi.resetModules();
	tmpDir = mkTmpDir();
	vi.doMock('./config', () => ({ config: { dataDir: tmpDir } }));
	return import('./store');
}

beforeEach(() => {
	vi.resetModules();
});

afterEach(() => {
	vi.restoreAllMocks();
	for (const dir of createdDirs.splice(0)) {
		fs.rmSync(dir, { recursive: true, force: true });
	}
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
		tmpDir = mkTmpDir();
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

	it('validates addClient non-object, IPv6, overlong host, wolPort, shutdownOrder, shutdownDelaySec, and enabled', async () => {
		const { addClient, ValidationError } = await freshStore();

		await expect(addClient(null as unknown as { name: string })).rejects.toBeInstanceOf(
			ValidationError
		);
		await expect(addClient([] as unknown as { name: string })).rejects.toBeInstanceOf(
			ValidationError
		);

		const v6 = await addClient({ name: 'v6box', ip: '::1' });
		expect(v6.ip).toBe('::1');

		await expect(addClient({ name: 'badv6', ip: '::1::2' })).rejects.toBeInstanceOf(
			ValidationError
		);
		await expect(addClient({ name: 'toolong', ip: 'a'.repeat(254) })).rejects.toBeInstanceOf(
			ValidationError
		);
		await expect(addClient({ name: 'badwol', ip: '10.0.0.1', wolPort: 0 })).rejects.toBeInstanceOf(
			ValidationError
		);
		await expect(
			addClient({ name: 'badwol2', ip: '10.0.0.1', wolPort: 9.5 })
		).rejects.toBeInstanceOf(ValidationError);
		await expect(
			addClient({ name: 'badorder', ip: '10.0.0.1', shutdownOrder: 1.5 })
		).rejects.toBeInstanceOf(ValidationError);
		await expect(
			addClient({ name: 'badorder2', ip: '10.0.0.1', shutdownOrder: 2_000_000 })
		).rejects.toBeInstanceOf(ValidationError);
		await expect(
			addClient({ name: 'baddelay', ip: '10.0.0.1', shutdownDelaySec: 3601 })
		).rejects.toBeInstanceOf(ValidationError);
		await expect(
			addClient({ name: 'badenabled', ip: '10.0.0.1', enabled: 'true' as unknown as boolean })
		).rejects.toBeInstanceOf(ValidationError);
	});

	it('validates updateClient patches, strips unknown keys, and returns defensive copies', async () => {
		const { addClient, updateClient, getClient, getClients, getSettings, ValidationError } =
			await freshStore();
		const c = await addClient({ name: 'box', mac: '01:02:03:04:05:06', ip: '10.0.0.2' });

		await expect(updateClient(c.id, { mac: '', ip: '' })).rejects.toBeInstanceOf(ValidationError);
		await expect(updateClient(c.id, { broadcastAddr: 'bad host' })).rejects.toBeInstanceOf(
			ValidationError
		);
		await expect(
			updateClient(c.id, null as unknown as Record<string, unknown>)
		).rejects.toBeInstanceOf(ValidationError);

		const updated = await updateClient(c.id, {
			name: 'box-2',
			extraField: 'drop'
		} as Record<string, unknown>);
		expect(updated?.name).toBe('box-2');
		expect('extraField' in (updated ?? {})).toBe(false);

		// Defensive copies: mutating returned objects must not mutate store cache.
		const single = getClient(c.id)!;
		single.name = 'mutated';
		expect(getClient(c.id)?.name).toBe('box-2');

		const list = getClients();
		list[0].name = 'mutated-list';
		expect(getClients()[0].name).toBe('box-2');

		const settings = getSettings();
		settings.onBatteryGraceSec = 9999;
		expect(getSettings().onBatteryGraceSec).toBe(120);
	});

	it('recovers persistQueue after a write failure and cleans up leftover .tmp files', async () => {
		const fsp = await import('node:fs/promises');
		const { addClient, getClients } = await freshStore();

		const renameSpy = vi.spyOn(fsp.default, 'rename').mockRejectedValueOnce(new Error('ENOSPC'));

		await expect(addClient({ name: 'fail-once', ip: '10.0.0.10' })).rejects.toThrow('ENOSPC');
		expect(fs.readdirSync(tmpDir).filter((f) => f.endsWith('.tmp'))).toEqual([]);

		renameSpy.mockRestore();

		// Subsequent save succeeds even though the previous queued write rejected.
		await addClient({ name: 'after-recovery', ip: '10.0.0.11' });
		expect(getClients().some((c) => c.name === 'after-recovery')).toBe(true);
		expect(fs.existsSync(path.join(tmpDir, 'sentinel.json'))).toBe(true);
	});
});

describe('passkeys CRUD', () => {
	it('adds, reads, updates counter, and deletes passkeys', async () => {
		const { addPasskey, getPasskey, getPasskeys, updatePasskeyCounter, deletePasskey } =
			await freshStore();
		const pk = await addPasskey({
			id: 'cred-1',
			publicKey: 'abc123',
			counter: 0,
			transports: ['internal'],
			name: 'Touch ID',
			createdAt: 1700000000000
		});
		expect(pk.id).toBe('cred-1');
		expect(getPasskeys()).toHaveLength(1);
		expect(getPasskey('cred-1')?.name).toBe('Touch ID');
		expect(getPasskey('missing')).toBeUndefined();

		expect(await updatePasskeyCounter('cred-1', 5)).toBe(true);
		expect(getPasskey('cred-1')?.counter).toBe(5);
		expect(await updatePasskeyCounter('missing', 1)).toBe(false);

		expect(await deletePasskey('cred-1')).toBe(true);
		expect(getPasskeys()).toHaveLength(0);
		expect(await deletePasskey('cred-1')).toBe(false);
	});
});

describe('push settings, VAPID keys, and push subscriptions', () => {
	it('returns push defaults and migrates legacy sentinel.json without push fields', async () => {
		tmpDir = mkTmpDir();
		fs.writeFileSync(
			path.join(tmpDir, 'sentinel.json'),
			JSON.stringify({
				clients: [],
				settings: { autoShutdownEnabled: false, onBatteryGraceSec: 45 }
			})
		);
		vi.resetModules();
		vi.doMock('./config', () => ({ config: { dataDir: tmpDir } }));
		const { getSettings, getVapidKeys, getPushSubscriptions } = await import('./store');
		const s = getSettings();
		expect(s.autoShutdownEnabled).toBe(false);
		expect(s.onBatteryGraceSec).toBe(45);
		expect(s.push).toEqual({
			enabled: true,
			events: {
				onBattery: true,
				lowBattery: true,
				powerRestored: true,
				replaceBattery: true,
				upsUnreachable: true,
				shutdownTriggered: true
			}
		});
		expect(getVapidKeys()).toBeNull();
		expect(getPushSubscriptions()).toEqual([]);
	});

	it('deep-merges and validates settings.push while stripping unknown keys', async () => {
		const { updateSettings, getSettings, ValidationError } = await freshStore();

		const updated = await updateSettings({
			push: {
				enabled: false,
				events: { onBattery: false, extraEvent: true } as unknown as never,
				extraTop: 'drop'
			} as unknown as never
		});
		expect(updated.push.enabled).toBe(false);
		expect(updated.push.events.onBattery).toBe(false);
		expect(updated.push.events.lowBattery).toBe(true);
		expect('extraTop' in updated.push).toBe(false);
		expect('extraEvent' in updated.push.events).toBe(false);

		// Defensive copy check
		const copy = getSettings();
		copy.push.events.lowBattery = false;
		expect(getSettings().push.events.lowBattery).toBe(true);

		await expect(updateSettings({ push: 'nope' as unknown as never })).rejects.toBeInstanceOf(
			ValidationError
		);
		await expect(
			updateSettings({ push: { enabled: 'yes' } as unknown as never })
		).rejects.toBeInstanceOf(ValidationError);
		await expect(
			updateSettings({ push: { events: null } as unknown as never })
		).rejects.toBeInstanceOf(ValidationError);
		await expect(
			updateSettings({ push: { events: { onBattery: 1 } } as unknown as never })
		).rejects.toBeInstanceOf(ValidationError);
	});

	it('persists VAPID keys and push subscriptions with 0o600 permissions and reloads them', async () => {
		const { setVapidKeys, getVapidKeys, upsertPushSubscription } = await freshStore();

		await setVapidKeys({ publicKey: 'pub123', privateKey: 'priv456' });
		expect(getVapidKeys()).toEqual({ publicKey: 'pub123', privateKey: 'priv456' });

		const saved = await upsertPushSubscription({
			endpoint: 'https://web.push.apple.com/QBSomeEndpoint1',
			keys: { p256dh: 'p256dh-val', auth: 'auth-val' },
			label: '  iPhone  ',
			userAgent: 'Mozilla/5.0'
		});
		expect(saved.id).toMatch(/[0-9a-f-]{36}/);
		expect(saved.label).toBe('iPhone');
		expect(saved.lastSuccessAt).toBeNull();
		expect(saved.lastErrorAt).toBeNull();
		expect(saved.lastError).toBeNull();

		const file = path.join(tmpDir, 'sentinel.json');
		expect(fs.statSync(file).mode & 0o777).toBe(0o600);

		vi.resetModules();
		vi.doMock('./config', () => ({ config: { dataDir: tmpDir } }));
		const reloaded = await import('./store');
		expect(reloaded.getVapidKeys()).toEqual({ publicKey: 'pub123', privateKey: 'priv456' });
		expect(reloaded.getPushSubscriptions()).toHaveLength(1);
		expect(reloaded.getPushSubscriptions()[0].id).toBe(saved.id);
	});

	it('upserts by endpoint, enforces 50-device cap for new endpoints, records delivery, deletes, and redacts secrets', async () => {
		const {
			upsertPushSubscription,
			getPushSubscriptions,
			getPushSubscription,
			recordPushDelivery,
			deletePushSubscription,
			deletePushSubscriptionByEndpoint,
			sanitizePushSubscription,
			ValidationError
		} = await freshStore();

		const first = await upsertPushSubscription({
			endpoint: 'https://fcm.googleapis.com/fcm/send/abc123',
			keys: { p256dh: 'k1', auth: 'a1' },
			label: 'Chrome',
			userAgent: 'Chrome/120'
		});

		// Upsert same endpoint preserves id and createdAt, updates keys/label, clears lastError.
		await recordPushDelivery(first.id, { ok: false, error: 'HTTP 503' });
		expect(getPushSubscription(first.id)?.lastError).toBe('HTTP 503');
		expect(getPushSubscription(first.id)?.lastErrorAt).toBeTypeOf('number');

		const updated = await upsertPushSubscription({
			endpoint: 'https://fcm.googleapis.com/fcm/send/abc123',
			keys: { p256dh: 'k2', auth: 'a2' },
			label: 'Chrome Desktop',
			userAgent: 'Chrome/121'
		});
		expect(updated.id).toBe(first.id);
		expect(updated.createdAt).toBe(first.createdAt);
		expect(updated.keys).toEqual({ p256dh: 'k2', auth: 'a2' });
		expect(updated.label).toBe('Chrome Desktop');
		expect(updated.lastError).toBeNull();
		expect(getPushSubscriptions()).toHaveLength(1);

		await recordPushDelivery(first.id, { ok: true });
		const afterOk = getPushSubscription(first.id)!;
		expect(afterOk.lastSuccessAt).toBeTypeOf('number');
		expect(afterOk.lastError).toBeNull();

		// Sanitize redacts endpoint and keys, exposing only endpointHost and sha256 endpointHash
		const pub = sanitizePushSubscription(afterOk);
		expect(pub.endpointHost).toBe('fcm.googleapis.com');
		expect(pub.endpointHash).toMatch(/^[0-9a-f]{64}$/);
		expect('endpoint' in pub).toBe(false);
		expect('keys' in pub).toBe(false);
		expect('userAgent' in pub).toBe(false);

		// Fill up to 50 devices
		for (let i = 2; i <= 50; i++) {
			await upsertPushSubscription({
				endpoint: `https://fcm.googleapis.com/fcm/send/dev-${i}`,
				keys: { p256dh: 'k', auth: 'a' },
				label: `Dev ${i}`,
				userAgent: 'UA'
			});
		}
		expect(getPushSubscriptions()).toHaveLength(50);

		// 51st distinct endpoint is rejected
		await expect(
			upsertPushSubscription({
				endpoint: 'https://fcm.googleapis.com/fcm/send/dev-51',
				keys: { p256dh: 'k', auth: 'a' },
				label: 'Dev 51',
				userAgent: 'UA'
			})
		).rejects.toBeInstanceOf(ValidationError);

		// Updating an existing endpoint still works at cap
		const reup = await upsertPushSubscription({
			endpoint: 'https://fcm.googleapis.com/fcm/send/dev-50',
			keys: { p256dh: 'k-new', auth: 'a-new' },
			label: 'Dev 50 updated',
			userAgent: 'UA'
		});
		expect(reup.label).toBe('Dev 50 updated');

		// Delete by id and by endpoint
		expect(await deletePushSubscription(first.id)).toBe(true);
		expect(await deletePushSubscription('missing-id')).toBe(false);
		expect(
			await deletePushSubscriptionByEndpoint('https://fcm.googleapis.com/fcm/send/dev-50')
		).toBe(true);
		expect(
			await deletePushSubscriptionByEndpoint('https://fcm.googleapis.com/fcm/send/not-there')
		).toBe(false);
		expect(getPushSubscriptions()).toHaveLength(48);
	});
});

describe('notifications config', () => {
	it('returns defaults with all 5 events enabled and channels disabled when env is empty', async () => {
		const { getNotificationConfig } = await freshStore();
		expect(getNotificationConfig()).toEqual({
			discord: { enabled: false },
			telegram: { enabled: false, chatId: '' },
			events: {
				powerLoss: true,
				lowBattery: true,
				faults: true,
				shutdowns: true,
				powerRestored: true
			}
		});
	});

	it('enables channels by default from env when notifications block is absent, and prefers persisted booleans afterward', async () => {
		tmpDir = mkTmpDir();
		vi.resetModules();
		vi.doMock('./config', () => ({
			config: {
				dataDir: tmpDir,
				notifications: {
					discordWebhookUrl: 'https://discord.com/api/webhooks/1/abc',
					telegramBotToken: '12345:ABCDEFGHIJKLMNOPQRSTUVWX',
					telegramChatId: '-100123456'
				}
			}
		}));
		const s1 = await import('./store');
		expect(s1.getNotificationConfig().discord.enabled).toBe(true);
		expect(s1.getNotificationConfig().telegram.enabled).toBe(true);
		expect(s1.getNotificationConfig().telegram.chatId).toBe('');

		// Persist explicit false and reload — persisted booleans must win over env defaults
		await s1.updateNotificationConfig({
			discord: { enabled: false },
			telegram: { enabled: false, chatId: '@ops_room' },
			events: { powerRestored: false }
		});

		vi.resetModules();
		vi.doMock('./config', () => ({
			config: {
				dataDir: tmpDir,
				notifications: {
					discordWebhookUrl: 'https://discord.com/api/webhooks/1/abc',
					telegramBotToken: '12345:ABCDEFGHIJKLMNOPQRSTUVWX',
					telegramChatId: '-100123456'
				}
			}
		}));
		const s2 = await import('./store');
		const loaded = s2.getNotificationConfig();
		expect(loaded.discord.enabled).toBe(false);
		expect(loaded.telegram).toEqual({ enabled: false, chatId: '@ops_room' });
		expect(loaded.events.powerRestored).toBe(false);
		expect(loaded.events.powerLoss).toBe(true);
	});

	it('validates notification config patches and throws ValidationError on invalid fields or chatId', async () => {
		const { updateNotificationConfig, getNotificationConfig, ValidationError } = await freshStore();

		await expect(
			updateNotificationConfig(null as unknown as Record<string, unknown>)
		).rejects.toBeInstanceOf(ValidationError);
		await expect(
			updateNotificationConfig({ discord: 'bad' as unknown as { enabled: boolean } })
		).rejects.toBeInstanceOf(ValidationError);
		await expect(
			updateNotificationConfig({ discord: { enabled: 'yes' as unknown as boolean } })
		).rejects.toBeInstanceOf(ValidationError);
		await expect(
			updateNotificationConfig({ telegram: { chatId: 'invalid chat!' } })
		).rejects.toBeInstanceOf(ValidationError);
		await expect(updateNotificationConfig({ telegram: { chatId: '@ab' } })).rejects.toBeInstanceOf(
			ValidationError
		);
		await expect(
			updateNotificationConfig({ events: { powerLoss: 1 as unknown as boolean } })
		).rejects.toBeInstanceOf(ValidationError);

		// Valid chatId clears and updates, defensive copy check
		const u = await updateNotificationConfig({ telegram: { chatId: ' -1001234567 ' } });
		expect(u.telegram.chatId).toBe('-1001234567');
		u.telegram.chatId = 'mutated';
		expect(getNotificationConfig().telegram.chatId).toBe('-1001234567');

		const cleared = await updateNotificationConfig({ telegram: { chatId: '' } });
		expect(cleared.telegram.chatId).toBe('');
	});
});
