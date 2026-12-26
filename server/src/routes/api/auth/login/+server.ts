import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	SESSION_COOKIE,
	authEnabled,
	login,
	checkLoginRateLimit,
	recordLoginFailure,
	clearLoginFailures
} from '$lib/server/auth';
import { config } from '$lib/server/config';
import { tryReadJsonObject } from '$lib/server/http';

export const POST: RequestHandler = async ({ request, cookies, getClientAddress }) => {
	if (!authEnabled()) return json({ ok: true });

	let ip = 'unknown';
	try {
		ip = getClientAddress?.() || 'unknown';
	} catch {
		/* adapter may not expose client address in tests or non-socket calls */
	}

	if (!checkLoginRateLimit(ip)) {
		throw error(429, 'too many failed login attempts, try again shortly');
	}

	const body = await tryReadJsonObject(request);
	const password = typeof body.password === 'string' ? body.password : '';
	const token = login(password);
	if (!token) {
		recordLoginFailure(ip);
		throw error(401, 'invalid password');
	}

	clearLoginFailures(ip);
	cookies.set(SESSION_COOKIE, token, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		// Driven by config, NOT url.protocol. Under adapter-node, url.protocol
		// defaults to "https:" even when the request actually arrived over plain
		// HTTP (no ORIGIN/PROTOCOL_HEADER configured), so a url.protocol check
		// always set Secure — and the browser then dropped the cookie on a LAN
		// over HTTP, bouncing the user straight back to /login. Default is
		// non-secure for the homelab-over-HTTP case; opt in with COOKIE_SECURE=true.
		secure: config.cookieSecure,
		maxAge: 60 * 60 * 24 * 30
	});
	return json({ ok: true });
};
