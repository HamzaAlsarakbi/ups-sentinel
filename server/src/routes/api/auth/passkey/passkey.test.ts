import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => ({
	authEnabled: vi.fn(),
	listPublicPasskeys: vi.fn(),
	checkLoginRateLimit: vi.fn(),
	recordLoginFailure: vi.fn(),
	clearLoginFailures: vi.fn(),
	resolveRp: vi.fn(() => ({
		rpID: 'localhost',
		rpName: 'UPS Sentinel',
		expectedOrigin: 'http://localhost:3000'
	})),
	beginPasskeyLogin: vi.fn(),
	finishPasskeyLogin: vi.fn(),
	beginPasskeyRegistration: vi.fn(),
	finishPasskeyRegistration: vi.fn(),
	deletePasskey: vi.fn()
}));

const cfg = vi.hoisted(() => ({ config: { cookieSecure: false } }));

vi.mock('$lib/server/auth', () => ({
	SESSION_COOKIE: 'sentinel_session',
	authEnabled: h.authEnabled,
	listPublicPasskeys: h.listPublicPasskeys,
	checkLoginRateLimit: h.checkLoginRateLimit,
	recordLoginFailure: h.recordLoginFailure,
	clearLoginFailures: h.clearLoginFailures,
	resolveRp: h.resolveRp,
	beginPasskeyLogin: h.beginPasskeyLogin,
	finishPasskeyLogin: h.finishPasskeyLogin,
	beginPasskeyRegistration: h.beginPasskeyRegistration,
	finishPasskeyRegistration: h.finishPasskeyRegistration
}));
vi.mock('$lib/server/store', () => ({ deletePasskey: h.deletePasskey }));
vi.mock('$lib/server/config', () => cfg);

import { GET as statusGET } from '../status/+server';
import { POST as loginOptionsPOST } from './login/options/+server';
import { POST as loginVerifyPOST } from './login/verify/+server';
import { POST as registerOptionsPOST } from './register/options/+server';
import { POST as registerVerifyPOST } from './register/verify/+server';
import { DELETE as passkeyDELETE } from './[id]/+server';

function mkEvent(opts: { body?: unknown; authed?: boolean; id?: string } = {}) {
	const cookies = { set: vi.fn() };
	const event = {
		url: new URL('http://localhost:3000/api/auth/passkey'),
		request: {
			headers: new Headers({ origin: 'http://localhost:3000' }),
			json: async () => ('body' in opts ? opts.body : {})
		},
		locals: { authed: opts.authed ?? false },
		params: { id: opts.id ?? 'pk-1' },
		getClientAddress: () => '127.0.0.1',
		cookies
	};
	return { event: event as never, cookies };
}

beforeEach(() => {
	vi.clearAllMocks();
	cfg.config.cookieSecure = false;
	h.checkLoginRateLimit.mockReturnValue(true);
});

describe('GET /api/auth/status', () => {
	it('hides passkey metadata when locked and unauthenticated', async () => {
		h.authEnabled.mockReturnValue(true);
		h.listPublicPasskeys.mockReturnValue([{ id: 'pk-1', name: 'Key', createdAt: 1 }]);
		const { event } = mkEvent({ authed: false });
		const res = await statusGET(event);
		await expect(res.json()).resolves.toEqual({
			authEnabled: true,
			authed: false,
			passkeyCount: 1,
			passkeys: []
		});
	});

	it('includes passkey metadata when authenticated', async () => {
		h.authEnabled.mockReturnValue(true);
		h.listPublicPasskeys.mockReturnValue([{ id: 'pk-1', name: 'Key', createdAt: 1 }]);
		const { event } = mkEvent({ authed: true });
		const res = await statusGET(event);
		await expect(res.json()).resolves.toMatchObject({
			passkeyCount: 1,
			passkeys: [{ id: 'pk-1' }]
		});
	});
});

describe('passkey login routes', () => {
	it('rejects login options when no passkeys exist and returns options when registered', async () => {
		h.authEnabled.mockReturnValue(false);
		await expect(loginOptionsPOST(mkEvent().event)).rejects.toMatchObject({ status: 400 });

		h.authEnabled.mockReturnValue(true);
		h.beginPasskeyLogin.mockResolvedValue({ challengeId: 'c1', options: { challenge: 'abc' } });
		const res = await loginOptionsPOST(mkEvent().event);
		await expect(res.json()).resolves.toEqual({ challengeId: 'c1', options: { challenge: 'abc' } });
	});

	it('enforces rate limit, verifies assertion, and sets session cookie', async () => {
		h.authEnabled.mockReturnValue(true);
		h.checkLoginRateLimit.mockReturnValue(false);
		await expect(loginVerifyPOST(mkEvent().event)).rejects.toMatchObject({ status: 429 });

		h.checkLoginRateLimit.mockReturnValue(true);
		await expect(loginVerifyPOST(mkEvent({ body: {} }).event)).rejects.toMatchObject({
			status: 400
		});
		expect(h.recordLoginFailure).toHaveBeenCalledWith('127.0.0.1');

		// Valid JSON `null` or invalid field types return 400 and still record failure.
		h.recordLoginFailure.mockClear();
		await expect(loginVerifyPOST(mkEvent({ body: null }).event)).rejects.toMatchObject({
			status: 400
		});
		await expect(
			loginVerifyPOST(mkEvent({ body: { challengeId: 123, response: [] } }).event)
		).rejects.toMatchObject({ status: 400 });
		expect(h.recordLoginFailure).toHaveBeenCalledTimes(2);

		h.finishPasskeyLogin.mockResolvedValue(null);
		await expect(
			loginVerifyPOST(mkEvent({ body: { challengeId: 'c1', response: { id: 'pk-1' } } }).event)
		).rejects.toMatchObject({ status: 401 });

		h.finishPasskeyLogin.mockResolvedValue({ token: 'tok-abc' });
		const { event, cookies } = mkEvent({ body: { challengeId: 'c1', response: { id: 'pk-1' } } });
		const res = await loginVerifyPOST(event);
		expect(res.status).toBe(200);
		expect(h.clearLoginFailures).toHaveBeenCalledWith('127.0.0.1');
		expect(cookies.set).toHaveBeenCalledWith(
			'sentinel_session',
			'tok-abc',
			expect.objectContaining({ httpOnly: true, secure: false })
		);
	});
});

describe('passkey register & delete routes', () => {
	it('blocks unauthenticated registration once a passkey exists', async () => {
		h.authEnabled.mockReturnValue(true);
		await expect(registerOptionsPOST(mkEvent({ authed: false }).event)).rejects.toMatchObject({
			status: 401
		});
		await expect(registerVerifyPOST(mkEvent({ authed: false }).event)).rejects.toMatchObject({
			status: 401
		});
	});

	it('allows first passkey registration when open and sets session cookie', async () => {
		h.authEnabled.mockReturnValue(false);
		h.beginPasskeyRegistration.mockResolvedValue({
			challengeId: 'c2',
			options: { challenge: 'xyz' }
		});
		const optRes = await registerOptionsPOST(mkEvent({ authed: false }).event);
		expect(optRes.status).toBe(200);

		// Valid JSON `null` or invalid field types return 400; non-string `name` is ignored.
		await expect(registerVerifyPOST(mkEvent({ body: null }).event)).rejects.toMatchObject({
			status: 400
		});
		await expect(
			registerVerifyPOST(mkEvent({ body: { challengeId: 42, response: 'bad' } }).event)
		).rejects.toMatchObject({ status: 400 });

		h.finishPasskeyRegistration.mockResolvedValue({
			passkey: { id: 'pk-new', name: 'Passkey 1', createdAt: 10 },
			token: 'tok-reg'
		});
		const { event, cookies } = mkEvent({
			body: { challengeId: 'c2', response: { id: 'pk-new' }, name: 999 }
		});
		const verRes = await registerVerifyPOST(event);
		expect(verRes.status).toBe(200);
		expect(h.finishPasskeyRegistration).toHaveBeenCalledWith(
			'c2',
			{ id: 'pk-new' },
			expect.any(Object),
			undefined
		);
		expect(cookies.set).toHaveBeenCalledWith(
			'sentinel_session',
			'tok-reg',
			expect.objectContaining({ httpOnly: true })
		);
	});

	it('guards and deletes passkeys', async () => {
		h.authEnabled.mockReturnValue(true);
		await expect(passkeyDELETE(mkEvent({ authed: false, id: 'pk-1' }).event)).rejects.toMatchObject(
			{
				status: 401
			}
		);

		h.deletePasskey.mockResolvedValue(false);
		await expect(
			passkeyDELETE(mkEvent({ authed: true, id: 'missing' }).event)
		).rejects.toMatchObject({
			status: 404
		});

		h.deletePasskey.mockResolvedValue(true);
		const res = await passkeyDELETE(mkEvent({ authed: true, id: 'pk-1' }).event);
		expect(res.status).toBe(200);
	});
});
