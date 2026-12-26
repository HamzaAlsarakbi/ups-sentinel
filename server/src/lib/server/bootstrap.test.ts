import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const h = vi.hoisted(() => ({ start: vi.fn() }));
vi.mock('./ups', () => ({ start: h.start }));

import { bootstrap } from './bootstrap';

const g = globalThis as unknown as { __sentinelStarted?: boolean };

beforeEach(() => {
	vi.clearAllMocks();
	delete g.__sentinelStarted;
});

afterEach(() => {
	delete g.__sentinelStarted;
});

describe('bootstrap', () => {
	it('invokes start() only once across repeated calls', () => {
		bootstrap();
		bootstrap();
		bootstrap();
		expect(h.start).toHaveBeenCalledTimes(1);
		expect(g.__sentinelStarted).toBe(true);
	});
});
