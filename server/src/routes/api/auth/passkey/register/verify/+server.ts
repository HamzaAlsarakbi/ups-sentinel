import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import type { RegistrationResponseJSON } from '@simplewebauthn/server';
import {
	SESSION_COOKIE,
	authEnabled,
	finishPasskeyRegistration,
	resolveRp
} from '$lib/server/auth';
import { config } from '$lib/server/config';

export const POST: RequestHandler = async ({ url, request, locals, cookies }) => {
	if (authEnabled() && !locals.authed) {
		throw error(401, 'unauthorized');
	}
	const body = (await request.json().catch(() => ({}))) as {
		challengeId?: string;
		response?: RegistrationResponseJSON;
		name?: string;
	};
	if (!body.challengeId || !body.response) {
		throw error(400, 'missing passkey attestation');
	}
	const rp = resolveRp(url, request.headers);
	const verified = await finishPasskeyRegistration(
		body.challengeId,
		body.response,
		rp,
		body.name
	).catch(() => null);
	if (!verified) throw error(400, 'passkey registration failed');

	cookies.set(SESSION_COOKIE, verified.token, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: config.cookieSecure,
		maxAge: 60 * 60 * 24 * 30
	});
	return json({
		ok: true,
		passkey: {
			id: verified.passkey.id,
			name: verified.passkey.name,
			createdAt: verified.passkey.createdAt
		}
	});
};
