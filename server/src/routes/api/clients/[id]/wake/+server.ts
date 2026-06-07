import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getClient } from '$lib/server/store';
import { wake } from '$lib/server/clients';

export const POST: RequestHandler = async ({ params }) => {
	const client = getClient(params.id);
	if (!client) throw error(404, 'client not found');
	if (!client.mac) throw error(400, 'client has no MAC address');
	try {
		await wake(client);
		return json({ ok: true });
	} catch (err) {
		throw error(500, (err as Error).message);
	}
};
