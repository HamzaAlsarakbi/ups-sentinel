import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	deleteClient,
	updateClient,
	sanitizeClient,
	ValidationError
} from '$lib/server/store';
import { removeClientStatus } from '$lib/server/clients';
import { publishState } from '$lib/server/ups';
import { readJsonObject } from '$lib/server/http';
import type { Client } from '$lib/types';

export const PATCH: RequestHandler = async ({ params, request }) => {
	const body = await readJsonObject(request);
	const patch = { ...body };
	// Preserve the stored agentToken when omitted or blank (UI sends blank unless rotating).
	if (patch.agentToken === undefined || patch.agentToken === '') {
		delete patch.agentToken;
	}
	try {
		const updated = await updateClient(params.id, patch as Partial<Client>);
		if (!updated) throw error(404, 'client not found');
		publishState();
		return json(sanitizeClient(updated));
	} catch (err) {
		if (err instanceof ValidationError) throw error(400, err.message);
		throw err;
	}
};

export const DELETE: RequestHandler = async ({ params }) => {
	const ok = await deleteClient(params.id);
	if (!ok) throw error(404, 'client not found');
	removeClientStatus(params.id);
	publishState();
	return json({ ok: true });
};
