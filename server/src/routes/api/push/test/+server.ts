import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { tryReadJsonObject } from '$lib/server/http';
import { ensureVapidKeys, sendTestNotification } from '$lib/server/push';
import { getPushSubscription, getPushSubscriptions } from '$lib/server/store';

export const POST: RequestHandler = async ({ request }) => {
	const body = await tryReadJsonObject(request);
	let id: string | undefined;
	if (body.id !== undefined) {
		if (typeof body.id !== 'string' || !body.id.trim()) {
			throw error(400, 'id must be a non-empty string');
		}
		id = body.id.trim();
	}

	const vapid = await ensureVapidKeys();
	if (!vapid.configured) {
		throw error(400, vapid.error || 'Push notifications are not configured');
	}

	if (id) {
		if (!getPushSubscription(id)) {
			throw error(404, 'push subscription not found');
		}
	} else if (getPushSubscriptions().length === 0) {
		throw error(400, 'No push subscriptions registered');
	}

	const summary = await sendTestNotification(id);
	return json({ ok: summary.sent > 0, ...summary });
};
