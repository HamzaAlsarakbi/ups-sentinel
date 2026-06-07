import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { addClient, getClients } from '$lib/server/store';
import { statusOf } from '$lib/server/clients';

export const GET: RequestHandler = () => {
	const clients = getClients().map((c) => ({ ...c, status: statusOf(c) }));
	return json(clients);
};

export const POST: RequestHandler = async ({ request }) => {
	const body = await request.json().catch(() => ({}));
	if (!body.name || !body.mac) throw error(400, 'name and mac are required');
	const client = await addClient(body);
	return json(client, { status: 201 });
};
