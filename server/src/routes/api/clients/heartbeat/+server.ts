import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { recordHeartbeat } from '$lib/server/clients';
import { publishState } from '$lib/server/ups';
import { readJsonObject } from '$lib/server/http';

/**
 * Called periodically by the client agent.
 * Body: { "id": "<client id>", "token": "<agent token>", "version": "<agent version>" }
 * Auth is per-client: the token must match the registered client's agentToken.
 */
export const POST: RequestHandler = async ({ request }) => {
	const body = await readJsonObject(request);
	if (typeof body.id !== 'string' || !body.id || typeof body.token !== 'string' || !body.token) {
		throw error(400, 'id and token strings are required');
	}
	let version: string | undefined;
	if (body.version !== undefined) {
		if (typeof body.version !== 'string' || body.version.length > 64) {
			throw error(400, 'version must be a string up to 64 characters');
		}
		version = body.version;
	}
	const ok = recordHeartbeat(body.id, body.token, version);
	if (!ok) throw error(401, 'invalid client id or token');
	publishState();
	return json({ ok: true });
};
