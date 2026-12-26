import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, fireEvent, screen, waitFor } from '@testing-library/svelte';
import type { PushPublicState, PushSettings } from '$lib/types';
import PushNotificationsPanel from './PushNotificationsPanel.svelte';

function defaultPushSettings(over: Partial<PushSettings> = {}): PushSettings {
	return {
		enabled: true,
		events: {
			onBattery: true,
			lowBattery: true,
			powerRestored: true,
			replaceBattery: true,
			upsUnreachable: true,
			shutdownTriggered: true
		},
		...over
	};
}

function defaultPushState(over: Partial<PushPublicState> = {}): PushPublicState {
	return {
		configured: true,
		vapidPublicKey:
			'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
		error: null,
		subscriptions: [],
		...over
	};
}

function setNavigatorProps(props: Record<string, unknown>) {
	for (const [k, v] of Object.entries(props)) {
		Object.defineProperty(navigator, k, { configurable: true, value: v });
	}
}

beforeEach(() => {
	Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
	setNavigatorProps({
		userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/126.0.0.0 Safari/537.36',
		platform: 'Linux x86_64',
		maxTouchPoints: 0,
		standalone: false
	});
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('PushNotificationsPanel', () => {
	it('shows loading skeleton without flashing server-error alert when pushState is null', () => {
		render(PushNotificationsPanel, {
			props: {
				pushState: null,
				pushSettings: null,
				onPatchPushSettings: vi.fn(),
				onRefresh: vi.fn().mockResolvedValue(undefined)
			}
		});

		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
		expect(screen.queryByText('VAPID key configuration error')).not.toBeInTheDocument();
		expect(screen.getByText('Syncing…')).toBeInTheDocument();
	});

	it('shows HTTPS setup guidance on plain HTTP without throwing', async () => {
		Object.defineProperty(window, 'isSecureContext', { configurable: true, value: false });
		render(PushNotificationsPanel, {
			props: {
				pushState: defaultPushState(),
				pushSettings: defaultPushSettings(),
				onPatchPushSettings: vi.fn(),
				onRefresh: vi.fn().mockResolvedValue(undefined)
			}
		});

		await waitFor(() =>
			expect(screen.getByText('HTTPS is required for Web Push')).toBeInTheDocument()
		);
		expect(screen.getByText(/COOKIE_SECURE=true/)).toBeInTheDocument();
	});

	it('shows iOS Chrome top-right Share guide when opened in CriOS outside standalone mode', async () => {
		setNavigatorProps({
			userAgent:
				'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) CriOS/126.0.0.0 Mobile/15E148 Safari/604.1'
		});
		render(PushNotificationsPanel, {
			props: {
				pushState: defaultPushState(),
				pushSettings: defaultPushSettings(),
				onPatchPushSettings: vi.fn(),
				onRefresh: vi.fn().mockResolvedValue(undefined)
			}
		});

		await waitFor(() =>
			expect(screen.getByText('Add to Home Screen from Chrome on iOS (16.4+)')).toBeInTheDocument()
		);
		expect(screen.getByText(/top-right of Chrome/)).toBeInTheDocument();
	});

	it('calls Notification.requestPermission() synchronously before any fetch and waits for active SW before subscribing', async () => {
		const callOrder: string[] = [];
		const subObj = {
			endpoint: 'https://fcm.googleapis.com/fcm/send/dev-1',
			options: { applicationServerKey: null },
			toJSON: () => ({ keys: { p256dh: 'p256dh-val', auth: 'auth-val' } }),
			getKey: () => null,
			unsubscribe: vi.fn().mockResolvedValue(true)
		};
		const activePushManager = {
			getSubscription: vi.fn().mockResolvedValue(null),
			subscribe: vi.fn(async () => {
				callOrder.push('subscribe');
				return subObj;
			})
		};
		const installingReg = {
			active: null,
			pushManager: {
				getSubscription: vi.fn().mockResolvedValue(null),
				subscribe: vi.fn().mockRejectedValue(new Error('InvalidStateError: no active worker'))
			}
		};
		const activeReg = { active: { state: 'activated' }, pushManager: activePushManager };

		setNavigatorProps({
			serviceWorker: {
				register: vi.fn().mockResolvedValue(installingReg),
				ready: Promise.resolve(activeReg).then((r) => {
					callOrder.push('sw.ready');
					return r;
				}),
				getRegistration: vi.fn().mockResolvedValue(activeReg),
				addEventListener: vi.fn(),
				removeEventListener: vi.fn()
			}
		});
		Object.defineProperty(window, 'PushManager', { configurable: true, value: function () {} });
		const requestPermission = vi.fn(async () => {
			callOrder.push('requestPermission');
			return 'granted' as NotificationPermission;
		});
		vi.stubGlobal('Notification', {
			permission: 'default',
			requestPermission
		});
		const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
			callOrder.push(`fetch:${String(url)}`);
			return new Response(JSON.stringify({ subscription: { id: 'sub-1' } }), {
				status: 201,
				headers: { 'content-type': 'application/json' }
			});
		});
		vi.stubGlobal('fetch', fetchMock);

		const onRefresh = vi.fn().mockResolvedValue(undefined);
		render(PushNotificationsPanel, {
			props: {
				pushState: defaultPushState(),
				pushSettings: defaultPushSettings(),
				onPatchPushSettings: vi.fn(),
				onRefresh
			}
		});

		const enableBtn = await screen.findByRole('button', { name: 'Enable on this device' });
		await fireEvent.click(enableBtn);

		await waitFor(() => expect(onRefresh).toHaveBeenCalled());
		expect(callOrder.indexOf('requestPermission')).toBeLessThan(
			callOrder.indexOf('fetch:/api/push/subscribe')
		);
		expect(callOrder.indexOf('sw.ready')).toBeLessThan(callOrder.indexOf('subscribe'));
		expect(activePushManager.subscribe).toHaveBeenCalledOnce();
		expect(installingReg.pushManager.subscribe).not.toHaveBeenCalled();
	});

	it('dispatches alert toggle patches and per-device Test / Remove actions', async () => {
		const onPatch = vi.fn();
		const onRefresh = vi.fn().mockResolvedValue(undefined);
		const fetchMock = vi.fn(async () => {
			return new Response(
				JSON.stringify({ ok: true, sent: 1, failed: 0, removed: 0, results: [] }),
				{
					status: 200,
					headers: { 'content-type': 'application/json' }
				}
			);
		});
		vi.stubGlobal('fetch', fetchMock);

		render(PushNotificationsPanel, {
			props: {
				pushState: defaultPushState({
					subscriptions: [
						{
							id: 'sub-1',
							label: 'iPhone',
							endpointHost: 'web.push.apple.com',
							endpointHash: 'abc',
							createdAt: 1000,
							lastSuccessAt: 2000,
							lastErrorAt: null,
							lastError: null
						}
					]
				}),
				pushSettings: defaultPushSettings(),
				onPatchPushSettings: onPatch,
				onRefresh
			}
		});

		// Toggle master push alerts switch
		const master = screen.getByLabelText(/Enable push notifications/i);
		await fireEvent.click(master);
		expect(onPatch).toHaveBeenCalledWith({ enabled: false });

		// Click per-device Test button (desktop table)
		const testBtns = screen.getAllByRole('button', { name: 'Test' });
		await fireEvent.click(testBtns[0]);
		await waitFor(() =>
			expect(fetchMock).toHaveBeenCalledWith(
				'/api/push/test',
				expect.objectContaining({ method: 'POST', body: JSON.stringify({ id: 'sub-1' }) })
			)
		);

		// Click Remove button
		await fireEvent.click(screen.getByRole('button', { name: 'Remove iPhone' }));
		await waitFor(() =>
			expect(fetchMock).toHaveBeenCalledWith(
				'/api/push/subscriptions/sub-1',
				expect.objectContaining({ method: 'DELETE' })
			)
		);
	});
});
