export type PushEnvironmentState =
	| 'insecure-context'
	| 'ios-needs-install'
	| 'unsupported'
	| 'permission-denied'
	| 'server-error'
	| 'stale-vapid'
	| 'not-registered'
	| 'subscribed'
	| 'ready';

export interface LocalPushSubscriptionInfo {
	endpoint: string;
	applicationServerKey: string | null;
}

export interface PushEnvInput {
	isSecureContext: boolean;
	userAgent: string;
	platform: string;
	maxTouchPoints: number;
	isStandalone: boolean;
	hasServiceWorker: boolean;
	hasPushManager: boolean;
	hasNotification: boolean;
	permission: NotificationPermission | 'unsupported';
	serverConfigured: boolean;
	serverError: string | null;
	serverVapidPublicKey: string | null;
	localSubscription: LocalPushSubscriptionInfo | null;
	localEndpointHash: string | null;
	serverSubscriptionHashes: string[];
}

export interface PushEnvironmentResult {
	state: PushEnvironmentState;
	isIos: boolean;
	isIosChrome: boolean;
}

export function isIosDevice(userAgent: string, platform: string, maxTouchPoints: number): boolean {
	if (/iPhone|iPad|iPod/i.test(userAgent)) return true;
	return platform === 'MacIntel' && maxTouchPoints > 1;
}

export function detectPushEnvironment(env: PushEnvInput): PushEnvironmentResult {
	const isIos = isIosDevice(env.userAgent, env.platform, env.maxTouchPoints);
	const isIosChrome = isIos && /CriOS\//i.test(env.userAgent);

	if (!env.isSecureContext) {
		return { state: 'insecure-context', isIos, isIosChrome };
	}

	if (isIos && !env.isStandalone) {
		return { state: 'ios-needs-install', isIos, isIosChrome };
	}

	if (!env.hasServiceWorker || !env.hasPushManager || !env.hasNotification) {
		return { state: 'unsupported', isIos, isIosChrome };
	}

	if (env.permission === 'denied') {
		return { state: 'permission-denied', isIos, isIosChrome };
	}

	if (!env.serverConfigured || !env.serverVapidPublicKey || env.serverError) {
		return { state: 'server-error', isIos, isIosChrome };
	}

	if (env.localSubscription) {
		if (
			env.localSubscription.applicationServerKey &&
			env.localSubscription.applicationServerKey !== env.serverVapidPublicKey
		) {
			return { state: 'stale-vapid', isIos, isIosChrome };
		}
		if (!env.localEndpointHash || !env.serverSubscriptionHashes.includes(env.localEndpointHash)) {
			return { state: 'not-registered', isIos, isIosChrome };
		}
		return { state: 'subscribed', isIos, isIosChrome };
	}

	return { state: 'ready', isIos, isIosChrome };
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
	const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
	const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
	const raw = atob(base64);
	const out = new Uint8Array(new ArrayBuffer(raw.length));
	for (let i = 0; i < raw.length; i++) {
		out[i] = raw.charCodeAt(i);
	}
	return out;
}

export function arrayBufferToBase64Url(buf: ArrayBuffer | ArrayBufferView): string {
	const bytes =
		buf instanceof Uint8Array
			? buf
			: ArrayBuffer.isView(buf)
				? new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
				: new Uint8Array(buf);
	let binary = '';
	for (let i = 0; i < bytes.length; i++) {
		binary += String.fromCharCode(bytes[i]);
	}
	return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export async function sha256Hex(text: string): Promise<string> {
	const encoded = new TextEncoder().encode(text);
	const digest = await crypto.subtle.digest('SHA-256', encoded);
	const bytes = new Uint8Array(digest);
	let hex = '';
	for (let i = 0; i < bytes.length; i++) {
		hex += bytes[i].toString(16).padStart(2, '0');
	}
	return hex;
}

export interface BrowserPushSubscriptionLike {
	endpoint: string;
	toJSON?: () => { keys?: { p256dh?: string; auth?: string } };
	getKey?: (name: 'p256dh' | 'auth') => ArrayBuffer | null;
}

export function extractSubscriptionPayload(sub: BrowserPushSubscriptionLike): {
	endpoint: string;
	keys: { p256dh: string; auth: string };
} {
	const json = sub.toJSON?.() ?? {};
	const p256dhKey = sub.getKey?.('p256dh');
	const authKey = sub.getKey?.('auth');
	const p256dh = json.keys?.p256dh || (p256dhKey ? arrayBufferToBase64Url(p256dhKey) : '');
	const auth = json.keys?.auth || (authKey ? arrayBufferToBase64Url(authKey) : '');
	return {
		endpoint: sub.endpoint,
		keys: { p256dh, auth }
	};
}
