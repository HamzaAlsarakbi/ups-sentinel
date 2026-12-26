import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getClient } from '$lib/server/store';
import { ping } from '$lib/server/clients';
import { publishState } from '$lib/server/ups';

export const POST: RequestHandler = async ({ params }) => {
	const client = getClient(params.id);
	if (!client) throw error(404, 'client not found');
	if (!client.ip) throw error(400, 'client has no IP address');
	// ping() always resolves — an unreachable agent comes back as { ok: false }.
	const result = await ping(client);
	publishState();
	return json(result);
};
