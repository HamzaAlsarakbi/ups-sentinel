<script lang="ts">
	import { onMount } from 'svelte';
	import type { PushAlertEvents, PushPublicState, PushSettings } from '$lib/types';
	import {
		arrayBufferToBase64Url,
		detectPushEnvironment,
		extractSubscriptionPayload,
		sha256Hex,
		urlBase64ToUint8Array,
		type LocalPushSubscriptionInfo
	} from '$lib/push-client';
	import Icon from './Icon.svelte';

	let {
		pushState,
		pushSettings,
		settingsBusy = false,
		onPatchPushSettings,
		onRefresh,
		onToast
	}: {
		pushState: PushPublicState | null;
		pushSettings: PushSettings | null;
		settingsBusy?: boolean;
		onPatchPushSettings: (patch: { enabled?: boolean; events?: Partial<PushAlertEvents> }) => void;
		onRefresh: () => Promise<void>;
		onToast?: (message: string, kind?: 'ok' | 'warn' | 'error') => void;
	} = $props();

	let swReg = $state<ServiceWorkerRegistration | null>(null);
	let localSub = $state<PushSubscription | null>(null);
	let localSubInfo = $state<LocalPushSubscriptionInfo | null>(null);
	let localEndpointHash = $state<string | null>(null);
	let permission = $state<NotificationPermission | 'unsupported'>('default');
	let isSecureContext = $state(true);
	let userAgent = $state('');
	let platform = $state('');
	let maxTouchPoints = $state(0);
	let isStandalone = $state(false);
	let hasServiceWorker = $state(false);
	let hasPushManager = $state(false);
	let hasNotification = $state(false);

	let deviceLabel = $state('');
	let labelEdited = false;
	let busyKey = $state<string | null>(null);
	let feedback = $state<{ kind: 'ok' | 'err'; text: string } | null>(null);

	function defaultDeviceLabel(ua: string): string {
		if (/iPhone/i.test(ua)) return 'iPhone';
		if (/iPad/i.test(ua)) return 'iPad';
		if (/Edg\//i.test(ua)) return 'Edge';
		if (/Firefox\//i.test(ua)) return 'Firefox';
		if (/Chrome\//i.test(ua)) {
			if (/Android/i.test(ua)) return 'Chrome on Android';
			if (/Mac OS X|Macintosh/i.test(ua)) return 'Chrome on macOS';
			if (/Windows/i.test(ua)) return 'Chrome on Windows';
			if (/Linux/i.test(ua)) return 'Chrome on Linux';
			return 'Chrome';
		}
		if (/Safari\//i.test(ua) && /Mac OS X|Macintosh/i.test(ua)) return 'Safari on macOS';
		return 'Browser';
	}

	async function syncLocalSubscription(reg: ServiceWorkerRegistration | null) {
		if (!reg?.pushManager) {
			localSub = null;
			localSubInfo = null;
			localEndpointHash = null;
			return;
		}
		try {
			const sub = await reg.pushManager.getSubscription();
			localSub = sub;
			if (sub) {
				const rawKey = sub.options?.applicationServerKey;
				localSubInfo = {
					endpoint: sub.endpoint,
					applicationServerKey: rawKey ? arrayBufferToBase64Url(rawKey) : null
				};
				localEndpointHash = await sha256Hex(sub.endpoint);
			} else {
				localSubInfo = null;
				localEndpointHash = null;
			}
		} catch {
			localSub = null;
			localSubInfo = null;
			localEndpointHash = null;
		}
	}

	onMount(() => {
		isSecureContext = Boolean(window.isSecureContext);
		userAgent = navigator.userAgent || '';
		platform = navigator.platform || '';
		maxTouchPoints = navigator.maxTouchPoints || 0;
		isStandalone =
			Boolean(window.matchMedia?.('(display-mode: standalone)').matches) ||
			Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
		hasServiceWorker = 'serviceWorker' in navigator;
		hasPushManager = 'PushManager' in window;
		hasNotification = 'Notification' in window;
		permission = hasNotification ? Notification.permission : 'unsupported';

		if (!labelEdited) {
			deviceLabel = defaultDeviceLabel(userAgent);
		}

		if (!isSecureContext || !hasServiceWorker) return;

		let active = true;
		const onMessage = (event: MessageEvent) => {
			if (event.data?.type === 'push-subscription-changed') {
				void syncLocalSubscription(swReg);
				void onRefresh();
			}
		};

		navigator.serviceWorker.addEventListener?.('message', onMessage);

		navigator.serviceWorker
			.register('/sw.js', { scope: '/' })
			.then(async (reg) => {
				if (!active) return;
				swReg = reg;
				await syncLocalSubscription(reg);
			})
			.catch(() => {});

		return () => {
			active = false;
			navigator.serviceWorker.removeEventListener?.('message', onMessage);
		};
	});

	const subscriptions = $derived(pushState?.subscriptions ?? []);
	const serverHashes = $derived(subscriptions.map((s) => s.endpointHash));

	const envResult = $derived(
		detectPushEnvironment({
			isSecureContext,
			userAgent,
			platform,
			maxTouchPoints,
			isStandalone,
			hasServiceWorker,
			hasPushManager,
			hasNotification,
			permission,
			serverConfigured: Boolean(pushState?.configured),
			serverError: pushState?.error ?? null,
			serverVapidPublicKey: pushState?.vapidPublicKey ?? null,
			localSubscription: localSubInfo,
			localEndpointHash,
			serverSubscriptionHashes: serverHashes
		})
	);

	const statusBadge = $derived.by(() => {
		if (!pushState) return { cls: 'neutral', text: 'Syncing…' };
		switch (envResult.state) {
			case 'subscribed':
				return { cls: 'mains', text: 'Subscribed' };
			case 'ready':
				return { cls: 'cyan', text: 'Ready' };
			case 'ios-needs-install':
				return { cls: 'battery', text: 'Install Web App' };
			case 'insecure-context':
				return { cls: 'battery', text: 'HTTPS Required' };
			case 'permission-denied':
				return { cls: 'fault', text: 'Permission Blocked' };
			case 'stale-vapid':
				return { cls: 'battery', text: 'Needs Re-enable' };
			case 'not-registered':
				return { cls: 'battery', text: 'Not Registered' };
			case 'server-error':
				return { cls: 'fault', text: 'Server Misconfigured' };
			default:
				return { cls: 'neutral', text: 'Unsupported' };
		}
	});

	const showDeviceInput = $derived(
		envResult.state === 'ready' ||
			envResult.state === 'subscribed' ||
			envResult.state === 'stale-vapid' ||
			envResult.state === 'not-registered'
	);

	async function postJson(path: string, body?: unknown, method = 'POST') {
		const res = await fetch(path, {
			method,
			headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
			body: body !== undefined ? JSON.stringify(body) : undefined
		});
		if (!res.ok) {
			const err = await res.json().catch(() => ({ message: res.statusText }));
			throw new Error(err.message || err.error || `HTTP ${res.status}`);
		}
		return res.json().catch(() => ({}));
	}

	async function enableOnThisDevice() {
		feedback = null;
		busyKey = 'enable';
		try {
			// iOS requires Notification.requestPermission() directly inside the user click gesture before any fetch.
			const perm = await Notification.requestPermission();
			permission = perm;
			if (perm !== 'granted') {
				feedback = { kind: 'err', text: 'Notification permission was not granted.' };
				return;
			}

			let resolvedVapidKey = pushState?.vapidPublicKey ?? '';
			if (!resolvedVapidKey) {
				const cfg = await postJson('/api/push/config', undefined, 'GET');
				if (!cfg.configured || typeof cfg.vapidPublicKey !== 'string' || !cfg.vapidPublicKey) {
					throw new Error(cfg.error || 'Server VAPID keys are not configured');
				}
				resolvedVapidKey = cfg.vapidPublicKey;
			}

			let reg = swReg ?? (await navigator.serviceWorker.register('/sw.js', { scope: '/' }));
			if (!reg.active && navigator.serviceWorker.ready) {
				reg = await navigator.serviceWorker.ready;
			}
			swReg = reg;

			const existing = await reg.pushManager.getSubscription();
			if (existing) {
				const existingKey = existing.options?.applicationServerKey
					? arrayBufferToBase64Url(existing.options.applicationServerKey)
					: null;
				if (existingKey && existingKey !== resolvedVapidKey) {
					await existing.unsubscribe();
				}
			}

			const sub =
				(await reg.pushManager.getSubscription()) ??
				(await reg.pushManager.subscribe({
					userVisibleOnly: true,
					applicationServerKey: urlBase64ToUint8Array(resolvedVapidKey)
				}));

			const payload = extractSubscriptionPayload(sub);
			if (!payload.keys.p256dh || !payload.keys.auth) {
				throw new Error('Browser did not return push encryption keys');
			}

			const label = deviceLabel.trim() || defaultDeviceLabel(userAgent);
			await postJson('/api/push/subscribe', { ...payload, label });
			await syncLocalSubscription(reg);
			await onRefresh();
			const msg = `Subscribed "${label}" to UPS push alerts.`;
			feedback = { kind: 'ok', text: msg };
			onToast?.(msg, 'ok');
		} catch (err) {
			const msg = (err as Error).message || 'Failed to enable push notifications';
			feedback = { kind: 'err', text: msg };
			onToast?.(msg, 'error');
		} finally {
			busyKey = null;
		}
	}

	async function disableOnThisDevice() {
		feedback = null;
		busyKey = 'disable';
		try {
			const reg = swReg ?? (await navigator.serviceWorker.getRegistration('/'));
			const sub = localSub ?? (await reg?.pushManager?.getSubscription()) ?? null;
			const endpoint = sub?.endpoint ?? localSubInfo?.endpoint ?? '';
			if (sub) {
				await sub.unsubscribe().catch(() => {});
			}
			if (endpoint) {
				await postJson('/api/push/unsubscribe', { endpoint });
			}
			await syncLocalSubscription(reg ?? null);
			await onRefresh();
			feedback = { kind: 'ok', text: 'Unsubscribed this device.' };
			onToast?.('Unsubscribed this device', 'warn');
		} catch (err) {
			const msg = (err as Error).message || 'Failed to disable push notifications';
			feedback = { kind: 'err', text: msg };
			onToast?.(msg, 'error');
		} finally {
			busyKey = null;
		}
	}

	async function sendTest(id?: string, targetLabel?: string) {
		feedback = null;
		busyKey = id ? `test:${id}` : 'test-all';
		try {
			const res = await postJson('/api/push/test', id ? { id } : {});
			await onRefresh();
			if (res.sent > 0) {
				const msg = targetLabel
					? `Test alert delivered to "${targetLabel}".`
					: `Test alert delivered to ${res.sent} ${res.sent === 1 ? 'device' : 'devices'}.`;
				feedback = { kind: 'ok', text: msg };
				onToast?.(msg, 'ok');
			} else {
				const firstErr = res.results?.[0]?.error || 'No devices received the test alert.';
				feedback = { kind: 'err', text: firstErr };
				onToast?.(firstErr, 'error');
			}
		} catch (err) {
			const msg = (err as Error).message || 'Failed to send test alert';
			feedback = { kind: 'err', text: msg };
			onToast?.(msg, 'error');
		} finally {
			busyKey = null;
		}
	}

	async function removeSubscription(id: string, endpointHash: string, label: string) {
		feedback = null;
		busyKey = `del:${id}`;
		try {
			await postJson(`/api/push/subscriptions/${id}`, undefined, 'DELETE');
			if (localEndpointHash && endpointHash === localEndpointHash && localSub) {
				await localSub.unsubscribe().catch(() => {});
				await syncLocalSubscription(swReg);
			}
			await onRefresh();
			const msg = `Removed "${label}".`;
			feedback = { kind: 'ok', text: msg };
			onToast?.(msg, 'warn');
		} catch (err) {
			const msg = (err as Error).message || 'Failed to remove subscription';
			feedback = { kind: 'err', text: msg };
			onToast?.(msg, 'error');
		} finally {
			busyKey = null;
		}
	}

	function fmtTime(ts: number | null): string {
		if (!ts) return '—';
		return new Date(ts).toLocaleTimeString([], { hour12: false });
	}

	const EVENT_ITEMS: Array<{
		key: keyof PushAlertEvents;
		title: string;
		sub: string;
		chip: string;
		high?: boolean;
	}> = [
		{
			key: 'onBattery',
			title: 'On battery',
			sub: 'Charge, runtime left, and load on mains loss',
			chip: 'High urgency',
			high: true
		},
		{
			key: 'lowBattery',
			title: 'Low battery',
			sub: 'Immediate alert when NUT reports LB',
			chip: 'High urgency',
			high: true
		},
		{
			key: 'powerRestored',
			title: 'Power restored',
			sub: 'Outage duration and battery charge after OB recovery',
			chip: 'Normal'
		},
		{
			key: 'replaceBattery',
			title: 'Replace battery',
			sub: 'Triggered when UPS raises the RB status flag',
			chip: 'Normal'
		},
		{
			key: 'upsUnreachable',
			title: 'UPS unreachable',
			sub: 'Fires after 2 failed NUT polls and on recovery',
			chip: '2 polls'
		},
		{
			key: 'shutdownTriggered',
			title: 'Shutdown triggered',
			sub: 'Policy shutdown sequence started or aborted',
			chip: 'High urgency',
			high: true
		}
	];
</script>

<section class="section spring-in" style="--stagger: 5" aria-labelledby="push-heading">
	<div class="section-header">
		<div class="section-title-wrap">
			<h2 id="push-heading">Push notifications</h2>
			<span class="section-meta">
				{subscriptions.length} subscribed {subscriptions.length === 1 ? 'device' : 'devices'} · alerts
				{pushSettings?.enabled ? 'armed' : 'paused'}
			</span>
		</div>
		<span class="badge {statusBadge.cls}">
			<span class="beacon"></span>
			<span>{statusBadge.text}</span>
		</span>
	</div>

	<div class="workbench">
		<!-- Left panel: This device & context guidance -->
		<div class="panel">
			<div class="panel-header">
				<div class="panel-header-title">
					<Icon name="bell" />
					<h2>This device</h2>
				</div>
				<span class="section-meta mono">VAPID ES256</span>
			</div>

			{#if !pushState}
				<div class="skeleton" style="height: 44px; margin-bottom: 12px"></div>
				<div class="skeleton" style="height: 36px; width: 62%"></div>
			{:else}
				{#if envResult.state === 'insecure-context'}
					<div class="push-callout battery" role="status">
						<div class="push-callout-head">
							<Icon name="warning-fault" />
							<span>HTTPS is required for Web Push</span>
						</div>
						<p>
							Browsers block service workers and push subscriptions on plain HTTP. Serve UPS
							Sentinel behind a TLS reverse proxy (Caddy, Nginx, Traefik), Tailscale HTTPS, or
							Cloudflare Tunnel, and set <code>COOKIE_SECURE=true</code>.
						</p>
						{#if envResult.isIos}
							<p>
								On iOS, open the HTTPS URL in Safari or Chrome and use
								<strong>Add to Home Screen</strong> before enabling notifications.
							</p>
						{/if}
					</div>
				{:else if envResult.state === 'ios-needs-install'}
					<div class="push-callout cyan" role="status">
						<div class="push-callout-head">
							<Icon name="info" />
							<span>
								{envResult.isIosChrome
									? 'Add to Home Screen from Chrome on iOS (16.4+)'
									: 'Add UPS Sentinel to Home Screen (iOS 16.4+)'}
							</span>
						</div>
						<p>
							{envResult.isIosChrome
								? 'Chrome on iOS uses WebKit and requires launching UPS Sentinel as a Home Screen Web App to enable push alerts.'
								: 'iPhone and iPad require launching UPS Sentinel from the Home Screen before Web Push can be enabled.'}
						</p>
						<ol class="ios-guide-steps">
							<li>
								{#if envResult.isIosChrome}
									Tap the <strong>Share</strong> button at the top-right of Chrome's address bar.
								{:else}
									Tap the <strong>Share</strong> button at the bottom of Safari.
								{/if}
							</li>
							<li>Tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li>
							<li>
								Open <strong>UPS Sentinel</strong> from your Home Screen and tap
								<strong>Enable on this device</strong>.
							</li>
						</ol>
					</div>
				{:else if envResult.state === 'permission-denied'}
					<div class="push-callout fault" role="alert">
						<div class="push-callout-head">
							<Icon name="warning-fault" />
							<span>Notification permission is blocked</span>
						</div>
						<p>
							This browser denied notification permission for UPS Sentinel. Re-enable notifications
							in site permissions (or iOS <strong>
								Settings &rarr; Notifications &rarr; UPS Sentinel
							</strong>), then reload this page.
						</p>
					</div>
				{:else if envResult.state === 'server-error'}
					<div class="push-callout fault" role="alert">
						<div class="push-callout-head">
							<Icon name="warning-fault" />
							<span>VAPID key configuration error</span>
						</div>
						<p>
							{pushState?.error || 'Server push configuration is invalid. Check VAPID settings.'}
						</p>
					</div>
				{:else if envResult.state === 'stale-vapid'}
					<div class="push-callout battery" role="status">
						<div class="push-callout-head">
							<Icon name="warning-fault" />
							<span>Server VAPID key changed</span>
						</div>
						<p>
							This device's browser subscription uses an older server key. Re-enable to refresh the
							subscription cleanly.
						</p>
					</div>
				{:else if envResult.state === 'not-registered'}
					<div class="push-callout battery" role="status">
						<div class="push-callout-head">
							<Icon name="warning-fault" />
							<span>Subscription missing on server</span>
						</div>
						<p>
							This browser holds a push subscription that is not stored in <code>
								sentinel.json
							</code>. Re-enable to re-register this device.
						</p>
					</div>
				{:else if envResult.state === 'unsupported'}
					<div class="push-callout" role="status">
						<div class="push-callout-head">
							<Icon name="info" />
							<span>Web Push is not supported in this browser</span>
						</div>
						<p>
							Use Chrome, Firefox, Edge, Safari 16+ on macOS, or iOS 16.4+ added to your Home
							Screen.
						</p>
					</div>
				{/if}

				{#if showDeviceInput}
					<div class="field">
						<label class="field-label" for="push-device-label">
							<span>Device label</span>
							<span class="field-hint">Shown in subscribed devices list</span>
						</label>
						<input
							id="push-device-label"
							type="text"
							maxlength="64"
							value={deviceLabel}
							placeholder="e.g. Hamza's iPhone"
							oninput={(e) => {
								labelEdited = true;
								deviceLabel = (e.target as HTMLInputElement).value;
							}}
						/>
					</div>
				{/if}

				<div class="btn-group">
					{#if envResult.state === 'ready'}
						<button
							type="button"
							class="primary"
							disabled={busyKey !== null}
							onclick={enableOnThisDevice}
						>
							{busyKey === 'enable' ? 'Enabling…' : 'Enable on this device'}
						</button>
						{#if subscriptions.length > 0}
							<button
								type="button"
								class="ghost"
								disabled={busyKey !== null}
								onclick={() => sendTest()}
							>
								{busyKey === 'test-all' ? 'Sending…' : 'Send test'}
							</button>
						{/if}
					{:else if envResult.state === 'subscribed'}
						<button
							type="button"
							class="primary"
							disabled={busyKey !== null}
							onclick={() => sendTest()}
						>
							{busyKey === 'test-all' ? 'Sending…' : 'Send test'}
						</button>
						<button
							type="button"
							class="danger"
							disabled={busyKey !== null}
							onclick={disableOnThisDevice}
						>
							{busyKey === 'disable' ? 'Disabling…' : 'Disable on this device'}
						</button>
					{:else if envResult.state === 'stale-vapid' || envResult.state === 'not-registered'}
						<button
							type="button"
							class="primary"
							disabled={busyKey !== null}
							onclick={enableOnThisDevice}
						>
							{busyKey === 'enable' ? 'Re-enabling…' : 'Re-enable on this device'}
						</button>
						{#if envResult.state === 'stale-vapid'}
							<button
								type="button"
								class="danger"
								disabled={busyKey !== null}
								onclick={disableOnThisDevice}
							>
								Disable
							</button>
						{/if}
					{:else if subscriptions.length > 0 && pushState?.configured}
						<button
							type="button"
							class="ghost"
							disabled={busyKey !== null}
							onclick={() => sendTest()}
						>
							{busyKey === 'test-all' ? 'Sending…' : 'Send test'}
						</button>
					{/if}
				</div>

				{#if feedback}
					<div
						class="push-feedback {feedback.kind}"
						role={feedback.kind === 'err' ? 'alert' : 'status'}
					>
						<Icon name={feedback.kind === 'ok' ? 'check' : 'warning-fault'} />
						<span>{feedback.text}</span>
					</div>
				{/if}
			{/if}
		</div>

		<!-- Right panel: Alert events -->
		<div class="panel">
			<div class="panel-header">
				<div class="panel-header-title">
					<Icon name="policy-shield" />
					<h2>Alert events</h2>
				</div>
				{#if pushSettings}
					<span class="badge {pushSettings.enabled ? 'mains' : 'neutral'}">
						{pushSettings.enabled ? 'Enabled' : 'Paused'}
					</span>
				{/if}
			</div>

			{#if !pushSettings}
				<div class="skeleton" style="height: 44px; margin-bottom: 12px"></div>
				<div class="skeleton" style="height: 44px; width: 80%"></div>
			{:else}
				<label class="toggle-row">
					<span class="toggle-copy">
						<span class="toggle-title">Enable push notifications</span>
						<span class="toggle-sub">Dispatch native Web Push alerts to all devices</span>
					</span>
					<span class="switch">
						<input
							type="checkbox"
							checked={pushSettings.enabled}
							disabled={settingsBusy}
							onchange={(e) =>
								onPatchPushSettings({
									enabled: (e.target as HTMLInputElement).checked
								})}
						/>
						<span class="switch-track"><span class="switch-thumb"></span></span>
					</span>
				</label>

				<div class="push-events-list" class:dimmed={!pushSettings.enabled}>
					{#each EVENT_ITEMS as item (item.key)}
						<label class="push-event-row">
							<span class="toggle-copy">
								<span class="push-event-meta">
									<span class="toggle-title">{item.title}</span>
									<span class="urgency-chip" class:high={item.high}>{item.chip}</span>
								</span>
								<span class="toggle-sub">{item.sub}</span>
							</span>
							<span class="switch">
								<input
									type="checkbox"
									checked={pushSettings.events[item.key]}
									disabled={settingsBusy || !pushSettings.enabled}
									onchange={(e) =>
										onPatchPushSettings({
											events: { [item.key]: (e.target as HTMLInputElement).checked }
										})}
								/>
								<span class="switch-track"><span class="switch-thumb"></span></span>
							</span>
						</label>
					{/each}
				</div>
			{/if}
		</div>
	</div>

	<!-- Subscribed devices: Desktop table + Mobile cards -->
	<div class="push-devices-wrap">
		<div class="panel flush fleet-table-card">
			<div class="push-sub-header">
				<div class="push-sub-header-left">
					<span class="overline">Subscribed devices</span>
				</div>
				<span class="section-meta">{subscriptions.length} of 50 max</span>
			</div>
			<div class="fleet-table-wrap">
				<table class="fleet-table">
					<thead>
						<tr>
							<th>Device</th>
							<th>Push service</th>
							<th>Last delivery</th>
							<th style="text-align: end">Actions</th>
						</tr>
					</thead>
					<tbody>
						{#if subscriptions.length === 0}
							<tr>
								<td colspan="4">
									<div class="empty-state">
										<p>No subscribed devices yet.</p>
									</div>
								</td>
							</tr>
						{:else}
							{#each subscriptions as sub (sub.id)}
								{@const isCurrent = !!localEndpointHash && sub.endpointHash === localEndpointHash}
								<tr>
									<td>
										<div class="client-name-row">
											<span class="client-name"><bdi>{sub.label}</bdi></span>
											{#if isCurrent}
												<span class="this-device-chip">this device</span>
											{/if}
										</div>
									</td>
									<td class="net-stack">
										<span class="net-mac" style="color: var(--ink-secondary)">
											<bdi>{sub.endpointHost}</bdi>
										</span>
									</td>
									<td>
										{#if sub.lastError}
											<span class="delivery-err"><bdi>{sub.lastError}</bdi></span>
										{:else if sub.lastSuccessAt}
											<span class="delivery-ok">Delivered {fmtTime(sub.lastSuccessAt)}</span>
										{:else}
											<span class="delivery-ok">No alerts sent yet</span>
										{/if}
									</td>
									<td>
										<div class="actions-cluster">
											<button
												type="button"
												class="sm ghost"
												disabled={busyKey !== null || !pushState?.configured}
												onclick={() => sendTest(sub.id, sub.label)}
											>
												{busyKey === `test:${sub.id}` ? 'Sending…' : 'Test'}
											</button>
											<button
												type="button"
												class="sm ghost icon-only"
												disabled={busyKey !== null}
												aria-label={`Remove ${sub.label}`}
												title="Remove device"
												onclick={() => removeSubscription(sub.id, sub.endpointHash, sub.label)}
											>
												<Icon name="trash-delete" />
											</button>
										</div>
									</td>
								</tr>
							{/each}
						{/if}
					</tbody>
				</table>
			</div>
		</div>

		<div class="fleet-cards">
			{#if subscriptions.length === 0}
				<div class="fleet-card empty-state">
					<p>No subscribed devices yet.</p>
				</div>
			{:else}
				{#each subscriptions as sub (sub.id)}
					{@const isCurrent = !!localEndpointHash && sub.endpointHash === localEndpointHash}
					<article class="fleet-card">
						<div class="fleet-card-top">
							<div class="client-name-row">
								<span class="client-name"><bdi>{sub.label}</bdi></span>
								{#if isCurrent}
									<span class="this-device-chip">this device</span>
								{/if}
							</div>
						</div>
						<div class="fleet-card-meta">
							<div class="fleet-card-kv">
								<span class="k">Push service</span>
								<span class="v"><bdi>{sub.endpointHost}</bdi></span>
							</div>
							<div class="fleet-card-kv">
								<span class="k">Last delivery</span>
								<span class="v">
									{#if sub.lastError}
										<bdi>{sub.lastError}</bdi>
									{:else if sub.lastSuccessAt}
										{fmtTime(sub.lastSuccessAt)}
									{:else}
										No alerts sent yet
									{/if}
								</span>
							</div>
						</div>
						<div class="fleet-card-actions-row">
							<button
								type="button"
								class="ghost"
								disabled={busyKey !== null || !pushState?.configured}
								onclick={() => sendTest(sub.id, sub.label)}
							>
								{busyKey === `test:${sub.id}` ? 'Sending…' : 'Test'}
							</button>
							<button
								type="button"
								class="danger"
								disabled={busyKey !== null}
								onclick={() => removeSubscription(sub.id, sub.endpointHash, sub.label)}
							>
								Remove
							</button>
						</div>
					</article>
				{/each}
			{/if}
		</div>
	</div>
</section>
