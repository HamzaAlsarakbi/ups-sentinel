import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => ({
	runControlCommand: vi.fn(),
	setControlVariable: vi.fn()
}));

vi.mock('$lib/server/ups', () => ({
	runControlCommand: h.runControlCommand,
	setControlVariable: h.setControlVariable
}));

import { POST } from './+server';

function mkEvent(body: unknown, failJson = false) {
	return {
		request: {
			json: failJson ? async () => Promise.reject(new Error('bad json')) : async () => body
		}
	} as unknown as Parameters<typeof POST>[0];
}

beforeEach(() => {
	vi.clearAllMocks();
});

describe('POST /api/ups/control', () => {
	it('returns 400 (not 500) on null, array, malformed JSON, or missing fields', async () => {
		for (const body of [null, [], 'str', {}]) {
			await expect(POST(mkEvent(body))).rejects.toMatchObject({ status: 400 });
		}
		await expect(POST(mkEvent(null, true))).rejects.toMatchObject({ status: 400 });
	});

	it('returns 400 when variable is given without a non-nullish value', async () => {
		await expect(POST(mkEvent({ variable: 'battery.charge.low' }))).rejects.toMatchObject({
			status: 400
		});
		await expect(
			POST(mkEvent({ variable: 'battery.charge.low', value: null }))
		).rejects.toMatchObject({ status: 400 });
	});

	it('returns 400 on unsupported command/variable or unloaded capabilities', async () => {
		h.runControlCommand.mockRejectedValueOnce(new Error('Command not supported by this UPS: foo'));
		await expect(POST(mkEvent({ command: 'foo' }))).rejects.toMatchObject({ status: 400 });

		h.runControlCommand.mockRejectedValueOnce(new Error('UPS capabilities are not available'));
		await expect(POST(mkEvent({ command: 'beeper.mute' }))).rejects.toMatchObject({ status: 400 });

		h.setControlVariable.mockRejectedValueOnce(new Error('Variable not settable on this UPS: x'));
		await expect(POST(mkEvent({ variable: 'x', value: '1' }))).rejects.toMatchObject({
			status: 400
		});
	});

	it('returns 502 on NUT failure', async () => {
		h.runControlCommand.mockRejectedValueOnce(new Error('INSTCMD failed: ERR ACCESS-DENIED'));
		await expect(POST(mkEvent({ command: 'beeper.mute' }))).rejects.toMatchObject({ status: 502 });

		h.setControlVariable.mockRejectedValueOnce(new Error('NUT connect timeout'));
		await expect(
			POST(mkEvent({ variable: 'battery.charge.low', value: '15' }))
		).rejects.toMatchObject({ status: 502 });
	});

	it('returns 200 on valid command and valid variable', async () => {
		h.runControlCommand.mockResolvedValueOnce(undefined);
		const r1 = await POST(mkEvent({ command: 'beeper.mute' }));
		expect(r1.status).toBe(200);
		expect(h.runControlCommand).toHaveBeenCalledWith('beeper.mute');

		h.setControlVariable.mockResolvedValueOnce(undefined);
		const r2 = await POST(mkEvent({ variable: 'battery.charge.low', value: '15' }));
		expect(r2.status).toBe(200);
		expect(h.setControlVariable).toHaveBeenCalledWith('battery.charge.low', '15');

		// Coerces numeric variable values to string.
		h.setControlVariable.mockResolvedValueOnce(undefined);
		const r3 = await POST(mkEvent({ variable: 'battery.charge.low', value: 25 }));
		expect(r3.status).toBe(200);
		expect(h.setControlVariable).toHaveBeenCalledWith('battery.charge.low', '25');
	});

	it('maps Invalid NUT errors to HTTP 400', async () => {
		h.setControlVariable.mockRejectedValueOnce(new Error('Invalid NUT variable value'));
		await expect(
			POST(mkEvent({ variable: 'battery.charge.low', value: '10\nBAD' }))
		).rejects.toMatchObject({ status: 400 });
	});
});
