import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { StoredPasskey } from '$lib/types';

const state = vi.hoisted(() => ({
	passkeys: [] as StoredPasskey[],
	webauthn: { rpId: '', rpName: 'UPS Sentinel', origin: '' },
	apiToken: '',
	verifyReg: vi.fn(),
	verifyAuth: vi.fn()
}));

vi.mock('./config', () => ({
	config: {
		get apiToken() {
			return state.apiToken;
		},
		set apiToken(v: string) {
			state.apiToken = v;
		},
		webauthn: state.webauthn
	}
}));

vi.mock('./store', () => ({
	getPasskeys: () => state.passkeys.map((p) => ({ ...p })),
	getPasskey: (id: string) => state.passkeys.find((p) => p.id === id),
	addPasskey: async (pk: StoredPasskey) => {
		state.passkeys.push(pk);
		return pk;
	},
	updatePasskeyCounter: async (id: string, counter: number) => {
		const found = state.passkeys.find((p) => p.id === id);
		if (!found) return false;
		found.counter = counter;
		return true;
	}
}));

vi.mock('@simplewebauthn/server', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@simplewebauthn/server')>();
	return {
		...actual,
		verifyRegistrationResponse: (...args: unknown[]) => state.verifyReg(...args),
		verifyAuthenticationResponse: (...args: unknown[]) => state.verifyAuth(...args)
	};
});

import {
	SESSION_COOKIE,
	safeEqual,
	authEnabled,
	listPublicPasskeys,
	createSession,
	isValidSession,
	logout,
	checkLoginRateLimit,
	recordLoginFailure,
	clearLoginFailures,
	resetLoginRateLimit,
	resolveRp,
	beginPasskeyRegistration,
	finishPasskeyRegistration,
	beginPasskeyLogin,
	finishPasskeyLogin,
	checkApiToken
} from './auth';

beforeEach(() => {
	state.passkeys = [];
	state.apiToken = '';
	state.webauthn.rpId = '';
	state.webauthn.rpName = 'UPS Sentinel';
	state.webauthn.origin = '';
	state.verifyReg.mockReset();
	state.verifyAuth.mockReset();
	resetLoginRateLimit();
});

describe('safeEqual', () => {
	it('compares equal and unequal strings in constant time', () => {
		expect(safeEqual('secret', 'secret')).toBe(true);
		expect(safeEqual('', '')).toBe(true);
		expect(safeEqual('secret', 'Secret')).toBe(false);
		expect(safeEqual('short', 'much-longer-value')).toBe(false);
	});
});

describe('authEnabled & sessions', () => {
	it('is disabled until a passkey is registered', () => {
		expect(authEnabled()).toBe(false);
		expect(isValidSession(undefined)).toBe(true);
		expect(SESSION_COOKIE).toBe('sentinel_session');
	});

	it('validates, expires, and revokes sessions once a passkey exists', () => {
		vi.useFakeTimers();
		try {
			state.passkeys.push({
				id: 'pk-1',
				publicKey: 'abc',
				counter: 0,
				name: 'Key 1',
				createdAt: 1000
			});
			expect(authEnabled()).toBe(true);
			expect(listPublicPasskeys()).toEqual([{ id: 'pk-1', name: 'Key 1', createdAt: 1000 }]);
			expect(isValidSession(undefined)).toBe(false);
			expect(isValidSession('missing')).toBe(false);

			const token = createSession();
			expect(token).toHaveLength(64);
			expect(isValidSession(token)).toBe(true);

			vi.advanceTimersByTime(31 * 24 * 60 * 60 * 1000);
			expect(isValidSession(token)).toBe(false);

			const token2 = createSession();
			logout(token2);
			expect(isValidSession(token2)).toBe(false);
			expect(() => logout(undefined)).not.toThrow();
		} finally {
			vi.useRealTimers();
		}
	});
});

describe('login rate limiting', () => {
	it('blocks after 10 failures in a window and resets after expiry or clear', () => {
		vi.useFakeTimers();
		try {
			expect(checkLoginRateLimit('10.0.0.1')).toBe(true);
			for (let i = 0; i < 10; i++) recordLoginFailure('10.0.0.1');
			expect(checkLoginRateLimit('10.0.0.1')).toBe(false);

			clearLoginFailures('10.0.0.1');
			expect(checkLoginRateLimit('10.0.0.1')).toBe(true);

			for (let i = 0; i < 10; i++) recordLoginFailure('10.0.0.2');
			expect(checkLoginRateLimit('10.0.0.2')).toBe(false);
			vi.advanceTimersByTime(61_000);
			expect(checkLoginRateLimit('10.0.0.2')).toBe(true);
		} finally {
			vi.useRealTimers();
		}
	});
});

describe('resolveRp', () => {
	it('ignores client-controlled Origin header and derives RP from Host/URL or WEBAUTHN_* overrides', () => {
		const spoofed = resolveRp(
			new URL('http://golem.local:3000/api/auth/passkey/login/options'),
			new Headers({
				origin: 'https://evil.example',
				host: 'golem.local:3000'
			})
		);
		expect(spoofed).toEqual({
			rpID: 'golem.local',
			rpName: 'UPS Sentinel',
			expectedOrigin: 'http://golem.local:3000'
		});

		const fromFwd = resolveRp(
			new URL('http://127.0.0.1:3000/'),
			new Headers({ host: 'golem.local:8443', 'x-forwarded-proto': 'https' })
		);
		expect(fromFwd.rpID).toBe('golem.local');
		expect(fromFwd.expectedOrigin).toBe('https://golem.local:8443');

		const ipv6 = resolveRp(new URL('http://[::1]:3000/'), new Headers({ host: '[::1]:3000' }));
		expect(ipv6.rpID).toBe('[::1]');
		expect(ipv6.expectedOrigin).toBe('http://[::1]:3000');

		state.webauthn.rpId = 'example.com';
		state.webauthn.origin = 'https://ups.example.com';
		const fromCfg = resolveRp(new URL('http://localhost:3000/'), new Headers());
		expect(fromCfg.rpID).toBe('example.com');
		expect(fromCfg.expectedOrigin).toBe('https://ups.example.com');
	});
});

describe('passkey registration & login', () => {
	const rp = { rpID: 'localhost', rpName: 'UPS Sentinel', expectedOrigin: 'http://localhost:3000' };

	it('registers a passkey, creates a session, and invalidates reused challenges', async () => {
		const { challengeId, options } = await beginPasskeyRegistration(rp);
		expect(options.challenge).toBeTruthy();

		state.verifyReg.mockResolvedValue({
			verified: true,
			registrationInfo: {
				credential: {
					id: 'cred-new',
					publicKey: new Uint8Array([1, 2, 3, 4]),
					counter: 1,
					transports: ['internal']
				}
			}
		});

		const res = await finishPasskeyRegistration(challengeId, {} as never, rp, 'YubiKey');
		expect(res).not.toBeNull();
		expect(res?.passkey.id).toBe('cred-new');
		expect(res?.passkey.name).toBe('YubiKey');
		expect(isValidSession(res?.token)).toBe(true);
		expect(await finishPasskeyRegistration(challengeId, {} as never, rp)).toBeNull();
	});

	it('returns null when registration verification fails', async () => {
		const { challengeId } = await beginPasskeyRegistration(rp);
		state.verifyReg.mockResolvedValue({ verified: false });
		expect(await finishPasskeyRegistration(challengeId, {} as never, rp)).toBeNull();
	});

	it('verifies login assertion and updates counter', async () => {
		state.passkeys.push({
			id: 'cred-login',
			publicKey: Buffer.from([9, 8, 7]).toString('base64url'),
			counter: 2,
			name: 'Laptop',
			createdAt: 1000
		});

		const { challengeId, options } = await beginPasskeyLogin(rp);
		expect(options.allowCredentials).toHaveLength(1);

		state.verifyAuth.mockResolvedValue({
			verified: true,
			authenticationInfo: { newCounter: 3 }
		});

		const res = await finishPasskeyLogin(challengeId, { id: 'cred-login' } as never, rp);
		expect(res?.token).toHaveLength(64);
		expect(state.passkeys[0].counter).toBe(3);
	});

	it('rejects cross-flow challenge reuse and caps stored challenges', async () => {
		state.passkeys.push({
			id: 'cred-cross',
			publicKey: Buffer.from([1, 2, 3]).toString('base64url'),
			counter: 0,
			name: 'Key',
			createdAt: 1000
		});
		const reg = await beginPasskeyRegistration(rp);
		// A register challenge cannot be consumed by the login verifier.
		expect(await finishPasskeyLogin(reg.challengeId, { id: 'cred-cross' } as never, rp)).toBeNull();

		const login = await beginPasskeyLogin(rp);
		// A login challenge cannot be consumed by the registration verifier.
		expect(await finishPasskeyRegistration(login.challengeId, {} as never, rp)).toBeNull();

		// Issuing > MAX_CHALLENGES evicts the earliest challenge.
		const first = await beginPasskeyLogin(rp);
		for (let i = 0; i < 520; i++) {
			await beginPasskeyLogin(rp);
		}
		state.verifyAuth.mockResolvedValue({
			verified: true,
			authenticationInfo: { newCounter: 1 }
		});
		expect(
			await finishPasskeyLogin(first.challengeId, { id: 'cred-cross' } as never, rp)
		).toBeNull();
	});

	it('rejects unknown credential or failed authentication', async () => {
		const { challengeId } = await beginPasskeyLogin(rp);
		expect(await finishPasskeyLogin(challengeId, { id: 'nope' } as never, rp)).toBeNull();

		state.passkeys.push({
			id: 'cred-bad',
			publicKey: 'AAAA',
			counter: 0,
			name: 'Bad',
			createdAt: 1000
		});
		const second = await beginPasskeyLogin(rp);
		state.verifyAuth.mockResolvedValue({ verified: false });
		expect(
			await finishPasskeyLogin(second.challengeId, { id: 'cred-bad' } as never, rp)
		).toBeNull();
	});
});

describe('checkApiToken', () => {
	it('is open when no token is configured and validates Bearer tokens when set', () => {
		expect(checkApiToken(null)).toBe(true);
		state.apiToken = 'secret-token';
		expect(checkApiToken(null)).toBe(false);
		expect(checkApiToken('secret-token')).toBe(false);
		expect(checkApiToken('Bearer nope')).toBe(false);
		expect(checkApiToken('Bearer secret-token')).toBe(true);
		expect(checkApiToken('bearer secret-token')).toBe(true);
	});
});
