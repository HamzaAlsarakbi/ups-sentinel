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
import { tryReadJsonObject } from '$lib/server/http';

function isPlainObject(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export const POST: RequestHandler = async ({ url, request, locals, cookies }) => {
	if (authEnabled() && !locals.authed) {
		throw error(401, 'unauthorized');
	}
	const body = await tryReadJsonObject(request);
	const challengeId = typeof body.challengeId === 'string' ? body.challengeId : '';
	const response = isPlainObject(body.response)
		? (body.response as unknown as RegistrationResponseJSON)
		: null;
	const name = typeof body.name === 'string' ? body.name : undefined;
	if (!challengeId || !response) {
		throw error(400, 'missing passkey attestation');
	}
	const rp = resolveRp(url, request.headers);
	const verified = await finishPasskeyRegistration(challengeId, response, rp, name).catch(
		() => null
	);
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
