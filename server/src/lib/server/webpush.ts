import crypto from 'node:crypto';
import net from 'node:net';
import type { VapidKeyPair } from '$lib/types';

const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const MAX_PAYLOAD_BYTES = 3800;
const MAX_ENDPOINT_LENGTH = 2048;
const DEFAULT_TTL_SEC = 3600;
const REQUEST_TIMEOUT_MS = 10_000;

function decodeBase64Url(input: string): Buffer | null {
	if (typeof input !== 'string' || !input || !BASE64URL_RE.test(input)) return null;
	try {
		return Buffer.from(input, 'base64url');
	} catch {
		return null;
	}
}

export function generateVapidKeys(): VapidKeyPair {
	const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
	const jwk = privateKey.export({ format: 'jwk' });
	const x = Buffer.from(jwk.x!, 'base64url');
	const y = Buffer.from(jwk.y!, 'base64url');
	const d = Buffer.from(jwk.d!, 'base64url');
	const pubRaw = Buffer.concat([Buffer.from([0x04]), x, y]);
	return {
		publicKey: pubRaw.toString('base64url'),
		privateKey: d.toString('base64url')
	};
}

export function validateVapidKeys(publicKey: string, privateKey: string): boolean {
	const pub = decodeBase64Url(publicKey);
	const priv = decodeBase64Url(privateKey);
	if (!pub || !priv || pub.length !== 65 || pub[0] !== 0x04 || priv.length !== 32) {
		return false;
	}
	try {
		const ecdh = crypto.createECDH('prime256v1');
		ecdh.setPrivateKey(priv);
		const derived = ecdh.getPublicKey();
		return derived.length === pub.length && crypto.timingSafeEqual(derived, pub);
	} catch {
		return false;
	}
}

export function isValidVapidSubject(subject: string): boolean {
	if (typeof subject !== 'string' || !subject || /[\s\p{Cc}]/u.test(subject)) return false;

	if (subject.startsWith('mailto:')) {
		const addr = subject.slice('mailto:'.length);
		const parts = addr.split('@');
		if (parts.length !== 2) return false;
		const [user, host] = parts;
		if (!user || !host) return false;
		const lower = host.toLowerCase().replace(/\.+$/, '');
		if (
			!lower ||
			lower === 'localhost' ||
			lower.endsWith('.local') ||
			!lower.includes('.') ||
			net.isIP(lower) !== 0
		) {
			return false;
		}
		return /^[a-z0-9.-]+$/.test(lower) && !lower.startsWith('.') && !lower.endsWith('.');
	}

	if (subject.startsWith('https://')) {
		try {
			const u = new URL(subject);
			if (u.protocol !== 'https:' || u.username || u.password) return false;
			const bare = u.hostname
				.toLowerCase()
				.replace(/^\[|\]$/g, '')
				.replace(/\.+$/, '');
			if (
				!bare ||
				bare === 'localhost' ||
				bare.endsWith('.local') ||
				!bare.includes('.') ||
				net.isIP(bare) !== 0
			) {
				return false;
			}
			return true;
		} catch {
			return false;
		}
	}

	return false;
}

function isBlockedIpv4(ip: string): boolean {
	const parts = ip.split('.').map(Number);
	if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
		return true;
	}
	const [a, b] = parts;
	return (
		a === 0 ||
		a === 10 ||
		a === 127 ||
		(a === 169 && b === 254) ||
		(a === 172 && b >= 16 && b <= 31) ||
		(a === 192 && b === 168) ||
		(a === 100 && b >= 64 && b <= 127)
	);
}

function isBlockedIpv6(ip: string): boolean {
	const lower = ip.toLowerCase();
	if (lower === '::' || lower === '::1' || lower.startsWith('::ffff:')) return true;
	const firstHex = lower.split(':')[0];
	if (firstHex) {
		const val = Number.parseInt(firstHex, 16);
		if (!Number.isNaN(val)) {
			// fc00::/7 (unique local) and fe80::/10 (link-local)
			if ((val & 0xfe00) === 0xfc00 || (val & 0xffc0) === 0xfe80) return true;
		}
	}
	// Check expanded form for :: or ::1 variants such as 0:0:0:0:0:0:0:0
	const groups = lower.split(':').filter((g) => g.length > 0);
	if (groups.every((g) => /^0+$/.test(g))) return true;
	return false;
}

export function validatePushEndpoint(endpoint: string): boolean {
	if (typeof endpoint !== 'string' || !endpoint || endpoint.length > MAX_ENDPOINT_LENGTH) {
		return false;
	}
	let u: URL;
	try {
		u = new URL(endpoint);
	} catch {
		return false;
	}
	if (u.protocol !== 'https:' || u.username || u.password) return false;

	const host = u.hostname
		.toLowerCase()
		.replace(/^\[|\]$/g, '')
		.replace(/\.+$/, '');
	if (!host) return false;
	if (
		host === 'localhost' ||
		host.endsWith('.localhost') ||
		host.endsWith('.local') ||
		host.endsWith('.internal')
	) {
		return false;
	}

	const ipKind = net.isIP(host);
	if (ipKind === 4) return !isBlockedIpv4(host);
	if (ipKind === 6) return !isBlockedIpv6(host);
	return true;
}

export function validatePushKeys(
	keys: { p256dh: string; auth: string } | null | undefined
): boolean {
	if (!keys || typeof keys !== 'object') return false;
	const p256dh = decodeBase64Url(keys.p256dh);
	const auth = decodeBase64Url(keys.auth);
	if (!p256dh || !auth || p256dh.length !== 65 || p256dh[0] !== 0x04 || auth.length !== 16) {
		return false;
	}
	try {
		crypto.createPublicKey({
			key: {
				kty: 'EC',
				crv: 'P-256',
				x: p256dh.subarray(1, 33).toString('base64url'),
				y: p256dh.subarray(33, 65).toString('base64url')
			},
			format: 'jwk'
		});
		return true;
	} catch {
		return false;
	}
}

export function createVapidAuthHeader(
	endpoint: string,
	subject: string,
	vapidKeys: VapidKeyPair,
	nowSec?: number
): string {
	const aud = new URL(endpoint).origin;
	const exp = (nowSec ?? Math.floor(Date.now() / 1000)) + 43200;
	const header = Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })).toString('base64url');
	const payload = Buffer.from(JSON.stringify({ aud, exp, sub: subject })).toString('base64url');
	const signingInput = `${header}.${payload}`;

	const pubRaw = Buffer.from(vapidKeys.publicKey, 'base64url');
	const key = crypto.createPrivateKey({
		key: {
			kty: 'EC',
			crv: 'P-256',
			x: pubRaw.subarray(1, 33).toString('base64url'),
			y: pubRaw.subarray(33, 65).toString('base64url'),
			d: vapidKeys.privateKey
		},
		format: 'jwk'
	});

	const sig = crypto.sign('sha256', Buffer.from(signingInput, 'utf8'), {
		key,
		dsaEncoding: 'ieee-p1363'
	});
	return `vapid t=${signingInput}.${sig.toString('base64url')}, k=${vapidKeys.publicKey}`;
}

export interface EncryptOptions {
	salt?: Buffer;
	ephemeralPrivateKey?: Buffer;
}

export function encryptWebPushPayload(
	plaintext: string | Buffer,
	p256dh: string,
	auth: string,
	opts?: EncryptOptions
): Buffer {
	const plaintextBuf = typeof plaintext === 'string' ? Buffer.from(plaintext, 'utf8') : plaintext;
	if (plaintextBuf.length > MAX_PAYLOAD_BYTES) {
		throw new Error(`Web Push payload exceeds ${MAX_PAYLOAD_BYTES} bytes`);
	}

	const uaPub = decodeBase64Url(p256dh);
	const authSecret = decodeBase64Url(auth);
	if (!uaPub || !authSecret || !validatePushKeys({ p256dh, auth })) {
		throw new Error('Invalid Web Push subscription keys');
	}

	const asEcdh = crypto.createECDH('prime256v1');
	if (opts?.ephemeralPrivateKey) {
		asEcdh.setPrivateKey(opts.ephemeralPrivateKey);
	} else {
		asEcdh.generateKeys();
	}
	const asPub = asEcdh.getPublicKey();
	const ecdhSecret = asEcdh.computeSecret(uaPub);
	const salt = opts?.salt ?? crypto.randomBytes(16);

	const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0', 'utf8'), uaPub, asPub]);
	const ikm = Buffer.from(crypto.hkdfSync('sha256', ecdhSecret, authSecret, keyInfo, 32));
	const cek = Buffer.from(
		crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0', 'utf8'), 16)
	);
	const nonce = Buffer.from(
		crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0', 'utf8'), 12)
	);

	const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
	const record = Buffer.concat([plaintextBuf, Buffer.from([0x02])]);
	const encrypted = Buffer.concat([cipher.update(record), cipher.final(), cipher.getAuthTag()]);

	const header = Buffer.alloc(21 + asPub.length);
	salt.copy(header, 0);
	header.writeUInt32BE(4096, 16);
	header[20] = asPub.length;
	asPub.copy(header, 21);

	return Buffer.concat([header, encrypted]);
}

export interface WebPushSubscriptionTarget {
	endpoint: string;
	keys: {
		p256dh: string;
		auth: string;
	};
}

export interface WebPushPayload {
	title: string;
	body: string;
	tag?: string;
	url?: string;
	urgent?: boolean;
}

export interface VapidConfig extends VapidKeyPair {
	subject: string;
}

export interface SendWebPushOptions {
	ttl?: number;
	urgency?: 'high' | 'normal';
	fetchFn?: typeof fetch;
}

export interface SendWebPushResult {
	ok: boolean;
	status: number;
	gone: boolean;
	error?: string;
}

export async function sendWebPush(
	subscription: WebPushSubscriptionTarget,
	payload: WebPushPayload,
	vapid: VapidConfig,
	opts?: SendWebPushOptions
): Promise<SendWebPushResult> {
	if (!validatePushEndpoint(subscription.endpoint)) {
		return { ok: false, status: 0, gone: false, error: 'Blocked or invalid push endpoint' };
	}
	if (!validatePushKeys(subscription.keys)) {
		return { ok: false, status: 0, gone: false, error: 'Invalid subscription keys' };
	}

	let body: Buffer;
	let authorization: string;
	try {
		body = encryptWebPushPayload(
			JSON.stringify(payload),
			subscription.keys.p256dh,
			subscription.keys.auth
		);
		authorization = createVapidAuthHeader(subscription.endpoint, vapid.subject, vapid);
	} catch (err) {
		return { ok: false, status: 0, gone: false, error: (err as Error).message };
	}

	const doFetch = opts?.fetchFn ?? fetch;
	try {
		const res = await doFetch(subscription.endpoint, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/octet-stream',
				'Content-Encoding': 'aes128gcm',
				TTL: String(opts?.ttl ?? DEFAULT_TTL_SEC),
				Urgency: opts?.urgency ?? 'normal',
				Authorization: authorization
			},
			body: new Uint8Array(body),
			redirect: 'error',
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
		});

		if (res.status >= 200 && res.status < 300) {
			return { ok: true, status: res.status, gone: false };
		}
		const gone = res.status === 404 || res.status === 410;
		return {
			ok: false,
			status: res.status,
			gone,
			error: `HTTP ${res.status} from push service`
		};
	} catch (err) {
		return {
			ok: false,
			status: 0,
			gone: false,
			error: (err as Error).message || 'Push request failed'
		};
	}
}
