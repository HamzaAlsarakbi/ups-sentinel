import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { SESSION_COOKIE, authEnabled, login } from '$lib/server/auth';

export const POST: RequestHandler = async ({ request, cookies, url }) => {
	if (!authEnabled()) return json({ ok: true });
	const body = await request.json().catch(() => ({}));
	const token = login(String(body.password ?? ''));
	if (!token) throw error(401, 'invalid password');
	cookies.set(SESSION_COOKIE, token, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		// SvelteKit defaults `secure` to true for any non-localhost host, which makes
		// browsers drop the cookie when the dashboard is served over plain HTTP on a
		// LAN (e.g. http://golem:3000) — login would silently bounce back to /login.
		// Only require Secure when the request itself is HTTPS.
		secure: url.protocol === 'https:',
		maxAge: 60 * 60 * 24 * 30
	});
	return json({ ok: true });
};
