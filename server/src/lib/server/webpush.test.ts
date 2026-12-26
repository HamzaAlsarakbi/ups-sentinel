import { describe, it, expect, vi } from 'vitest';
import crypto from 'node:crypto';
import {
	generateVapidKeys,
	validateVapidKeys,
	isValidVapidSubject,
	validatePushEndpoint,
	validatePushKeys,
	createVapidAuthHeader,
	encryptWebPushPayload,
	sendWebPush
} from './webpush';

// Helper to decrypt an RFC 8291 aes128gcm payload with the receiver's private key.
function decryptAes128Gcm(
	body: Buffer,
	uaPrivateKeyB64u: string,
	uaPublicKeyB64u: string,
	authSecretB64u: string
): Buffer {
	const salt = body.subarray(0, 16);
	const rs = body.readUInt32BE(16);
	expect(rs).toBe(4096);
	const idLen = body[20];
	expect(idLen).toBe(65);
	const asPub = body.subarray(21, 21 + idLen);
	const ciphertextAndTag = body.subarray(21 + idLen);
	const ciphertext = ciphertextAndTag.subarray(0, ciphertextAndTag.length - 16);
	const tag = ciphertextAndTag.subarray(ciphertextAndTag.length - 16);

	const ecdh = crypto.createECDH('prime256v1');
	ecdh.setPrivateKey(Buffer.from(uaPrivateKeyB64u, 'base64url'));
	const ecdhSecret = ecdh.computeSecret(asPub);

	const uaPub = Buffer.from(uaPublicKeyB64u, 'base64url');
	const authSecret = Buffer.from(authSecretB64u, 'base64url');
	const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0', 'utf8'), uaPub, asPub]);
	const ikm = Buffer.from(crypto.hkdfSync('sha256', ecdhSecret, authSecret, keyInfo, 32));
	const cek = Buffer.from(
		crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0', 'utf8'), 16)
	);
	const nonce = Buffer.from(
		crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0', 'utf8'), 12)
	);

	const decipher = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
	decipher.setAuthTag(tag);
	const padded = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
	// Trim trailing 0x00 padding and single 0x02 delimiter
	let end = padded.length - 1;
	while (end >= 0 && padded[end] === 0) end--;
	expect(padded[end]).toBe(2);
	return padded.subarray(0, end);
}

describe('VAPID keys and subject validation', () => {
	it('generates valid P-256 VAPID key pairs and detects mismatches or malformed keys', () => {
		const pair = generateVapidKeys();
		expect(Buffer.from(pair.publicKey, 'base64url')).toHaveLength(65);
		expect(Buffer.from(pair.publicKey, 'base64url')[0]).toBe(0x04);
		expect(Buffer.from(pair.privateKey, 'base64url')).toHaveLength(32);
		expect(validateVapidKeys(pair.publicKey, pair.privateKey)).toBe(true);

		const other = generateVapidKeys();
		expect(validateVapidKeys(pair.publicKey, other.privateKey)).toBe(false);
		expect(validateVapidKeys('short', pair.privateKey)).toBe(false);
		expect(validateVapidKeys(pair.publicKey, 'short')).toBe(false);

		const badPrefix = Buffer.from(pair.publicKey, 'base64url');
		badPrefix[0] = 0x02;
		expect(validateVapidKeys(badPrefix.toString('base64url'), pair.privateKey)).toBe(false);
	});

	it('validates VAPID subjects per RFC 8292 and Apple APNs rules', () => {
		expect(isValidVapidSubject('mailto:ups-sentinel@example.com')).toBe(true);
		expect(isValidVapidSubject('https://ups.example.com')).toBe(true);
		expect(isValidVapidSubject('https://ups.example.com/status')).toBe(true);

		for (const bad of [
			'',
			'http://ups.example.com',
			'https://localhost',
			'https://localhost.',
			'https://127.0.0.1',
			'https://192.168.1.5',
			'https://[::1]',
			'https://intranet',
			'mailto:admin@localhost',
			'mailto:admin@localhost.',
			'mailto:admin@local',
			'mailto:has space@example.com',
			'mailto:@example.com',
			'mailto:admin@',
			'ftp://example.com'
		]) {
			expect(isValidVapidSubject(bad), bad).toBe(false);
		}
	});

	it('signs verifiable ES256 VAPID JWT headers in IEEE P1363 format', () => {
		const keys = generateVapidKeys();
		const nowSec = 1_700_000_000;
		const header = createVapidAuthHeader(
			'https://web.push.apple.com/QB123456',
			'mailto:ops@example.com',
			keys,
			nowSec
		);

		expect(header).toMatch(/^vapid t=[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+, k=/);
		const match = header.match(/^vapid t=([^,]+), k=(.+)$/)!;
		expect(match[2]).toBe(keys.publicKey);

		const [hB64, pB64, sigB64] = match[1].split('.');
		expect(JSON.parse(Buffer.from(hB64, 'base64url').toString('utf8'))).toEqual({
			typ: 'JWT',
			alg: 'ES256'
		});
		expect(JSON.parse(Buffer.from(pB64, 'base64url').toString('utf8'))).toEqual({
			aud: 'https://web.push.apple.com',
			exp: nowSec + 43200,
			sub: 'mailto:ops@example.com'
		});

		const pubRaw = Buffer.from(keys.publicKey, 'base64url');
		const pubKey = crypto.createPublicKey({
			key: {
				kty: 'EC',
				crv: 'P-256',
				x: pubRaw.subarray(1, 33).toString('base64url'),
				y: pubRaw.subarray(33, 65).toString('base64url')
			},
			format: 'jwk'
		});
		const sig = Buffer.from(sigB64, 'base64url');
		expect(sig).toHaveLength(64);
		expect(
			crypto.verify(
				'sha256',
				Buffer.from(`${hB64}.${pB64}`),
				{ key: pubKey, dsaEncoding: 'ieee-p1363' },
				sig
			)
		).toBe(true);
	});
});

describe('endpoint SSRF and subscription key validation', () => {
	it('accepts public HTTPS push endpoints and rejects insecure, private, local, or credentialed URLs', () => {
		expect(validatePushEndpoint('https://web.push.apple.com/QB123')).toBe(true);
		expect(validatePushEndpoint('https://fcm.googleapis.com/fcm/send/xyz')).toBe(true);
		expect(validatePushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc')).toBe(
			true
		);

		const rejected = [
			'',
			'http://web.push.apple.com/QB123',
			'https://user:pass@web.push.apple.com/QB123',
			'https://web.push.apple.com/' + 'a'.repeat(2050),
			'https://localhost/push',
			'https://localhost./push',
			'https://ups.local/push',
			'https://printer.local./push',
			'https://svc.internal/push',
			'https://svc.internal./push',
			'https://127.0.0.1/push',
			'https://127.255.255.254/push',
			'https://10.0.0.1/push',
			'https://172.16.0.1/push',
			'https://172.31.255.254/push',
			'https://192.168.1.10/push',
			'https://169.254.169.254/latest/meta-data',
			'https://0.0.0.0/push',
			'https://100.64.0.1/push',
			'https://100.127.255.254/push',
			'https://[::]/push',
			'https://[::1]/push',
			'https://[fc00::1]/push',
			'https://[fd12:3456::1]/push',
			'https://[fe80::1]/push',
			'https://[::ffff:127.0.0.1]/push',
			'https://[::ffff:192.168.1.1]/push',
			'not-a-url'
		];
		for (const url of rejected) {
			expect(validatePushEndpoint(url), url).toBe(false);
		}
		// Public IPv4 outside private ranges (e.g. 172.32.0.1 or 100.128.0.1) is allowed
		expect(validatePushEndpoint('https://172.32.0.1/push')).toBe(true);
		expect(validatePushEndpoint('https://100.128.0.1/push')).toBe(true);
	});

	it('validates p256dh point on prime256v1 and 16-byte auth secret', () => {
		const ecdh = crypto.createECDH('prime256v1');
		ecdh.generateKeys();
		const p256dh = ecdh.getPublicKey().toString('base64url');
		const auth = crypto.randomBytes(16).toString('base64url');

		expect(validatePushKeys({ p256dh, auth })).toBe(true);
		expect(validatePushKeys({ p256dh: 'short', auth })).toBe(false);
		expect(validatePushKeys({ p256dh, auth: crypto.randomBytes(15).toString('base64url') })).toBe(
			false
		);

		// 65 bytes with 0x04 prefix but invalid curve point (all zeros)
		const badPoint = Buffer.alloc(65, 0);
		badPoint[0] = 0x04;
		expect(validatePushKeys({ p256dh: badPoint.toString('base64url'), auth })).toBe(false);
	});
});

describe('RFC 8291 aes128gcm encryption', () => {
	it('matches RFC 8291 Section 5 test vector byte-for-byte', () => {
		const uaPublic =
			'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
		const uaPrivate = 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94';
		const authSecret = 'BTBZMqHH6r4Tts7J_aSIgg';
		const asPrivate = Buffer.from('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', 'base64url');
		const salt = Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url');
		const plaintext = 'When I grow up, I want to be a watermelon';

		const encrypted = encryptWebPushPayload(plaintext, uaPublic, authSecret, {
			salt,
			ephemeralPrivateKey: asPrivate
		});

		const expected =
			'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml' +
			'mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT' +
			'pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN';

		expect(encrypted.toString('base64url')).toBe(expected);
		expect(decryptAes128Gcm(encrypted, uaPrivate, uaPublic, authSecret).toString('utf8')).toBe(
			plaintext
		);
	});

	it('round-trips arbitrary UTF-8 payloads with random ephemeral keys and salt', () => {
		const ua = crypto.createECDH('prime256v1');
		ua.generateKeys();
		const uaPub = ua.getPublicKey().toString('base64url');
		const uaPriv = ua.getPrivateKey().toString('base64url');
		const auth = crypto.randomBytes(16).toString('base64url');
		const message = JSON.stringify({
			title: 'UPS on battery',
			body: 'Charge 82% · 34m left · Load 28%'
		});

		const encrypted = encryptWebPushPayload(message, uaPub, auth);
		const decrypted = decryptAes128Gcm(encrypted, uaPriv, uaPub, auth);
		expect(decrypted.toString('utf8')).toBe(message);
	});

	it('rejects payloads exceeding 3800 UTF-8 bytes', () => {
		const ua = crypto.createECDH('prime256v1');
		ua.generateKeys();
		const uaPub = ua.getPublicKey().toString('base64url');
		const auth = crypto.randomBytes(16).toString('base64url');

		expect(() => encryptWebPushPayload('a'.repeat(3801), uaPub, auth)).toThrow(/3800/);
	});
});

describe('sendWebPush', () => {
	function mkSub(endpoint = 'https://web.push.apple.com/QBTestEndpoint') {
		const ua = crypto.createECDH('prime256v1');
		ua.generateKeys();
		return {
			endpoint,
			keys: {
				p256dh: ua.getPublicKey().toString('base64url'),
				auth: crypto.randomBytes(16).toString('base64url')
			}
		};
	}

	it('sends encrypted payload with RFC 8030 / 8292 headers and returns ok on 201', async () => {
		const keys = generateVapidKeys();
		const sub = mkSub();
		const fetchFn = vi.fn<typeof fetch>(async () => new Response(null, { status: 201 }));

		const res = await sendWebPush(
			sub,
			{ title: 'UPS Sentinel', body: 'Test alert', urgent: true },
			{ ...keys, subject: 'mailto:ops@example.com' },
			{ ttl: 600, urgency: 'high', fetchFn }
		);

		expect(res).toEqual({ ok: true, status: 201, gone: false });
		expect(fetchFn).toHaveBeenCalledOnce();
		const [url, init] = fetchFn.mock.calls[0];
		expect(url).toBe(sub.endpoint);
		expect(init?.method).toBe('POST');
		expect(init?.redirect).toBe('error');
		expect(init?.signal).toBeInstanceOf(AbortSignal);
		const headers = init?.headers as Record<string, string>;
		expect(headers['Content-Type']).toBe('application/octet-stream');
		expect(headers['Content-Encoding']).toBe('aes128gcm');
		expect(headers['TTL']).toBe('600');
		expect(headers['Urgency']).toBe('high');
		expect(headers['Authorization']).toMatch(/^vapid t=.+, k=/);
	});

	it('marks 404 and 410 responses as gone, handles 500 errors, network failures, and rejects SSRF endpoints', async () => {
		const keys = generateVapidKeys();
		const vapid = { ...keys, subject: 'mailto:ops@example.com' };

		for (const status of [404, 410]) {
			const res = await sendWebPush(mkSub(), { title: 'T', body: 'B' }, vapid, {
				fetchFn: async () => new Response('Gone', { status })
			});
			expect(res).toMatchObject({ ok: false, status, gone: true });
		}

		const err500 = await sendWebPush(mkSub(), { title: 'T', body: 'B' }, vapid, {
			fetchFn: async () => new Response('Internal error', { status: 500 })
		});
		expect(err500).toMatchObject({ ok: false, status: 500, gone: false });
		expect(err500.error).toContain('500');

		const netErr = await sendWebPush(mkSub(), { title: 'T', body: 'B' }, vapid, {
			fetchFn: async () => {
				throw new Error('The operation was aborted due to timeout');
			}
		});
		expect(netErr).toMatchObject({ ok: false, status: 0, gone: false });
		expect(netErr.error).toContain('timeout');

		const fetchSpy = vi.fn();
		const blocked = await sendWebPush(
			mkSub('https://127.0.0.1/evil'),
			{ title: 'T', body: 'B' },
			vapid,
			{ fetchFn: fetchSpy }
		);
		expect(blocked).toMatchObject({ ok: false, status: 0, gone: false });
		expect(fetchSpy).not.toHaveBeenCalled();
	});
});
