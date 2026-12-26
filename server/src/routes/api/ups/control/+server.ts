import { json, error, isHttpError } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { runControlCommand, setControlVariable } from '$lib/server/ups';
import { readJsonObject } from '$lib/server/http';

const CLIENT_ERR_RE = /not supported|not settable|capabilities are not available|Invalid NUT/i;

/**
 * POST body:
 *   { "command": "beeper.mute" }                  -> instant command
 *   { "variable": "ups.delay.shutdown", "value": "30" }  -> set RW variable
 */
export const POST: RequestHandler = async ({ request }) => {
	const body = await readJsonObject(request);
	try {
		if (typeof body.command === 'string' && body.command.length > 0) {
			await runControlCommand(body.command);
			return json({ ok: true });
		}
		if (typeof body.variable === 'string' && body.variable.length > 0) {
			if (body.value === undefined || body.value === null) {
				throw error(400, '"value" is required when setting a variable');
			}
			await setControlVariable(body.variable, String(body.value));
			return json({ ok: true });
		}
		throw error(400, 'provide "command" or "variable"+"value"');
	} catch (err) {
		if (isHttpError(err)) throw err;
		const msg = (err as Error).message;
		if (CLIENT_ERR_RE.test(msg)) throw error(400, msg);
		throw error(502, msg);
	}
};
