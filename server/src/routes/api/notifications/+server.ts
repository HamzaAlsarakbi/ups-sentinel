import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { readJsonObject } from '$lib/server/http';
import { getPublicNotificationState } from '$lib/server/notifications';
import {
	updateSecrets,
	validateDiscordWebhookUrl,
	validateTelegramBotToken,
	validateTelegramChatId,
	type SecretPatch
} from '$lib/server/secrets';
import {
	updateNotificationConfig,
	ValidationError,
	type NotificationConfigPatch
} from '$lib/server/store';
import { publishState } from '$lib/server/ups';
import { bus } from '$lib/server/events';
import type { NotificationEventsConfig } from '$lib/types';

function isPlainObject(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

const EVENT_KEYS: Array<keyof NotificationEventsConfig> = [
	'powerLoss',
	'lowBattery',
	'faults',
	'shutdowns',
	'powerRestored'
];

export const GET: RequestHandler = async () => {
	return json(getPublicNotificationState());
};

export const PATCH: RequestHandler = async ({ request }) => {
	const body = await readJsonObject(request);

	const secretPatch: SecretPatch = {};
	const configPatch: NotificationConfigPatch = {};
	let hasSecretChange = false;
	let hasConfigChange = false;

	try {
		if (body.discord !== undefined) {
			if (!isPlainObject(body.discord)) {
				throw new ValidationError('discord must be an object');
			}
			const d = body.discord;
			if (d.enabled !== undefined) {
				if (typeof d.enabled !== 'boolean') {
					throw new ValidationError('discord.enabled must be a boolean');
				}
				configPatch.discord = { enabled: d.enabled };
				hasConfigChange = true;
			}
			if (d.clearWebhookUrl !== undefined && typeof d.clearWebhookUrl !== 'boolean') {
				throw new ValidationError('discord.clearWebhookUrl must be a boolean');
			}
			if (d.webhookUrl !== undefined && typeof d.webhookUrl !== 'string') {
				throw new ValidationError('discord.webhookUrl must be a string');
			}
			const trimmedUrl = typeof d.webhookUrl === 'string' ? d.webhookUrl.trim() : '';
			if (d.clearWebhookUrl === true) {
				secretPatch.discordWebhookUrl = null;
				hasSecretChange = true;
			} else if (trimmedUrl !== '') {
				secretPatch.discordWebhookUrl = validateDiscordWebhookUrl(trimmedUrl);
				hasSecretChange = true;
			}
		}

		if (body.telegram !== undefined) {
			if (!isPlainObject(body.telegram)) {
				throw new ValidationError('telegram must be an object');
			}
			const t = body.telegram;
			const tgCfg: { enabled?: boolean; chatId?: string } = {};
			if (t.enabled !== undefined) {
				if (typeof t.enabled !== 'boolean') {
					throw new ValidationError('telegram.enabled must be a boolean');
				}
				tgCfg.enabled = t.enabled;
			}
			if (t.chatId !== undefined) {
				tgCfg.chatId = validateTelegramChatId(t.chatId as string);
			}
			if (Object.keys(tgCfg).length > 0) {
				configPatch.telegram = tgCfg;
				hasConfigChange = true;
			}
			if (t.clearBotToken !== undefined && typeof t.clearBotToken !== 'boolean') {
				throw new ValidationError('telegram.clearBotToken must be a boolean');
			}
			if (t.botToken !== undefined && typeof t.botToken !== 'string') {
				throw new ValidationError('telegram.botToken must be a string');
			}
			const trimmedTok = typeof t.botToken === 'string' ? t.botToken.trim() : '';
			if (t.clearBotToken === true) {
				secretPatch.telegramBotToken = null;
				hasSecretChange = true;
			} else if (trimmedTok !== '') {
				secretPatch.telegramBotToken = validateTelegramBotToken(trimmedTok);
				hasSecretChange = true;
			}
		}

		if (body.events !== undefined) {
			if (!isPlainObject(body.events)) {
				throw new ValidationError('events must be an object');
			}
			const evCfg: Partial<NotificationEventsConfig> = {};
			for (const key of EVENT_KEYS) {
				if (body.events[key] !== undefined) {
					if (typeof body.events[key] !== 'boolean') {
						throw new ValidationError(`events.${key} must be a boolean`);
					}
					evCfg[key] = body.events[key] as boolean;
				}
			}
			if (Object.keys(evCfg).length > 0) {
				configPatch.events = evCfg;
				hasConfigChange = true;
			}
		}

		if (hasSecretChange) {
			await updateSecrets(secretPatch);
		}
		if (hasConfigChange) {
			await updateNotificationConfig(configPatch);
		}
	} catch (err) {
		if (err instanceof ValidationError) {
			throw error(400, err.message);
		}
		throw err;
	}

	publishState();
	bus.log('info', 'Notification settings updated');
	return json(getPublicNotificationState());
};
