import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// Controllable config so we can flip the password/token per test.
vi.mock('./config', () => ({ config: { uiPassword: '', apiToken: '' } }));

import { config } from './config';
import {
	SESSION_COOKIE,
	authEnabled,
	login,
	isValidSession,
	logout,
	checkApiToken,
	safeEqual,
	checkLoginRateLimit,
	recordLoginFailure,
	clearLoginFailures,
	resetLoginRateLimit
} from './auth';

beforeEach(() => {
	config.uiPassword = '';
	config.apiToken = '';
	resetLoginRateLimit();
});

afterEach(() => {
	vi.useRealTimers();
});

describe('authEnabled', () => {
	it('is false when no password is configured', () => {
		expect(authEnabled()).toBe(false);
	});
	it('is true once a password is set', () => {
		config.uiPassword = 'hunter2';
		expect(authEnabled()).toBe(true);
	});
});

describe('SESSION_COOKIE', () => {
	it('has a stable name', () => {
		expect(SESSION_COOKIE).toBe('sentinel_session');
	});
});

describe('login / isValidSession / logout', () => {
	it('returns null when auth is disabled', () => {
		expect(login('anything')).toBeNull();
	});

	it('rejects a wrong password', () => {
		config.uiPassword = 'correct';
		expect(login('wrong')).toBeNull();
	});

	it('rejects a password of different length (no timingSafeEqual throw)', () => {
		config.uiPassword = 'correct';
		expect(login('much-longer-password')).toBeNull();
	});

	it('issues a session token for the right password', () => {
		config.uiPassword = 'correct';
		const token = login('correct');
		expect(token).toBeTypeOf('string');
		expect(token).toHaveLength(64); // 32 random bytes as hex
		expect(isValidSession(token!)).toBe(true);
	});

	it('treats unknown tokens as invalid', () => {
		config.uiPassword = 'correct';
		expect(isValidSession('not-a-real-token')).toBe(false);
		expect(isValidSession(undefined)).toBe(false);
	});

	it('treats any session as valid when auth is disabled', () => {
		expect(isValidSession(undefined)).toBe(true);
		expect(isValidSession('whatever')).toBe(true);
	});

	it('invalidates a token after logout', () => {
		config.uiPassword = 'correct';
		const token = login('correct')!;
		expect(isValidSession(token)).toBe(true);
		logout(token);
		expect(isValidSession(token)).toBe(false);
	});

	it('logout of undefined is a no-op', () => {
		expect(() => logout(undefined)).not.toThrow();
	});
});

describe('checkApiToken', () => {
	it('is open when no token is configured', () => {
		expect(checkApiToken(null)).toBe(true);
		expect(checkApiToken('Bearer anything')).toBe(true);
	});

	it('rejects a missing header when a token is configured', () => {
		config.apiToken = 'secret-token';
		expect(checkApiToken(null)).toBe(false);
	});

	it('rejects a malformed header', () => {
		config.apiToken = 'secret-token';
		expect(checkApiToken('secret-token')).toBe(false); // no "Bearer " prefix
		expect(checkApiToken('Basic secret-token')).toBe(false);
	});

	it('rejects a wrong token', () => {
		config.apiToken = 'secret-token';
		expect(checkApiToken('Bearer nope')).toBe(false);
	});

	it('accepts the correct bearer token (case-insensitive scheme)', () => {
		config.apiToken = 'secret-token';
		expect(checkApiToken('Bearer secret-token')).toBe(true);
		expect(checkApiToken('bearer secret-token')).toBe(true);
	});
});

describe('safeEqual', () => {
	it('returns true for identical strings and false for different or different-length strings', () => {
		expect(safeEqual('secret', 'secret')).toBe(true);
		expect(safeEqual('', '')).toBe(true);
		expect(safeEqual('secret', 'Secret')).toBe(false);
		expect(safeEqual('short', 'much-longer-value')).toBe(false);
	});
});

describe('session TTL and cap', () => {
	it('expires sessions after 30 days', () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
		config.uiPassword = 'correct';
		const token = login('correct')!;
		expect(isValidSession(token)).toBe(true);

		vi.advanceTimersByTime(30 * 24 * 60 * 60 * 1000 - 1);
		expect(isValidSession(token)).toBe(true);

		vi.advanceTimersByTime(2);
		expect(isValidSession(token)).toBe(false);
	});

	it('evicts the oldest sessions when exceeding the 1000-session cap', () => {
		config.uiPassword = 'correct';
		const tokens: string[] = [];
		for (let i = 0; i < 1005; i++) {
			tokens.push(login('correct')!);
		}
		expect(isValidSession(tokens[0])).toBe(false);
		expect(isValidSession(tokens[4])).toBe(false);
		expect(isValidSession(tokens[5])).toBe(true);
		expect(isValidSession(tokens[1004])).toBe(true);
		for (const t of tokens) logout(t);
	});

	it('prunes expired sessions before applying the 1000-session cap', () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
		config.uiPassword = 'correct';

		const expired: string[] = [];
		for (let i = 0; i < 600; i++) expired.push(login('correct')!);

		// Advance 20 days and create 500 still-valid sessions (total 1100 -> 100 expired evicted, 500 expired + 500 fresh remain).
		vi.advanceTimersByTime(20 * 24 * 60 * 60 * 1000);
		const active: string[] = [];
		for (let i = 0; i < 500; i++) active.push(login('correct')!);

		// Advance another 11 days: first batch expired, second batch still has 19 days left.
		vi.advanceTimersByTime(11 * 24 * 60 * 60 * 1000);
		const newest = login('correct')!;

		// All 500 active sessions survive because expired ones were pruned first.
		expect(isValidSession(active[0])).toBe(true);
		expect(isValidSession(active[499])).toBe(true);
		expect(isValidSession(newest)).toBe(true);
		for (const t of [...active, newest]) logout(t);
	});
});

describe('login rate limiter', () => {
	it('blocks after 10 failures in 60s and clears on success', () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
		for (let i = 0; i < 10; i++) {
			expect(checkLoginRateLimit('10.0.0.1')).toBe(true);
			recordLoginFailure('10.0.0.1');
		}
		expect(checkLoginRateLimit('10.0.0.1')).toBe(false);
		expect(checkLoginRateLimit('10.0.0.2')).toBe(true);

		clearLoginFailures('10.0.0.1');
		expect(checkLoginRateLimit('10.0.0.1')).toBe(true);
	});

	it('expires failures after the 60s window', () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
		for (let i = 0; i < 10; i++) recordLoginFailure('10.0.0.9');
		expect(checkLoginRateLimit('10.0.0.9')).toBe(false);

		vi.advanceTimersByTime(60_001);
		expect(checkLoginRateLimit('10.0.0.9')).toBe(true);
	});

	it('caps tracked keys at 1024 by evicting the oldest key', () => {
		for (let i = 0; i < 10; i++) recordLoginFailure('ip-0');
		expect(checkLoginRateLimit('ip-0')).toBe(false);
		for (let i = 1; i <= 1024; i++) {
			recordLoginFailure(`ip-${i}`);
		}
		// ip-0 was the oldest key and should have been evicted once 1024 newer keys arrived.
		expect(checkLoginRateLimit('ip-0')).toBe(true);
	});

	it('resets an expired bucket to count 1 on a new failure and prunes expired keys before 1024-key eviction', () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));

		for (let i = 0; i < 10; i++) recordLoginFailure('stale-ip');
		expect(checkLoginRateLimit('stale-ip')).toBe(false);

		// Expire the bucket, then record one new failure: count resets to 1 (still allowed).
		vi.advanceTimersByTime(60_001);
		recordLoginFailure('stale-ip');
		expect(checkLoginRateLimit('stale-ip')).toBe(true);

		// Fill 1023 stale keys at t0, then add 1 fresh key at t0+30s.
		resetLoginRateLimit();
		vi.setSystemTime(new Date('2026-01-02T00:00:00Z'));
		for (let i = 0; i < 1023; i++) recordLoginFailure(`old-${i}`);
		vi.advanceTimersByTime(30_000);
		for (let i = 0; i < 10; i++) recordLoginFailure('fresh-blocked');
		expect(checkLoginRateLimit('fresh-blocked')).toBe(false);

		// Advance past expiry of old-* keys (30_001ms more); fresh-blocked still has ~30s left.
		vi.advanceTimersByTime(30_001);
		recordLoginFailure('brand-new');
		// Pruning old-* keys prevented fresh-blocked from being evicted.
		expect(checkLoginRateLimit('fresh-blocked')).toBe(false);
	});
});
