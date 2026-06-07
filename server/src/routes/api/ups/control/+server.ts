import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { runControlCommand, setControlVariable } from '$lib/server/ups';

/**
 * POST body:
 *   { "command": "beeper.mute" }                  -> instant command
 *   { "variable": "ups.delay.shutdown", "value": "30" }  -> set RW variable
 */
export const POST: RequestHandler = async ({ request }) => {
	const body = await request.json().catch(() => ({}));
	try {
		if (typeof body.command === 'string') {
			await runControlCommand(body.command);
			return json({ ok: true });
		}
		if (typeof body.variable === 'string') {
			await setControlVariable(body.variable, String(body.value ?? ''));
			return json({ ok: true });
		}
		throw error(400, 'provide "command" or "variable"+"value"');
	} catch (err) {
		throw error(500, (err as Error).message);
	}
};
