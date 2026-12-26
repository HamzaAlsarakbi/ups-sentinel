import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { checkApiToken } from '$lib/server/auth';
import { bus } from '$lib/server/events';
import { pollNow } from '$lib/server/ups';
import { observeNutEvent } from '$lib/server/notifications';
import { tryReadJsonObject } from '$lib/server/http';

function sanitizeLogText(value: unknown, maxLen: number): string {
	if (typeof value !== 'string') return '';
	return value
		.replace(/[\r\n\t]+/g, ' ')
		.replace(/\p{Cc}/gu, '')
		.trim()
		.slice(0, maxLen);
}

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
	const body = await tryReadJsonObject(request);
	const type = sanitizeLogText(body.type, 64) || 'UNKNOWN';
	const message = sanitizeLogText(body.message, 200);
	bus.log(
		'info',
		message ? `NUT event received: ${type} (${message})` : `NUT event received: ${type}`
	);
	await pollNow();
	observeNutEvent(type, message);
	return json({ ok: true });
};
