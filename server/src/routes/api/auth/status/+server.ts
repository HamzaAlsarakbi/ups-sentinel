import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { authEnabled, listPublicPasskeys } from '$lib/server/auth';

export const GET: RequestHandler = async ({ locals }) => {
	const enabled = authEnabled();
	const passkeys = listPublicPasskeys();
	return json({
		authEnabled: enabled,
		authed: locals.authed,
		passkeyCount: passkeys.length,
		passkeys: !enabled || locals.authed ? passkeys : []
	});
};
