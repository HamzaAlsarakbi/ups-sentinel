import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { authEnabled } from '$lib/server/auth';
import { deletePasskey } from '$lib/server/store';

export const DELETE: RequestHandler = async ({ params, locals }) => {
	if (authEnabled() && !locals.authed) {
		throw error(401, 'unauthorized');
	}
	const ok = await deletePasskey(params.id);
	if (!ok) throw error(404, 'passkey not found');
	return json({ ok: true });
};
