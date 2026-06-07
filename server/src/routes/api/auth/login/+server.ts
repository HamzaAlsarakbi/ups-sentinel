import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { SESSION_COOKIE, authEnabled, login } from '$lib/server/auth';

export const POST: RequestHandler = async ({ request, cookies }) => {
	if (!authEnabled()) return json({ ok: true });
	const body = await request.json().catch(() => ({}));
	const token = login(String(body.password ?? ''));
	if (!token) throw error(401, 'invalid password');
	cookies.set(SESSION_COOKIE, token, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		maxAge: 60 * 60 * 24 * 30
	});
	return json({ ok: true });
};
