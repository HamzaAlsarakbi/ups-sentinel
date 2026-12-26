import { describe, it, expect } from 'vitest';
import { readJsonObject, tryReadJsonObject } from './http';

function mkReq(body: unknown, failJson = false): Request {
	return {
		json: failJson ? async () => Promise.reject(new SyntaxError('bad json')) : async () => body
	} as unknown as Request;
}

describe('readJsonObject', () => {
	it('returns plain JSON objects unchanged', async () => {
		await expect(readJsonObject(mkReq({ a: 1, nested: { b: true } }))).resolves.toEqual({
			a: 1,
			nested: { b: true }
		});
	});

	it('throws 400 on malformed JSON', async () => {
		await expect(readJsonObject(mkReq(null, true))).rejects.toMatchObject({
			status: 400,
			body: { message: 'invalid JSON body' }
		});
	});

	it.each([null, [1, 2], 'text', 42, true, false])(
		'throws 400 when JSON body is not a plain object (%j)',
		async (val) => {
			await expect(readJsonObject(mkReq(val))).rejects.toMatchObject({
				status: 400,
				body: { message: 'JSON body must be an object' }
			});
		}
	);
});

describe('tryReadJsonObject', () => {
	it('returns plain JSON objects unchanged', async () => {
		await expect(tryReadJsonObject(mkReq({ ok: true }))).resolves.toEqual({ ok: true });
	});

	it('returns {} on malformed JSON', async () => {
		await expect(tryReadJsonObject(mkReq(null, true))).resolves.toEqual({});
	});

	it.each([null, ['a'], 'text', 123, true, false])(
		'returns {} when JSON body is not a plain object (%j)',
		async (val) => {
			await expect(tryReadJsonObject(mkReq(val))).resolves.toEqual({});
		}
	);
});
