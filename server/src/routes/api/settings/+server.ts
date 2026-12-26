import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getSettings, updateSettings, ValidationError } from '$lib/server/store';
import { publishState } from '$lib/server/ups';
import { readJsonObject } from '$lib/server/http';
import type { Settings } from '$lib/types';

export const GET: RequestHandler = () => json(getSettings());

export const PATCH: RequestHandler = async ({ request }) => {
	const body = await readJsonObject(request);
	try {
		const updated = await updateSettings(body as Partial<Settings>);
		publishState();
		return json(updated);
	} catch (err) {
		if (err instanceof ValidationError) throw error(400, err.message);
		throw err;
	}
};
