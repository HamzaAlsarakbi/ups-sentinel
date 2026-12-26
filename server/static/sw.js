// Static service worker for UPS Sentinel Web Push notifications.
// No fetch handler is registered to avoid stale SSE/auth caching.

function safeInternalPath(url) {
	if (typeof url === 'string' && url.startsWith('/') && !url.startsWith('//')) {
		return url;
	}
	return '/';
}

function parsePushPayload(data) {
	const fallback = { title: 'UPS Sentinel', body: 'UPS status alert' };
	if (!data) return fallback;
	try {
		const parsed = data.json();
		if (parsed && typeof parsed === 'object') {
			return {
				title: typeof parsed.title === 'string' && parsed.title ? parsed.title : 'UPS Sentinel',
				body: typeof parsed.body === 'string' && parsed.body ? parsed.body : 'UPS status alert',
				tag: typeof parsed.tag === 'string' && parsed.tag ? parsed.tag : undefined,
				url: safeInternalPath(parsed.url),
				urgent: Boolean(parsed.urgent)
			};
		}
	} catch {
		// Fall through to text fallback below.
	}
	try {
		const text = data.text();
		return { title: 'UPS Sentinel', body: text || 'UPS status alert', url: '/' };
	} catch {
		return fallback;
	}
}

function arrayBufferToBase64Url(buf) {
	const bytes = new Uint8Array(buf);
	let binary = '';
	for (let i = 0; i < bytes.length; i++) {
		binary += String.fromCharCode(bytes[i]);
	}
	return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

self.addEventListener('install', () => {
	self.skipWaiting();
});

self.addEventListener('activate', (event) => {
	event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
	event.waitUntil(
		(async () => {
			try {
				const payload = parsePushPayload(event.data);
				const options = {
					body: payload.body,
					icon: '/icons/icon-192.png',
					badge: '/icons/icon-192.png',
					requireInteraction: Boolean(payload.urgent),
					data: { url: safeInternalPath(payload.url) }
				};
				if (payload.tag) {
					options.tag = payload.tag;
					options.renotify = true;
				}
				await self.registration.showNotification(payload.title, options);
			} catch {
				// iOS Safari revokes push subscriptions after 3 silent pushes; always show a notification.
				await self.registration.showNotification('UPS Sentinel', {
					body: 'UPS status alert',
					icon: '/icons/icon-192.png',
					badge: '/icons/icon-192.png',
					data: { url: '/' }
				});
			}
		})()
	);
});

self.addEventListener('notificationclick', (event) => {
	event.notification.close();
	const targetPath = safeInternalPath(event.notification?.data?.url);
	event.waitUntil(
		(async () => {
			const windowClients = await self.clients.matchAll({
				type: 'window',
				includeUncontrolled: true
			});
			for (const client of windowClients) {
				try {
					if (new URL(client.url).origin === self.location.origin) {
						if ('focus' in client) await client.focus();
						return;
					}
				} catch {
					// Ignore malformed client URLs.
				}
			}
			if (self.clients.openWindow) {
				await self.clients.openWindow(targetPath);
			}
		})()
	);
});

self.addEventListener('pushsubscriptionchange', (event) => {
	event.waitUntil(
		(async () => {
			try {
				const key = event.oldSubscription?.options?.applicationServerKey;
				if (key) {
					const fresh = await self.registration.pushManager.subscribe({
						userVisibleOnly: true,
						applicationServerKey: key
					});
					const json = fresh.toJSON?.() ?? {};
					const p256dh =
						json.keys?.p256dh ||
						(fresh.getKey?.('p256dh') ? arrayBufferToBase64Url(fresh.getKey('p256dh')) : '');
					const auth =
						json.keys?.auth ||
						(fresh.getKey?.('auth') ? arrayBufferToBase64Url(fresh.getKey('auth')) : '');
					if (fresh.endpoint && p256dh && auth) {
						await fetch('/api/push/subscribe', {
							method: 'POST',
							credentials: 'include',
							headers: { 'content-type': 'application/json' },
							body: JSON.stringify({
								endpoint: fresh.endpoint,
								keys: { p256dh, auth }
							})
						});
					}
				}
			} catch {
				// Best-effort re-subscription; notify open windows below.
			}
			const clients = await self.clients.matchAll({
				type: 'window',
				includeUncontrolled: true
			});
			for (const client of clients) {
				client.postMessage({ type: 'push-subscription-changed' });
			}
		})()
	);
});
