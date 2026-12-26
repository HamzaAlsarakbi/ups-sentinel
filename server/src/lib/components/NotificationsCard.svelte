<script lang="ts">
	import type {
		ChannelDeliveryStatus,
		ChannelTestResult,
		CredentialSource,
		NotificationChannel,
		NotificationEventsConfig,
		PublicNotificationState
	} from '$lib/types';
	import type { ConfirmRequest } from './ConfirmDialog.svelte';
	import Icon from './Icon.svelte';

	let {
		notifications,
		onToast,
		onConfirm,
		onUpdated
	}: {
		notifications: PublicNotificationState | null;
		onToast: (message: string, kind?: 'ok' | 'warn' | 'error') => void;
		onConfirm: (req: ConfirmRequest) => void;
		onUpdated?: (next: PublicNotificationState) => void;
	} = $props();

	const NBSP = '\u00a0';

	const EVENTS_META: Array<{
		key: keyof NotificationEventsConfig;
		title: string;
		sub: string;
	}> = [
		{
			key: 'powerLoss',
			title: 'Power loss',
			sub: 'Mains lost, running on battery'
		},
		{
			key: 'lowBattery',
			title: 'Low battery',
			sub: 'LB flag or charge/runtime floor breached'
		},
		{
			key: 'faults',
			title: 'Faults & comms loss',
			sub: 'NUT unreachable, RB, OVER, BYPASS, alarms'
		},
		{
			key: 'shutdowns',
			title: 'Shutdowns',
			sub: 'FSD or ordered client shutdown sequence'
		},
		{
			key: 'powerRestored',
			title: 'Power & comms restored',
			sub: 'Mains or NUT connection recovered'
		}
	];

	let discordDraft = $state('');
	let telegramTokenDraft = $state('');
	let telegramChatDraft = $state('');
	let telegramChatDirty = $state(false);
	let discordError = $state<string | null>(null);
	let telegramError = $state<string | null>(null);
	let busy = $state<Record<string, boolean>>({});
	let testResults = $state<Partial<Record<NotificationChannel, ChannelTestResult>>>({});

	$effect(() => {
		if (!telegramChatDirty && notifications) {
			telegramChatDraft = notifications.telegram.chatId;
		}
	});

	const telegramConfigured = $derived(
		!!notifications?.telegram.hasBotToken && !!notifications.telegram.chatId.trim()
	);
	const telegramDirty = $derived(
		telegramTokenDraft.trim().length > 0 ||
			(notifications !== null && telegramChatDraft.trim() !== notifications.telegram.chatId)
	);

	function sourceLabel(src: CredentialSource): string {
		if (src === 'stored') return 'Saved';
		if (src === 'env') return 'Env';
		return 'Not set';
	}

	function fmtTime(ts: number | null): string {
		if (!ts) return '—';
		return new Date(ts).toLocaleTimeString([], { hour12: false });
	}

	function channelBadge(
		name: string,
		enabled: boolean,
		configured: boolean,
		status: ChannelDeliveryStatus
	): { cls: string; text: string; beacon: boolean } {
		if (!configured) return { cls: 'neutral', text: `${name} · Not set`, beacon: false };
		if (!enabled) return { cls: 'neutral', text: `${name} · Off`, beacon: false };
		if (status.lastOk === false) return { cls: 'fault', text: `${name} · Error`, beacon: true };
		return { cls: 'mains', text: `${name} · Active`, beacon: true };
	}

	async function patchNotifications(
		key: string,
		payload: Record<string, unknown>,
		successMsg?: string
	): Promise<PublicNotificationState | null> {
		busy = { ...busy, [key]: true };
		try {
			const res = await fetch('/api/notifications', {
				method: 'PATCH',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(payload)
			});
			const data = await res.json().catch(() => ({}));
			if (!res.ok) {
				throw new Error(data.message || data.error || `HTTP ${res.status}`);
			}
			onUpdated?.(data as PublicNotificationState);
			if (successMsg) onToast(successMsg, 'ok');
			return data as PublicNotificationState;
		} catch (err) {
			const msg = (err as Error).message || 'Failed to update notifications';
			if (key === 'discordSave') discordError = msg;
			else if (key === 'telegramSave') telegramError = msg;
			else onToast(msg, 'error');
			return null;
		} finally {
			busy = { ...busy, [key]: false };
		}
	}

	async function saveDiscord() {
		const trimmed = discordDraft.trim();
		if (!trimmed) return;
		discordError = null;
		const updated = await patchNotifications(
			'discordSave',
			{ discord: { webhookUrl: trimmed } },
			'Discord webhook saved securely'
		);
		if (updated) {
			discordDraft = '';
		}
	}

	async function saveTelegram() {
		telegramError = null;
		const tg: Record<string, unknown> = { chatId: telegramChatDraft.trim() };
		if (telegramTokenDraft.trim()) {
			tg.botToken = telegramTokenDraft.trim();
		}
		const updated = await patchNotifications(
			'telegramSave',
			{ telegram: tg },
			'Telegram settings saved securely'
		);
		if (updated) {
			telegramTokenDraft = '';
			telegramChatDirty = false;
			telegramChatDraft = updated.telegram.chatId;
		}
	}

	function clearDiscord() {
		onConfirm({
			title: 'Clear saved Discord webhook?',
			message:
				'Removes the encrypted Discord webhook URL from credentials.enc. If DISCORD_WEBHOOK_URL is set in the environment, Sentinel will fall back to it.',
			confirmLabel: 'Clear webhook',
			onConfirm: () => {
				void patchNotifications('discordClear', { discord: { clearWebhookUrl: true } }).then(
					(ok) => {
						if (ok) {
							const next = { ...testResults };
							delete next.discord;
							testResults = next;
							onToast('Saved Discord webhook cleared', 'warn');
						}
					}
				);
			}
		});
	}

	function clearTelegram() {
		onConfirm({
			title: 'Clear saved Telegram bot token?',
			message:
				'Removes the encrypted Telegram bot token from credentials.enc. If TELEGRAM_BOT_TOKEN is set in the environment, Sentinel will fall back to it.',
			confirmLabel: 'Clear token',
			onConfirm: () => {
				void patchNotifications('telegramClear', { telegram: { clearBotToken: true } }).then(
					(ok) => {
						if (ok) {
							const next = { ...testResults };
							delete next.telegram;
							testResults = next;
							onToast('Saved Telegram bot token cleared', 'warn');
						}
					}
				);
			}
		});
	}

	async function sendTest(channel: NotificationChannel) {
		const key = `test:${channel}`;
		busy = { ...busy, [key]: true };
		try {
			const res = await fetch('/api/notifications/test', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ channel })
			});
			const data = await res.json().catch(() => ({}));
			if (!res.ok) {
				throw new Error(data.message || data.error || `HTTP ${res.status}`);
			}
			const chRes = data.results?.[channel] as ChannelTestResult | undefined;
			if (chRes) {
				testResults = { ...testResults, [channel]: chRes };
				const label = channel === 'discord' ? 'Discord' : 'Telegram';
				if (chRes.ok) {
					onToast(`${label} test alert delivered (${chRes.latencyMs}${NBSP}ms)`, 'ok');
				} else {
					onToast(`${label} test failed: ${chRes.error || 'delivery error'}`, 'error');
				}
			}
		} catch (err) {
			onToast((err as Error).message || 'Test alert failed', 'error');
		} finally {
			busy = { ...busy, [key]: false };
		}
	}
</script>

<section class="section spring-in" style="--stagger: 5" aria-labelledby="notif-heading">
	<div class="panel">
		<div class="panel-header notif-panel-header">
			<div class="panel-header-title">
				<svg
					viewBox="0 0 20 20"
					fill="none"
					stroke="currentColor"
					stroke-width="1.6"
					stroke-linecap="round"
					stroke-linejoin="round"
					aria-hidden="true"
				>
					<path
						d="M10 3.2a4.8 4.8 0 0 0-4.8 4.8v2.7c0 .9-.4 1.8-1.1 2.4l-.6.5h13l-.6-.5a3.3 3.3 0 0 1-1.1-2.4V8A4.8 4.8 0 0 0 10 3.2Z"
					/>
					<path d="M8.1 15.6a2 2 0 0 0 3.8 0" />
				</svg>
				<h2 id="notif-heading">Alert notifications</h2>
			</div>

			{#if notifications}
				{@const dBadge = channelBadge(
					'Discord',
					notifications.discord.enabled,
					notifications.discord.hasWebhookUrl,
					notifications.discord.status
				)}
				{@const tBadge = channelBadge(
					'Telegram',
					notifications.telegram.enabled,
					telegramConfigured,
					notifications.telegram.status
				)}
				<div class="notif-header-badges">
					<span class="badge {dBadge.cls}">
						{#if dBadge.beacon}<span class="beacon"></span>{/if}{dBadge.text}
					</span>
					<span class="badge {tBadge.cls}">
						{#if tBadge.beacon}<span class="beacon"></span>{/if}{tBadge.text}
					</span>
				</div>
			{/if}
		</div>

		{#if !notifications}
			<div class="skeleton" style="height: 168px; margin-bottom: 16px"></div>
			<div class="skeleton" style="height: 52px"></div>
		{:else}
			{#if notifications.credentialsUnreadable}
				<div class="notif-warning" role="alert">
					<Icon name="warning-fault" />
					<div class="notif-warning-copy">
						<span class="notif-warning-title">Saved credentials could not be decrypted</span>
						<span class="notif-warning-body">
							The encrypted <code>credentials.enc</code> file failed authentication with the current
							key. Stored secrets are treated as absent and have not been deleted. Restore
							<code>SENTINEL_SECRET_KEY</code> or save new credentials below to replace the file.
						</span>
					</div>
				</div>
			{/if}

			<div class="notif-channels">
				<!-- Discord Channel -->
				<div
					class="notif-channel"
					class:is-active={notifications.discord.enabled &&
						notifications.discord.hasWebhookUrl &&
						notifications.discord.status.lastOk !== false}
					class:is-error={notifications.discord.status.lastOk === false}
				>
					<div class="notif-channel-head">
						<div class="notif-channel-id">
							<span class="notif-channel-icon" aria-hidden="true">
								<svg
									viewBox="0 0 20 20"
									fill="none"
									stroke="currentColor"
									stroke-width="1.5"
									stroke-linecap="round"
									stroke-linejoin="round"
								>
									<path
										d="M7.2 5.4c1.8-.5 3.8-.5 5.6 0l1.4.8c1.3 2.1 2 4.6 1.8 7.3-1.4 1-2.8 1.6-4.2 1.9l-.9-1.4m-1.8 0-.9 1.4c-1.4-.3-2.8-.9-4.2-1.9-.2-2.7.5-5.2 1.8-7.3l1.4-.8Z"
									/>
									<circle cx="7.7" cy="10.4" r="1" fill="currentColor" stroke="none" />
									<circle cx="12.3" cy="10.4" r="1" fill="currentColor" stroke="none" />
								</svg>
							</span>
							<h3>Discord</h3>
							<span class="source-pill {notifications.discord.source}">
								{sourceLabel(notifications.discord.source)}
							</span>
						</div>
						<label class="notif-channel-toggle">
							<span class="notif-channel-toggle-label">
								{notifications.discord.enabled ? 'Enabled' : 'Disabled'}
							</span>
							<span class="switch">
								<input
									type="checkbox"
									aria-label="Enable Discord notifications"
									checked={notifications.discord.enabled}
									disabled={!!busy['discordToggle']}
									onchange={(e) => {
										const checked = (e.target as HTMLInputElement).checked;
										void patchNotifications(
											'discordToggle',
											{ discord: { enabled: checked } },
											`Discord alerts ${checked ? 'enabled' : 'disabled'}`
										);
									}}
								/>
								<span class="switch-track"><span class="switch-thumb"></span></span>
							</span>
						</label>
					</div>

					<div class="notif-channel-body">
						<div class="field">
							<label class="field-label" for="discord-webhook-input">
								<span>Webhook URL</span>
								<span class="field-hint">HTTPS discord.com webhook</span>
							</label>
							<input
								id="discord-webhook-input"
								type="password"
								class="mono"
								class:invalid={!!discordError}
								autocomplete="off"
								spellcheck="false"
								bind:value={discordDraft}
								oninput={() => {
									discordError = null;
								}}
								placeholder={notifications.discord.source === 'stored'
									? 'Saved webhook URL (leave blank to keep)'
									: notifications.discord.source === 'env'
										? 'Using DISCORD_WEBHOOK_URL env var (enter URL to override)'
										: 'https://discord.com/api/webhooks/…'}
							/>
							{#if discordError}
								<span class="field-error" role="alert">{discordError}</span>
							{/if}
						</div>

						<div class="notif-actions">
							<div class="notif-actions-main">
								<button
									type="button"
									class="sm {discordDraft.trim() ? 'primary' : ''}"
									disabled={!!busy['discordSave'] || !discordDraft.trim()}
									onclick={saveDiscord}
								>
									Save
								</button>
								<button
									type="button"
									class="sm ghost"
									disabled={!!busy['test:discord'] || !notifications.discord.hasWebhookUrl}
									onclick={() => sendTest('discord')}
								>
									{busy['test:discord'] ? 'Sending…' : 'Send test'}
								</button>
							</div>
							{#if notifications.discord.source === 'stored'}
								<button
									type="button"
									class="sm danger"
									disabled={!!busy['discordClear']}
									onclick={clearDiscord}
								>
									Clear
								</button>
							{/if}
						</div>

						{#if testResults.discord}
							{@const res = testResults.discord}
							<div class="notif-test-result {res.ok ? 'ok' : 'bad'}">
								<Icon name={res.ok ? 'check' : 'close'} />
								<span>
									<bdi>
										{#if res.ok}
											Test delivered · {res.latencyMs}{NBSP}ms · HTTP {res.status ?? 200}
										{:else}
											{res.error || 'Delivery failed'} · {res.latencyMs}{NBSP}ms{res.status
												? ` · HTTP ${res.status}`
												: ''}
										{/if}
									</bdi>
								</span>
							</div>
						{/if}
					</div>

					<div class="notif-channel-foot">
						{#if notifications.discord.status.lastOk === false && notifications.discord.status.lastError}
							<span class="notif-foot-status">
								<span class="notif-foot-dot bad"></span>
								<span>Last error · <bdi>{notifications.discord.status.lastError}</bdi></span>
							</span>
							<span class="notif-foot-time">
								{fmtTime(notifications.discord.status.lastErrorAt)}
							</span>
						{:else if notifications.discord.status.lastSentAt && notifications.discord.status.lastOk}
							<span class="notif-foot-status">
								<span class="notif-foot-dot ok"></span>
								<span>Last delivery OK</span>
							</span>
							<span class="notif-foot-time">
								{fmtTime(notifications.discord.status.lastSentAt)}
							</span>
						{:else}
							<span class="notif-foot-status">
								<span class="notif-foot-dot"></span>
								<span>No alerts sent yet</span>
							</span>
							<span class="notif-foot-time">—</span>
						{/if}
					</div>
				</div>

				<!-- Telegram Channel -->
				<div
					class="notif-channel"
					class:is-active={notifications.telegram.enabled &&
						telegramConfigured &&
						notifications.telegram.status.lastOk !== false}
					class:is-error={notifications.telegram.status.lastOk === false}
				>
					<div class="notif-channel-head">
						<div class="notif-channel-id">
							<span class="notif-channel-icon" aria-hidden="true">
								<svg
									viewBox="0 0 20 20"
									fill="none"
									stroke="currentColor"
									stroke-width="1.5"
									stroke-linecap="round"
									stroke-linejoin="round"
								>
									<path d="M17.2 3.8L2.8 9.4l4.8 1.9 1.8 5 2.7-3 4.3 3 1.8-12.5Z" />
									<path d="M7.6 11.3L16.5 4.8" />
								</svg>
							</span>
							<h3>Telegram</h3>
							<span class="source-pill {notifications.telegram.tokenSource}">
								{sourceLabel(notifications.telegram.tokenSource)}
							</span>
						</div>
						<label class="notif-channel-toggle">
							<span class="notif-channel-toggle-label">
								{notifications.telegram.enabled ? 'Enabled' : 'Disabled'}
							</span>
							<span class="switch">
								<input
									type="checkbox"
									aria-label="Enable Telegram notifications"
									checked={notifications.telegram.enabled}
									disabled={!!busy['telegramToggle']}
									onchange={(e) => {
										const checked = (e.target as HTMLInputElement).checked;
										void patchNotifications(
											'telegramToggle',
											{ telegram: { enabled: checked } },
											`Telegram alerts ${checked ? 'enabled' : 'disabled'}`
										);
									}}
								/>
								<span class="switch-track"><span class="switch-thumb"></span></span>
							</span>
						</label>
					</div>

					<div class="notif-channel-body">
						<div class="field">
							<label class="field-label" for="telegram-token-input">
								<span>Bot token</span>
								<span class="field-hint">From @BotFather</span>
							</label>
							<input
								id="telegram-token-input"
								type="password"
								class="mono"
								autocomplete="off"
								spellcheck="false"
								bind:value={telegramTokenDraft}
								oninput={() => {
									telegramError = null;
								}}
								placeholder={notifications.telegram.tokenSource === 'stored'
									? 'Saved bot token (leave blank to keep)'
									: notifications.telegram.tokenSource === 'env'
										? 'Using TELEGRAM_BOT_TOKEN env var (enter token to override)'
										: '123456789:AAH…'}
							/>
						</div>

						<div class="field">
							<label class="field-label" for="telegram-chatid-input">
								<span>Chat ID</span>
								<span class="field-hint">
									{notifications.telegram.chatIdSource === 'none'
										? 'Numeric ID or @channel'
										: `Source: ${sourceLabel(notifications.telegram.chatIdSource)}`}
								</span>
							</label>
							<input
								id="telegram-chatid-input"
								type="text"
								class="mono"
								class:invalid={!!telegramError}
								autocomplete="off"
								spellcheck="false"
								bind:value={telegramChatDraft}
								oninput={() => {
									telegramChatDirty = true;
									telegramError = null;
								}}
								placeholder="-1001234567890 or @channel"
							/>
							{#if telegramError}
								<span class="field-error" role="alert">{telegramError}</span>
							{/if}
						</div>

						<div class="notif-actions">
							<div class="notif-actions-main">
								<button
									type="button"
									class="sm {telegramDirty ? 'primary' : ''}"
									disabled={!!busy['telegramSave'] || !telegramDirty}
									onclick={saveTelegram}
								>
									Save
								</button>
								<button
									type="button"
									class="sm ghost"
									disabled={!!busy['test:telegram'] || !telegramConfigured}
									onclick={() => sendTest('telegram')}
								>
									{busy['test:telegram'] ? 'Sending…' : 'Send test'}
								</button>
							</div>
							{#if notifications.telegram.tokenSource === 'stored'}
								<button
									type="button"
									class="sm danger"
									disabled={!!busy['telegramClear']}
									onclick={clearTelegram}
								>
									Clear token
								</button>
							{/if}
						</div>

						{#if testResults.telegram}
							{@const res = testResults.telegram}
							<div class="notif-test-result {res.ok ? 'ok' : 'bad'}">
								<Icon name={res.ok ? 'check' : 'close'} />
								<span>
									<bdi>
										{#if res.ok}
											Test delivered · {res.latencyMs}{NBSP}ms · HTTP {res.status ?? 200}
										{:else}
											{res.error || 'Delivery failed'} · {res.latencyMs}{NBSP}ms{res.status
												? ` · HTTP ${res.status}`
												: ''}
										{/if}
									</bdi>
								</span>
							</div>
						{/if}
					</div>

					<div class="notif-channel-foot">
						{#if notifications.telegram.status.lastOk === false && notifications.telegram.status.lastError}
							<span class="notif-foot-status">
								<span class="notif-foot-dot bad"></span>
								<span>Last error · <bdi>{notifications.telegram.status.lastError}</bdi></span>
							</span>
							<span class="notif-foot-time">
								{fmtTime(notifications.telegram.status.lastErrorAt)}
							</span>
						{:else if notifications.telegram.status.lastSentAt && notifications.telegram.status.lastOk}
							<span class="notif-foot-status">
								<span class="notif-foot-dot ok"></span>
								<span>Last delivery OK</span>
							</span>
							<span class="notif-foot-time">
								{fmtTime(notifications.telegram.status.lastSentAt)}
							</span>
						{:else}
							<span class="notif-foot-status">
								<span class="notif-foot-dot"></span>
								<span>No alerts sent yet</span>
							</span>
							<span class="notif-foot-time">—</span>
						{/if}
					</div>
				</div>
			</div>

			<!-- Shared Alert Events -->
			<div class="notif-events-block">
				<div class="notif-events-head">
					<span class="overline">Alert events</span>
					<span class="field-hint">Shared across all enabled channels · auto-saves</span>
				</div>
				<div class="notif-events-grid">
					{#each EVENTS_META as ev (ev.key)}
						<label class="notif-event-item">
							<span class="notif-event-copy">
								<span class="notif-event-title">{ev.title}</span>
								<span class="notif-event-sub">{ev.sub}</span>
							</span>
							<span class="switch">
								<input
									type="checkbox"
									checked={notifications.events[ev.key]}
									disabled={!!busy['events']}
									onchange={(e) => {
										const checked = (e.target as HTMLInputElement).checked;
										void patchNotifications(
											'events',
											{ events: { [ev.key]: checked } },
											'Alert events updated'
										);
									}}
								/>
								<span class="switch-track"><span class="switch-thumb"></span></span>
							</span>
						</label>
					{/each}
				</div>
			</div>
		{/if}
	</div>
</section>
