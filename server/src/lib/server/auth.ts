import crypto from 'node:crypto';
import {
	generateRegistrationOptions,
	verifyRegistrationResponse,
	generateAuthenticationOptions,
	verifyAuthenticationResponse,
	type RegistrationResponseJSON,
	type AuthenticationResponseJSON,
	type AuthenticatorTransport
} from '@simplewebauthn/server';
import { config } from './config';
import { addPasskey, getPasskey, getPasskeys, updatePasskeyCounter } from './store';
import type { PublicPasskey, StoredPasskey } from '$lib/types';

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_SESSIONS = 1000;

const LOGIN_WINDOW_MS = 60_000;
const MAX_LOGIN_FAILURES = 10;
const MAX_RATE_LIMIT_KEYS = 1024;
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const MAX_CHALLENGES = 512;

type ChallengeFlow = 'register' | 'login';

const sessions = new Map<string, number>();
const loginFailures = new Map<string, { count: number; resetAt: number }>();
const challenges = new Map<string, { challenge: string; flow: ChallengeFlow; expiresAt: number }>();

export const SESSION_COOKIE = 'sentinel_session';

export interface RpContext {
	rpID: string;
	rpName: string;
	expectedOrigin: string;
}

/** Constant-time string comparison without leaking length differences. */
export function safeEqual(a: string, b: string): boolean {
	const ha = crypto.createHash('sha256').update(a).digest();
	const hb = crypto.createHash('sha256').update(b).digest();
	return crypto.timingSafeEqual(ha, hb);
}

/** Auth is enforced once at least one WebAuthn passkey is registered. */
export function authEnabled(): boolean {
	return getPasskeys().length > 0;
}

export function listPublicPasskeys(): PublicPasskey[] {
	return getPasskeys().map(({ id, name, createdAt }) => ({ id, name, createdAt }));
}

function pruneExpiredSessions(now: number) {
	for (const [k, exp] of sessions) {
		if (now >= exp) sessions.delete(k);
	}
}

export function createSession(): string {
	const now = Date.now();
	pruneExpiredSessions(now);
	while (sessions.size >= MAX_SESSIONS) {
		const oldest = sessions.keys().next().value;
		if (oldest === undefined) break;
		sessions.delete(oldest);
	}
	const token = crypto.randomBytes(32).toString('hex');
	sessions.set(token, now + SESSION_TTL_MS);
	return token;
}

export function isValidSession(token: string | undefined): boolean {
	if (!authEnabled()) return true;
	if (!token) return false;
	const exp = sessions.get(token);
	if (exp === undefined) return false;
	if (Date.now() >= exp) {
		sessions.delete(token);
		return false;
	}
	return true;
}

export function logout(token: string | undefined) {
	if (token) sessions.delete(token);
}

/** Returns true if the key is allowed to attempt login, false if rate-limited. */
export function checkLoginRateLimit(key: string): boolean {
	const entry = loginFailures.get(key);
	if (!entry) return true;
	if (Date.now() >= entry.resetAt) {
		loginFailures.delete(key);
		return true;
	}
	return entry.count < MAX_LOGIN_FAILURES;
}

export function recordLoginFailure(key: string): void {
	const now = Date.now();
	const existing = loginFailures.get(key);
	if (existing && now < existing.resetAt) {
		existing.count++;
		return;
	}
	if (existing) loginFailures.delete(key);
	if (loginFailures.size >= MAX_RATE_LIMIT_KEYS) {
		for (const [k, v] of loginFailures) {
			if (now >= v.resetAt) loginFailures.delete(k);
		}
		while (loginFailures.size >= MAX_RATE_LIMIT_KEYS) {
			const oldest = loginFailures.keys().next().value;
			if (oldest === undefined) break;
			loginFailures.delete(oldest);
		}
	}
	loginFailures.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
}

export function clearLoginFailures(key: string): void {
	loginFailures.delete(key);
}

export function resetLoginRateLimit(): void {
	loginFailures.clear();
}

export function resolveRp(url: URL, headers: Headers): RpContext {
	// Never trust the client-controlled Origin header — derive origin and RP ID
	// strictly from configured overrides or the server's own URL / Host header.
	let derivedOrigin = url.origin;
	let derivedHost = url.hostname;

	const host = headers.get('host')?.trim();
	if (host) {
		const fwdProto = headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
		const proto =
			fwdProto === 'https' || fwdProto === 'http' ? fwdProto : url.protocol.replace(':', '');
		try {
			const parsed = new URL(`${proto}://${host}`);
			derivedOrigin = parsed.origin;
			derivedHost = parsed.hostname;
		} catch {
			// Malformed Host header — keep server URL fallback
		}
	}

	return {
		rpID: config.webauthn.rpId || derivedHost,
		rpName: config.webauthn.rpName || 'UPS Sentinel',
		expectedOrigin: config.webauthn.origin || derivedOrigin
	};
}

function storeChallenge(challenge: string, flow: ChallengeFlow): string {
	const now = Date.now();
	for (const [k, v] of challenges) {
		if (v.expiresAt <= now) challenges.delete(k);
	}
	while (challenges.size >= MAX_CHALLENGES) {
		const oldest = challenges.keys().next().value;
		if (oldest === undefined) break;
		challenges.delete(oldest);
	}
	const id = crypto.randomBytes(16).toString('hex');
	challenges.set(id, { challenge, flow, expiresAt: now + CHALLENGE_TTL_MS });
	return id;
}

function consumeChallenge(id: string, expectedFlow: ChallengeFlow): string | null {
	const entry = challenges.get(id);
	challenges.delete(id);
	if (!entry || entry.expiresAt <= Date.now() || entry.flow !== expectedFlow) return null;
	return entry.challenge;
}

export async function beginPasskeyRegistration(rp: RpContext) {
	const existing = getPasskeys();
	const options = await generateRegistrationOptions({
		rpName: rp.rpName,
		rpID: rp.rpID,
		userName: 'operator',
		userDisplayName: 'UPS Sentinel Operator',
		attestationType: 'none',
		excludeCredentials: existing.map((pk) => ({
			id: pk.id,
			transports: pk.transports as AuthenticatorTransport[] | undefined
		})),
		authenticatorSelection: {
			residentKey: 'preferred',
			userVerification: 'preferred'
		}
	});
	const challengeId = storeChallenge(options.challenge, 'register');
	return { challengeId, options };
}

export async function finishPasskeyRegistration(
	challengeId: string,
	response: RegistrationResponseJSON,
	rp: RpContext,
	label?: string
): Promise<{ passkey: StoredPasskey; token: string } | null> {
	const expectedChallenge = consumeChallenge(challengeId, 'register');
	if (!expectedChallenge) return null;

	const verification = await verifyRegistrationResponse({
		response,
		expectedChallenge,
		expectedOrigin: rp.expectedOrigin,
		expectedRPID: rp.rpID,
		requireUserVerification: false
	});
	if (!verification.verified || !verification.registrationInfo) return null;

	const { credential } = verification.registrationInfo;
	const passkey = await addPasskey({
		id: credential.id,
		publicKey: Buffer.from(credential.publicKey).toString('base64url'),
		counter: credential.counter,
		transports: credential.transports,
		name: (label ?? '').trim() || `Passkey ${getPasskeys().length + 1}`,
		createdAt: Date.now()
	});

	return { passkey, token: createSession() };
}

export async function beginPasskeyLogin(rp: RpContext) {
	const existing = getPasskeys();
	const options = await generateAuthenticationOptions({
		rpID: rp.rpID,
		allowCredentials: existing.map((pk) => ({
			id: pk.id,
			transports: pk.transports as AuthenticatorTransport[] | undefined
		})),
		userVerification: 'preferred'
	});
	const challengeId = storeChallenge(options.challenge, 'login');
	return { challengeId, options };
}

export async function finishPasskeyLogin(
	challengeId: string,
	response: AuthenticationResponseJSON,
	rp: RpContext
): Promise<{ token: string } | null> {
	const expectedChallenge = consumeChallenge(challengeId, 'login');
	if (!expectedChallenge) return null;

	const stored = getPasskey(response.id);
	if (!stored) return null;

	const verification = await verifyAuthenticationResponse({
		response,
		expectedChallenge,
		expectedOrigin: rp.expectedOrigin,
		expectedRPID: rp.rpID,
		credential: {
			id: stored.id,
			publicKey: new Uint8Array(Buffer.from(stored.publicKey, 'base64url')),
			counter: stored.counter,
			transports: stored.transports as AuthenticatorTransport[] | undefined
		},
		requireUserVerification: false
	});
	if (!verification.verified) return null;

	await updatePasskeyCounter(stored.id, verification.authenticationInfo.newCounter);
	return { token: createSession() };
}

/** Validate the bearer token for the NUT event hook (/api/ups/event). */
export function checkApiToken(header: string | null): boolean {
	if (!config.apiToken) return true; // not configured = open
	if (!header) return false;
	const m = header.match(/^Bearer\s+(.+)$/i);
	if (!m) return false;
	return safeEqual(m[1], config.apiToken);
}
