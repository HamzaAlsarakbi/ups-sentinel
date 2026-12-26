import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	addClient,
	getClients,
	sanitizeClient,
	ValidationError,
	type ClientInput
} from '$lib/server/store';
import { statusOf } from '$lib/server/clients';
import { publishState } from '$lib/server/ups';
import { readJsonObject } from '$lib/server/http';

export const GET: RequestHandler = () => {
	const clients = getClients().map((c) => ({ ...sanitizeClient(c), status: statusOf(c) }));
	return json(clients);
};

export const POST: RequestHandler = async ({ request }) => {
	const body = await readJsonObject(request);
	try {
		const client = await addClient(body as unknown as ClientInput);
		publishState();
		return json(sanitizeClient(client), { status: 201 });
	} catch (err) {
		if (err instanceof ValidationError) throw error(400, err.message);
		throw err;
	}
};
