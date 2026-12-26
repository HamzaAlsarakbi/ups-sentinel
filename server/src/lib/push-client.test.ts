import { describe, it, expect } from 'vitest';
import {
	detectPushEnvironment,
	urlBase64ToUint8Array,
	arrayBufferToBase64Url,
	sha256Hex,
	extractSubscriptionPayload,
	type PushEnvInput
} from './push-client';

function baseEnv(over: Partial<PushEnvInput> = {}): PushEnvInput {
	return {
		isSecureContext: true,
		userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
		platform: 'Linux x86_64',
		maxTouchPoints: 0,
		isStandalone: false,
		hasServiceWorker: true,
		hasPushManager: true,
		hasNotification: true,
		permission: 'default',
		serverConfigured: true,
		serverError: null,
		serverVapidPublicKey: 'VAPID_PUB_KEY',
		localSubscription: null,
		localEndpointHash: null,
		serverSubscriptionHashes: [],
		...over
	};
}

describe('detectPushEnvironment', () => {
	it('reports insecure-context on plain HTTP with isIos flag', () => {
		const desktop = detectPushEnvironment(baseEnv({ isSecureContext: false }));
		expect(desktop).toEqual({ state: 'insecure-context', isIos: false, isIosChrome: false });

		const iphone = detectPushEnvironment(
			baseEnv({
				isSecureContext: false,
				userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) Safari/604.1'
			})
		);
		expect(iphone).toEqual({ state: 'insecure-context', isIos: true, isIosChrome: false });
	});

	it('reports ios-needs-install on iPhone Safari, iPhone Chrome (CriOS), and iPadOS MacIntel + touch', () => {
		const safari = detectPushEnvironment(
			baseEnv({
				userAgent:
					'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Version/17.4 Mobile/15E148 Safari/604.1',
				isStandalone: false,
				hasPushManager: false,
				hasNotification: false
			})
		);
		expect(safari).toEqual({ state: 'ios-needs-install', isIos: true, isIosChrome: false });

		const iosChrome = detectPushEnvironment(
			baseEnv({
				userAgent:
					'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 CriOS/126.0.6478.35 Mobile/15E148 Safari/604.1',
				isStandalone: false,
				hasPushManager: false,
				hasNotification: false
			})
		);
		expect(iosChrome).toEqual({ state: 'ios-needs-install', isIos: true, isIosChrome: true });

		const ipad = detectPushEnvironment(
			baseEnv({
				userAgent:
					'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.4 Safari/605.1.15',
				platform: 'MacIntel',
				maxTouchPoints: 5,
				isStandalone: false,
				hasPushManager: false
			})
		);
		expect(ipad).toEqual({ state: 'ios-needs-install', isIos: true, isIosChrome: false });
	});

	it('proceeds past ios-needs-install when launched in iOS standalone mode', () => {
		const res = detectPushEnvironment(
			baseEnv({
				userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) Safari/604.1',
				isStandalone: true
			})
		);
		expect(res.state).toBe('ready');
		expect(res.isIos).toBe(true);
	});

	it('reports unsupported, permission-denied, server-error, stale-vapid, not-registered, subscribed, and ready', () => {
		expect(detectPushEnvironment(baseEnv({ hasPushManager: false })).state).toBe('unsupported');
		expect(detectPushEnvironment(baseEnv({ permission: 'denied' })).state).toBe(
			'permission-denied'
		);
		expect(
			detectPushEnvironment(baseEnv({ serverConfigured: false, serverError: 'Bad VAPID' })).state
		).toBe('server-error');

		expect(
			detectPushEnvironment(
				baseEnv({
					localSubscription: {
						endpoint: 'https://web.push.apple.com/1',
						applicationServerKey: 'OLD_KEY'
					},
					localEndpointHash: 'h1',
					serverSubscriptionHashes: ['h1']
				})
			).state
		).toBe('stale-vapid');

		expect(
			detectPushEnvironment(
				baseEnv({
					localSubscription: {
						endpoint: 'https://web.push.apple.com/1',
						applicationServerKey: 'VAPID_PUB_KEY'
					},
					localEndpointHash: 'h1',
					serverSubscriptionHashes: ['other-hash']
				})
			).state
		).toBe('not-registered');

		expect(
			detectPushEnvironment(
				baseEnv({
					localSubscription: {
						endpoint: 'https://web.push.apple.com/1',
						applicationServerKey: 'VAPID_PUB_KEY'
					},
					localEndpointHash: 'h1',
					serverSubscriptionHashes: ['h1']
				})
			).state
		).toBe('subscribed');

		expect(detectPushEnvironment(baseEnv()).state).toBe('ready');
	});
});

describe('encoding and subscription payload helpers', () => {
	it('round-trips base64url <-> Uint8Array and hashes strings with sha256Hex', async () => {
		const raw = new Uint8Array([0, 1, 2, 251, 252, 253, 254, 255]);
		const b64 = arrayBufferToBase64Url(raw.buffer);
		expect(b64).not.toMatch(/[+/=]/);
		expect(urlBase64ToUint8Array(b64)).toEqual(raw);

		const digest = await sha256Hex('https://web.push.apple.com/test');
		expect(digest).toMatch(/^[0-9a-f]{64}$/);
	});

	it('extracts subscription payload from toJSON() and falls back to getKey()', () => {
		const fromJson = extractSubscriptionPayload({
			endpoint: 'https://web.push.apple.com/1',
			toJSON: () => ({ keys: { p256dh: 'pub-json', auth: 'auth-json' } }),
			getKey: () => null
		});
		expect(fromJson).toEqual({
			endpoint: 'https://web.push.apple.com/1',
			keys: { p256dh: 'pub-json', auth: 'auth-json' }
		});

		const pBuf = new Uint8Array([4, 1, 2, 3]).buffer;
		const aBuf = new Uint8Array([9, 8, 7]).buffer;
		const fromGetKey = extractSubscriptionPayload({
			endpoint: 'https://fcm.googleapis.com/1',
			toJSON: () => ({}),
			getKey: (name) => (name === 'p256dh' ? pBuf : aBuf)
		});
		expect(fromGetKey).toEqual({
			endpoint: 'https://fcm.googleapis.com/1',
			keys: {
				p256dh: arrayBufferToBase64Url(pBuf),
				auth: arrayBufferToBase64Url(aBuf)
			}
		});
	});
});
