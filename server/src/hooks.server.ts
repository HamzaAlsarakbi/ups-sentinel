import { redirect, type Handle } from '@sveltejs/kit';
import { bootstrap } from '$lib/server/bootstrap';
import { SESSION_COOKIE, authEnabled, isValidSession } from '$lib/server/auth';

bootstrap();

// Paths reachable without a dashboard session. The machine-to-machine API
// endpoints enforce their own bearer-token auth inside the handler.
const PUBLIC_PREFIXES = ['/login', '/api/auth/login', '/api/ups/event', '/api/clients/heartbeat'];

export const handle: Handle = async ({ event, resolve }) => {
	const { pathname } = event.url;
	const session = event.cookies.get(SESSION_COOKIE);
	event.locals.authed = isValidSession(session);

	if (authEnabled() && !event.locals.authed) {
		const isPublic = PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + '/'));
		if (!isPublic) {
			if (pathname.startsWith('/api/')) {
				return new Response(JSON.stringify({ error: 'unauthorized' }), {
					status: 401,
					headers: { 'content-type': 'application/json' }
				});
			}
			throw redirect(303, `/login?redirect=${encodeURIComponent(pathname)}`);
		}
	}

	return resolve(event);
};
