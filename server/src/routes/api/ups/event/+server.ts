import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { checkApiToken } from '$lib/server/auth';
import { bus } from '$lib/server/events';
import { pollNow } from '$lib/server/ups';

/**
 * Ingress for NUT's upsmon NOTIFYCMD hook. Body: { "type": "ONBATT" | "LOWBATT" | ... }.
 * Authenticated with the SENTINEL_API_TOKEN bearer token. This just forces an
 * immediate poll so the policy engine reacts with low latency; the poller remains
 * the source of truth.
 */
export const POST: RequestHandler = async ({ request }) => {
	if (!checkApiToken(request.headers.get('authorization'))) {
		throw error(401, 'invalid api token');
	}
	const body = await request.json().catch(() => ({}));
	const type = typeof body.type === 'string' ? body.type : 'UNKNOWN';
	bus.log('info', `NUT event received: ${type}`);
	await pollNow();
	return json({ ok: true });
};
