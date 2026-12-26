import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { deletePushSubscription } from '$lib/server/store';
import { publishState } from '$lib/server/ups';

export const DELETE: RequestHandler = async ({ params }) => {
	const removed = await deletePushSubscription(params.id);
	if (!removed) throw error(404, 'push subscription not found');
	publishState();
	return json({ ok: true });
};
