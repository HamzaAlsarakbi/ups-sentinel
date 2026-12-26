import { error } from '@sveltejs/kit';

function isPlainObject(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Parse a request body as a plain JSON object, throwing HTTP 400 otherwise. */
export async function readJsonObject(request: Request): Promise<Record<string, unknown>> {
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		throw error(400, 'invalid JSON body');
	}
	if (!isPlainObject(body)) {
		throw error(400, 'JSON body must be an object');
	}
	return body;
}

/** Best-effort plain JSON object parse; returns `{}` on malformed or non-object bodies. */
export async function tryReadJsonObject(request: Request): Promise<Record<string, unknown>> {
	try {
		const body: unknown = await request.json();
		return isPlainObject(body) ? body : {};
	} catch {
		return {};
	}
}
