import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import type { AuthenticationResponseJSON } from '@simplewebauthn/server';
import {
	SESSION_COOKIE,
	authEnabled,
	checkLoginRateLimit,
	clearLoginFailures,
	finishPasskeyLogin,
	recordLoginFailure,
	resolveRp
} from '$lib/server/auth';
import { config } from '$lib/server/config';
import { tryReadJsonObject } from '$lib/server/http';

function isPlainObject(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export const POST: RequestHandler = async ({ url, request, cookies, getClientAddress }) => {
	if (!authEnabled()) return json({ ok: true });

	let clientKey = 'unknown';
	try {
		clientKey = getClientAddress();
	} catch {
		/* test/mock fallback */
	}
	if (!checkLoginRateLimit(clientKey)) {
		throw error(429, 'too many login attempts, try again later');
	}

	const body = await tryReadJsonObject(request);
	const challengeId = typeof body.challengeId === 'string' ? body.challengeId : '';
	const response = isPlainObject(body.response)
		? (body.response as unknown as AuthenticationResponseJSON)
		: null;
	if (!challengeId || !response) {
		recordLoginFailure(clientKey);
		throw error(400, 'missing passkey assertion');
	}
	const rp = resolveRp(url, request.headers);
	const verified = await finishPasskeyLogin(challengeId, response, rp).catch(() => null);
	if (!verified) {
		recordLoginFailure(clientKey);
		throw error(401, 'passkey verification failed');
	}

	clearLoginFailures(clientKey);
	cookies.set(SESSION_COOKIE, verified.token, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: config.cookieSecure,
		maxAge: 60 * 60 * 24 * 30
	});
	return json({ ok: true });
};
