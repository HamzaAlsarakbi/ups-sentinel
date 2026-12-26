import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { authEnabled, beginPasskeyLogin, resolveRp } from '$lib/server/auth';

export const POST: RequestHandler = async ({ url, request }) => {
	if (!authEnabled()) throw error(400, 'no passkeys registered');
	const rp = resolveRp(url, request.headers);
	const result = await beginPasskeyLogin(rp);
	return json(result);
};
