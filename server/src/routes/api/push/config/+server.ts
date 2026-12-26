import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { ensureVapidKeys, getPushPublicState } from '$lib/server/push';

export const GET: RequestHandler = async () => {
	await ensureVapidKeys();
	return json(getPushPublicState());
};
