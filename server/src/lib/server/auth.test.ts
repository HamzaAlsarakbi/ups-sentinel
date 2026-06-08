import { describe, it, expect, beforeEach, vi } from 'vitest';

// Controllable config so we can flip the password/token per test.
vi.mock('./config', () => ({ config: { uiPassword: '', apiToken: '' } }));

import { config } from './config';
import {
	SESSION_COOKIE,
	authEnabled,
	login,
	isValidSession,
	logout,
	checkApiToken
} from './auth';

beforeEach(() => {
	config.uiPassword = '';
	config.apiToken = '';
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
