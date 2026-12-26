import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { readJsonObject } from '$lib/server/http';
import { validatePushEndpoint, validatePushKeys } from '$lib/server/webpush';
import { inferDeviceLabel } from '$lib/server/push';
import {
	sanitizePushSubscription,
	upsertPushSubscription,
	ValidationError
} from '$lib/server/store';
import { publishState } from '$lib/server/ups';

export const POST: RequestHandler = async ({ request }) => {
	const body = await readJsonObject(request);
	const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
	if (!validatePushEndpoint(endpoint)) {
		throw error(400, 'invalid push endpoint URL');
	}

	const keys = body.keys as { p256dh: string; auth: string } | undefined;
	if (!validatePushKeys(keys)) {
		throw error(400, 'invalid push subscription keys');
	}

	const ua = request.headers.get('user-agent') ?? '';
	const rawLabel = typeof body.label === 'string' ? body.label.trim() : '';
	const label = rawLabel || inferDeviceLabel(ua);

	try {
		const saved = await upsertPushSubscription({
			endpoint,
			keys: { p256dh: keys!.p256dh.trim(), auth: keys!.auth.trim() },
			label,
			userAgent: ua
		});
		publishState();
		return json({ subscription: sanitizePushSubscription(saved) }, { status: 201 });
	} catch (err) {
		if (err instanceof ValidationError) throw error(400, err.message);
		throw err;
	}
};
