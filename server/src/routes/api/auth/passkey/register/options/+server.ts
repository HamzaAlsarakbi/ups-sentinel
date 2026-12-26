import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { authEnabled, beginPasskeyRegistration, resolveRp } from '$lib/server/auth';

export const POST: RequestHandler = async ({ url, request, locals }) => {
	if (authEnabled() && !locals.authed) {
		throw error(401, 'unauthorized');
	}
	const rp = resolveRp(url, request.headers);
	const result = await beginPasskeyRegistration(rp);
	return json(result);
};
