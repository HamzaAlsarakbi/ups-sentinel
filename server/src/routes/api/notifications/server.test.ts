import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { PublicNotificationState } from '$lib/types';

const VALID_DISCORD = 'https://discord.com/api/webhooks/123456789/abcdefghijklmnopqrstuvwxyz012345';
const VALID_TOKEN = '123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ012345';

const pubState: PublicNotificationState = {
	discord: {
		enabled: true,
		hasWebhookUrl: true,
		source: 'stored',
		status: { lastSentAt: null, lastOk: null, lastError: null, lastErrorAt: null }
	},
	telegram: {
		enabled: false,
		hasBotToken: false,
		tokenSource: 'none',
		chatId: '',
		chatIdSource: 'none',
		status: { lastSentAt: null, lastOk: null, lastError: null, lastErrorAt: null }
	},
	events: {
		powerLoss: true,
		lowBattery: true,
		faults: true,
		shutdowns: true,
		powerRestored: true
	},
	credentialsUnreadable: false
};

const h = vi.hoisted(() => ({
	getPublicNotificationState: vi.fn(),
	updateNotificationConfig: vi.fn(),
	updateSecrets: vi.fn(),
	publishState: vi.fn(),
	log: vi.fn()
}));

vi.mock('$lib/server/notifications', () => ({
	getPublicNotificationState: h.getPublicNotificationState
}));

vi.mock('$lib/server/store', async () => {
	const actual = await vi.importActual<typeof import('$lib/server/store')>('$lib/server/store');
	return {
		ValidationError: actual.ValidationError,
		updateNotificationConfig: h.updateNotificationConfig
	};
});

vi.mock('$lib/server/secrets', async () => {
	const actual = await vi.importActual<typeof import('$lib/server/secrets')>('$lib/server/secrets');
	return {
		validateDiscordWebhookUrl: actual.validateDiscordWebhookUrl,
		validateTelegramBotToken: actual.validateTelegramBotToken,
		validateTelegramChatId: actual.validateTelegramChatId,
		updateSecrets: h.updateSecrets
	};
});

vi.mock('$lib/server/ups', () => ({ publishState: h.publishState }));
vi.mock('$lib/server/events', () => ({ bus: { log: h.log } }));

import { GET, PATCH } from './+server';

function mkReq(body: unknown) {
	return {
		request: new Request('http://localhost/api/notifications', {
			method: 'PATCH',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(body)
		})
	} as unknown as Parameters<typeof PATCH>[0];
}

beforeEach(() => {
	vi.clearAllMocks();
	h.getPublicNotificationState.mockReturnValue(pubState);
	h.updateSecrets.mockResolvedValue(undefined);
	h.updateNotificationConfig.mockResolvedValue({});
});

describe('GET /api/notifications', () => {
	it('returns redacted PublicNotificationState', async () => {
		const res = await GET({} as Parameters<typeof GET>[0]);
		expect(res.status).toBe(200);
		await expect(res.json()).resolves.toEqual(pubState);
	});
});

describe('PATCH /api/notifications', () => {
	it('saves valid credentials and config, calls publishState(), and logs redacted message', async () => {
		const res = await PATCH(
			mkReq({
				discord: { enabled: true, webhookUrl: VALID_DISCORD },
				telegram: { enabled: true, botToken: VALID_TOKEN, chatId: '-100123456' },
				events: { powerLoss: false }
			})
		);
		expect(res.status).toBe(200);
		expect(h.updateSecrets).toHaveBeenCalledWith({
			discordWebhookUrl: VALID_DISCORD,
			telegramBotToken: VALID_TOKEN
		});
		expect(h.updateNotificationConfig).toHaveBeenCalledWith({
			discord: { enabled: true },
			telegram: { enabled: true, chatId: '-100123456' },
			events: { powerLoss: false }
		});
		expect(h.publishState).toHaveBeenCalledOnce();
		expect(h.log).toHaveBeenCalledWith('info', 'Notification settings updated');
		const text = await res.text();
		expect(text).not.toContain(VALID_DISCORD);
		expect(text).not.toContain(VALID_TOKEN);
	});

	it('preserves stored secrets when webhookUrl/botToken are omitted or blank', async () => {
		const res = await PATCH(
			mkReq({
				discord: { enabled: false, webhookUrl: '   ' },
				telegram: { botToken: '', chatId: '@ops_team' }
			})
		);
		expect(res.status).toBe(200);
		expect(h.updateSecrets).not.toHaveBeenCalled();
		expect(h.updateNotificationConfig).toHaveBeenCalledWith({
			discord: { enabled: false },
			telegram: { chatId: '@ops_team' }
		});
	});

	it('clears stored secrets when clearWebhookUrl / clearBotToken are true', async () => {
		const res = await PATCH(
			mkReq({
				discord: { clearWebhookUrl: true },
				telegram: { clearBotToken: true }
			})
		);
		expect(res.status).toBe(200);
		expect(h.updateSecrets).toHaveBeenCalledWith({
			discordWebhookUrl: null,
			telegramBotToken: null
		});
		expect(h.updateNotificationConfig).not.toHaveBeenCalled();
		expect(h.publishState).toHaveBeenCalledOnce();
	});

	it('rejects invalid payloads atomically with 400 before writing secrets or config', async () => {
		// Valid webhookUrl paired with invalid telegram chatId -> neither should be saved
		await expect(
			PATCH(
				mkReq({
					discord: { webhookUrl: VALID_DISCORD },
					telegram: { chatId: 'bad chat id!' }
				})
			)
		).rejects.toMatchObject({ status: 400 });
		expect(h.updateSecrets).not.toHaveBeenCalled();
		expect(h.updateNotificationConfig).not.toHaveBeenCalled();
		expect(h.publishState).not.toHaveBeenCalled();

		// Invalid Discord SSRF URL -> 400
		await expect(
			PATCH(mkReq({ discord: { webhookUrl: 'https://evil.com/api/webhooks/1/abc' } }))
		).rejects.toMatchObject({ status: 400 });

		// Invalid types -> 400
		await expect(PATCH(mkReq({ discord: 'bad' }))).rejects.toMatchObject({ status: 400 });
		await expect(PATCH(mkReq({ discord: { enabled: 'yes' } }))).rejects.toMatchObject({
			status: 400
		});
		await expect(PATCH(mkReq({ events: { faults: 123 } }))).rejects.toMatchObject({ status: 400 });
	});
});
