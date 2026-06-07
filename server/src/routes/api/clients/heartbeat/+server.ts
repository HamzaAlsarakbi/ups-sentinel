import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { recordHeartbeat } from '$lib/server/clients';

/**
 * Called periodically by the client agent.
 * Body: { "id": "<client id>", "token": "<agent token>", "version": "<agent version>" }
 * Auth is per-client: the token must match the registered client's agentToken.
 */
export const POST: RequestHandler = async ({ request }) => {
	const body = await request.json().catch(() => ({}));
	if (!body.id || !body.token) throw error(400, 'id and token required');
	const ok = recordHeartbeat(body.id, body.token, body.version);
	if (!ok) throw error(401, 'invalid client id or token');
	return json({ ok: true });
};
