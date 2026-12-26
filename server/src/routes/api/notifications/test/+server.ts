import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { tryReadJsonObject } from '$lib/server/http';
import { sendTestAlert } from '$lib/server/notifications';
import { ValidationError } from '$lib/server/store';
import type { NotificationChannel } from '$lib/types';

export const POST: RequestHandler = async ({ request }) => {
	const body = await tryReadJsonObject(request);
	const rawChannel = body.channel ?? 'all';
	if (rawChannel !== 'discord' && rawChannel !== 'telegram' && rawChannel !== 'all') {
		throw error(400, 'channel must be discord, telegram, or all');
	}

	try {
		const res = await sendTestAlert(rawChannel as NotificationChannel | 'all');
		return json(res);
	} catch (err) {
		if (err instanceof ValidationError) {
			throw error(400, err.message);
		}
		throw err;
	}
};
