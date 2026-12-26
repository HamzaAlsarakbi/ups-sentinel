import { redirect, type Handle } from '@sveltejs/kit';
import { isDemoMode } from '$lib/demo/flag';
import { bootstrap } from '$lib/server/bootstrap';
import { SESSION_COOKIE, authEnabled, isValidSession } from '$lib/server/auth';

if (!isDemoMode()) bootstrap();

// Paths reachable without a dashboard session. Passkey endpoints self-enforce
// registration guards; machine-to-machine endpoints self-enforce auth; PWA
// static assets must stay public so iOS Home Screen fetches never redirect.
const PUBLIC_PREFIXES = [
	'/login',
	'/api/auth/passkey',
	'/api/auth/status',
	'/api/ups/event',
	'/api/clients/heartbeat',
	'/manifest.webmanifest',
	'/sw.js',
	'/icons'
];

export const DEMO_FRAME_ANCESTORS_CSP =
	"frame-ancestors 'self' https://hamzaalsarakbi.com https://www.hamzaalsarakbi.com http://localhost:* http://127.0.0.1:*";

function setSecurityHeaders(res: Response, demo = false): Response {
	if (
		res &&
		typeof res === 'object' &&
		'headers' in res &&
		typeof res.headers?.set === 'function'
	) {
		res.headers.set('X-Content-Type-Options', 'nosniff');
		if (demo) {
			res.headers.delete('X-Frame-Options');
			res.headers.set('Content-Security-Policy', DEMO_FRAME_ANCESTORS_CSP);
		} else {
			res.headers.set('X-Frame-Options', 'DENY');
		}
		res.headers.set('Referrer-Policy', 'same-origin');
	}
	return res;
}

export const handle: Handle = async ({ event, resolve }) => {
	if (isDemoMode()) {
		event.locals.authed = true;
		return setSecurityHeaders(await resolve(event), true);
	}

	const { pathname } = event.url;
	const session = event.cookies.get(SESSION_COOKIE);
	event.locals.authed = isValidSession(session);

	if (authEnabled() && !event.locals.authed) {
		const isPublic = PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + '/'));
		if (!isPublic) {
			if (pathname.startsWith('/api/')) {
				return setSecurityHeaders(
					new Response(JSON.stringify({ error: 'unauthorized' }), {
						status: 401,
						headers: { 'content-type': 'application/json' }
					})
				);
			}
			throw redirect(303, `/login?redirect=${encodeURIComponent(pathname)}`);
		}
	}

	const res = await resolve(event);
	return setSecurityHeaders(res);
};
