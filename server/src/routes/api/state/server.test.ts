import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => ({ buildState: vi.fn() }));
vi.mock('$lib/server/ups', () => ({ buildState: h.buildState }));

import { GET } from './+server';

beforeEach(() => {
	vi.clearAllMocks();
});

describe('GET /api/state', () => {
	it('returns JSON produced by buildState()', async () => {
		const snapshot = {
			ups: { reachable: true },
			capabilities: null,
			clients: [],
			settings: { autoShutdownEnabled: true },
			policy: {
				onBatterySince: null,
				triggered: false,
				nextActionAt: null,
				message: 'On line power'
			},
			log: []
		};
		h.buildState.mockReturnValue(snapshot);

		const res = await GET({} as Parameters<typeof GET>[0]);
		expect(res.status).toBe(200);
		await expect(res.json()).resolves.toEqual(snapshot);
		expect(h.buildState).toHaveBeenCalledOnce();
	});
});
