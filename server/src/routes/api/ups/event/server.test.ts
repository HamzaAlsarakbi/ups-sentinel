import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => ({
	checkApiToken: vi.fn(),
	log: vi.fn(),
	pollNow: vi.fn(),
	observeNutEvent: vi.fn()
}));

vi.mock('$lib/server/auth', () => ({ checkApiToken: h.checkApiToken }));
vi.mock('$lib/server/events', () => ({ bus: { log: h.log } }));
vi.mock('$lib/server/ups', () => ({ pollNow: h.pollNow }));
vi.mock('$lib/server/notifications', () => ({ observeNutEvent: h.observeNutEvent }));

import { POST } from './+server';

function mkEvent(body: unknown, authHeader: string | null = 'Bearer ok') {
	return {
		request: {
			headers: new Headers(authHeader ? { authorization: authHeader } : {}),
			json: async () => body
		}
	} as unknown as Parameters<typeof POST>[0];
}

beforeEach(() => {
	vi.clearAllMocks();
	h.checkApiToken.mockReturnValue(true);
	h.pollNow.mockResolvedValue(undefined);
});

describe('POST /api/ups/event', () => {
	it('returns 401 on bad API token', async () => {
		h.checkApiToken.mockReturnValue(false);
		await expect(POST(mkEvent({ type: 'ONBATT' }, 'Bearer bad'))).rejects.toMatchObject({
			status: 401
		});
		expect(h.pollNow).not.toHaveBeenCalled();
	});

	it('handles null body without throwing and calls pollNow()', async () => {
		const res = await POST(mkEvent(null));
		expect(res.status).toBe(200);
		expect(h.log).toHaveBeenCalledWith('info', expect.stringContaining('UNKNOWN'));
		expect(h.pollNow).toHaveBeenCalledOnce();
		expect(h.observeNutEvent).toHaveBeenCalledWith('UNKNOWN', '');
	});

	it('logs sanitized single-line type and truncated message and calls pollNow()', async () => {
		const longMsg = 'line1\nline2\r\n' + 'a'.repeat(300);
		const res = await POST(mkEvent({ type: 'ONBATT\nFAKE', message: longMsg }));
		expect(res.status).toBe(200);
		expect(h.log).toHaveBeenCalledOnce();
		const [, logged] = h.log.mock.calls[0] as [string, string];
		expect(logged).not.toContain('\n');
		expect(logged).not.toContain('\r');
		expect(logged).toContain('ONBATT');
		expect(logged).toContain('line1');
		expect(logged.length).toBeLessThan(280);
		expect(h.pollNow).toHaveBeenCalledOnce();
		expect(h.observeNutEvent).toHaveBeenCalledWith('ONBATT FAKE', expect.stringContaining('line1'));
	});

	it('tolerates malformed JSON and formats logs without parens when message is omitted', async () => {
		const malformedEvent = {
			request: {
				headers: new Headers({ authorization: 'Bearer ok' }),
				json: async () => Promise.reject(new SyntaxError('bad json'))
			}
		} as unknown as Parameters<typeof POST>[0];

		const r1 = await POST(malformedEvent);
		expect(r1.status).toBe(200);
		expect(h.log).toHaveBeenCalledWith('info', 'NUT event received: UNKNOWN');

		vi.clearAllMocks();
		h.checkApiToken.mockReturnValue(true);
		h.pollNow.mockResolvedValue(undefined);

		const r2 = await POST(mkEvent({ type: 'ONLINE' }));
		expect(r2.status).toBe(200);
		expect(h.log).toHaveBeenCalledWith('info', 'NUT event received: ONLINE');
	});
});
