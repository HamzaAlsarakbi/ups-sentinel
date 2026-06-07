import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { deleteClient, updateClient } from '$lib/server/store';

export const PATCH: RequestHandler = async ({ params, request }) => {
	const body = await request.json().catch(() => ({}));
	const updated = await updateClient(params.id, body);
	if (!updated) throw error(404, 'client not found');
	return json(updated);
};

export const DELETE: RequestHandler = async ({ params }) => {
	const ok = await deleteClient(params.id);
	if (!ok) throw error(404, 'client not found');
	return json({ ok: true });
};
