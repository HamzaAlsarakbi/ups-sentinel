import type { LayoutServerLoad } from './$types';
import { authEnabled } from '$lib/server/auth';

export const prerender = __DEMO_MODE__;

export const load: LayoutServerLoad = ({ locals }) => {
	if (__DEMO_MODE__) {
		return {
			authEnabled: false,
			authed: true
		};
	}

	return {
		authEnabled: authEnabled(),
		authed: locals.authed
	};
};
