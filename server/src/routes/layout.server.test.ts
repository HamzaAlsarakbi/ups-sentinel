import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => ({ authEnabled: vi.fn() }));
vi.mock('$lib/server/auth', () => ({ authEnabled: h.authEnabled }));

import { load } from './+layout.server';

beforeEach(() => {
	vi.clearAllMocks();
});

describe('+layout.server.ts load', () => {
	it.each([
		{ authEnabled: false, authed: false },
		{ authEnabled: false, authed: true },
		{ authEnabled: true, authed: false },
		{ authEnabled: true, authed: true }
	])('returns authEnabled=$authEnabled and authed=$authed', ({ authEnabled: enabled, authed }) => {
		h.authEnabled.mockReturnValue(enabled);
		const res = load({ locals: { authed } } as Parameters<typeof load>[0]);
		expect(res).toEqual({ authEnabled: enabled, authed });
	});
});
