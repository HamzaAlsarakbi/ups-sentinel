import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getClient } from '$lib/server/store';
import { shutdown } from '$lib/server/clients';

export const POST: RequestHandler = async ({ params }) => {
	const client = getClient(params.id);
	if (!client) throw error(404, 'client not found');
	try {
		await shutdown(client);
		return json({ ok: true });
	} catch (err) {
		throw error(502, (err as Error).message);
	}
};
