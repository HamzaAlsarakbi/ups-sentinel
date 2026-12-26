import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => ({
	sendTestAlert: vi.fn()
}));

vi.mock('$lib/server/notifications', () => ({
	sendTestAlert: h.sendTestAlert
}));

import { ValidationError } from '$lib/server/store';
import { POST } from './+server';

function mkReq(body?: unknown) {
	return {
		request: new Request('http://localhost/api/notifications/test', {
			method: 'POST',
			headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
			body: body !== undefined ? JSON.stringify(body) : undefined
		})
	} as unknown as Parameters<typeof POST>[0];
}

beforeEach(() => {
	vi.clearAllMocks();
});

describe('POST /api/notifications/test', () => {
	it('defaults to "all" when body or channel is omitted and returns 200', async () => {
		h.sendTestAlert.mockResolvedValue({
			ok: true,
			results: {
				discord: { ok: true, status: 204, latencyMs: 120, error: null }
			}
		});
		const res = await POST(mkReq());
		expect(res.status).toBe(200);
		expect(h.sendTestAlert).toHaveBeenCalledWith('all');
		await expect(res.json()).resolves.toMatchObject({ ok: true });
	});

	it('forwards single channel requests (discord / telegram)', async () => {
		h.sendTestAlert.mockResolvedValue({
			ok: true,
			results: { telegram: { ok: true, status: 200, latencyMs: 95, error: null } }
		});
		const res = await POST(mkReq({ channel: 'telegram' }));
		expect(res.status).toBe(200);
		expect(h.sendTestAlert).toHaveBeenCalledWith('telegram');
	});

	it('returns 400 when channel is invalid or credentials are missing', async () => {
		await expect(POST(mkReq({ channel: 'slack' }))).rejects.toMatchObject({ status: 400 });
		await expect(POST(mkReq({ channel: 123 }))).rejects.toMatchObject({ status: 400 });

		h.sendTestAlert.mockRejectedValueOnce(
			new ValidationError('Discord webhook URL is not configured')
		);
		await expect(POST(mkReq({ channel: 'discord' }))).rejects.toMatchObject({ status: 400 });
	});
});
