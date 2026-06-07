import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getSettings, updateSettings } from '$lib/server/store';

export const GET: RequestHandler = () => json(getSettings());

export const PATCH: RequestHandler = async ({ request }) => {
	const body = await request.json().catch(() => ({}));
	const updated = await updateSettings(body);
	return json(updated);
};
