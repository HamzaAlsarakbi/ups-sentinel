import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { readJsonObject } from '$lib/server/http';
import { deletePushSubscriptionByEndpoint } from '$lib/server/store';
import { publishState } from '$lib/server/ups';

export const POST: RequestHandler = async ({ request }) => {
	const body = await readJsonObject(request);
	const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
	if (!endpoint) throw error(400, 'endpoint is required');

	const removed = await deletePushSubscriptionByEndpoint(endpoint);
	publishState();
	return json({ ok: true, removed });
};
