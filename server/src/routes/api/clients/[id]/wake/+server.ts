import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getClient } from '$lib/server/store';
import { wake } from '$lib/server/clients';
import { publishState } from '$lib/server/ups';

export const POST: RequestHandler = async ({ params }) => {
	const client = getClient(params.id);
	if (!client) throw error(404, 'client not found');
	if (!client.mac) throw error(400, 'client has no MAC address');
	try {
		await wake(client);
		publishState();
		return json({ ok: true });
	} catch (err) {
		const msg = (err as Error).message;
		if (/Invalid MAC/i.test(msg)) throw error(400, msg);
		throw error(500, msg);
	}
};
