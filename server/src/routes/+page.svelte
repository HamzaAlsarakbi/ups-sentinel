<script lang="ts">
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import type { PublicClient, PushAlertEvents, SentinelState } from '$lib/types';
	import { buildClientPayload, type ClientForm } from '$lib/ui';
	import { clampNonNegativeInt, deriveClientStatus, filterUserRwVariables } from '$lib/ui/format';
	import { APP_LOGOS, getStoredLogo, type AppLogoConcept } from '$lib/ui/icons';
	import { isDemoMode } from '$lib/demo/flag';
	import { apiRequest, fetchState, subscribeState } from '$lib/client/transport';
	import AppLogo from '$lib/components/AppLogo.svelte';
	import DemoBar from '$lib/components/DemoBar.svelte';
	import Icon from '$lib/components/Icon.svelte';
	import UpsHero from '$lib/components/UpsHero.svelte';
	import NotificationsCard from '$lib/components/NotificationsCard.svelte';
	import ConfirmDialog, { type ConfirmRequest } from '$lib/components/ConfirmDialog.svelte';
	import ClientDialog from '$lib/components/ClientDialog.svelte';
	import PushNotificationsPanel from '$lib/components/PushNotificationsPanel.svelte';

	let { data }: { data: { authEnabled: boolean; authed: boolean } } = $props();

	const NBSP = '\u00a0';

	interface ToastItem {
		id: number;
		message: string;
		kind: 'ok' | 'warn' | 'error';
	}

	let appState = $state<SentinelState | null>(null);
	let connected = $state(false);
	let busy = $state<Record<string, boolean>>({});
	let rwEdits = $state<Record<string, string>>({});
	let pingMsg = $state<Record<string, { ok: boolean; text: string }>>({});
	let wolFlashing = $state<Record<string, boolean>>({});
	let editingClient = $state<ClientForm | null>(null);
	let clientSaveError = $state<string | null>(null);
	let confirmReq = $state<ConfirmRequest | null>(null);
	let toasts = $state<ToastItem[]>([]);
	let activeLogo = $state<AppLogoConcept>(APP_LOGOS[0]);
	let nextToastId = 1;

	const ups = $derived(appState?.ups ?? null);
	const caps = $derived(appState?.capabilities ?? null);
	const sortedClients = $derived(
		[...(appState?.clients ?? [])].sort((a, b) => a.shutdownOrder - b.shutdownOrder)
	);
	const railClients = $derived(sortedClients.filter((c) => c.enabled));
	const userRwVars = $derived(caps ? filterUserRwVariables(caps.rw) : []);
	const railLive = $derived(!!ups?.onBattery || !!appState?.policy.triggered);

	function hasCmd(c: string): boolean {
		return !!caps?.commands.includes(c);
	}

	function pushToast(message: string, kind: 'ok' | 'warn' | 'error' = 'ok') {
		const id = nextToastId++;
		toasts = [...toasts, { id, message, kind }];
		setTimeout(() => {
			toasts = toasts.filter((t) => t.id !== id);
		}, 4200);
	}

	function dismissToast(id: number) {
		toasts = toasts.filter((t) => t.id !== id);
	}

	onMount(() => {
		activeLogo = getStoredLogo();

		void fetchState().then((s) => {
			if (s) appState = s;
		});

		return subscribeState(
			(s) => {
				appState = s;
			},
			(isConnected) => {
				connected = isConnected;
			}
		);
	});

	async function api(path: string, method = 'POST', body?: unknown) {
		return apiRequest(path, method, body, {
			onUnauthorized: () => {
				location.href = '/login';
			}
		});
	}

	async function withBusy(key: string, fn: () => Promise<unknown>): Promise<boolean> {
		busy = { ...busy, [key]: true };
		try {
			await fn();
			return true;
		} catch (err) {
			pushToast((err as Error).message || 'Request failed', 'error');
			return false;
		} finally {
			busy = { ...busy, [key]: false };
		}
	}

	async function refresh() {
		const s = await fetchState();
		if (s) appState = s;
	}

	// ---------- UPS commands ----------
	function executeCmd(command: string) {
		withBusy('cmd:' + command, async () => {
			await api('/api/ups/control', 'POST', { command });
			pushToast(`Command sent: ${command}`, command === 'load.off' ? 'warn' : 'ok');
		});
	}

	function runCmd(command: string) {
		if (command === 'load.off') {
			const modelLabel = [ups?.mfr, ups?.model].filter(Boolean).join(' ') || 'this UPS';
			confirmReq = {
				title: 'Cut UPS load power?',
				message: `This issues load.off to ${modelLabel} and drops output power immediately.`,
				callout:
					'Single load bank warning: every connected machine, network device, and this host will lose power without a graceful shutdown.',
				confirmLabel: 'Cut power now',
				onConfirm: () => executeCmd(command)
			};
			return;
		}
		if (command === 'test.battery.start.deep') {
			confirmReq = {
				title: 'Start deep battery self-test?',
				message: 'A deep self-test discharges the battery to calibrate runtime.',
				callout: 'Available backup runtime is reduced until the battery recharges.',
				confirmLabel: 'Start deep test',
				onConfirm: () => executeCmd(command)
			};
			return;
		}
		executeCmd(command);
	}

	function saveRw(name: string) {
		const value = rwEdits[name];
		if (value === undefined || value.trim() === '') return;
		withBusy('rw:' + name, async () => {
			await api('/api/ups/control', 'POST', { variable: name, value });
			const next = { ...rwEdits };
			delete next[name];
			rwEdits = next;
			pushToast(`Saved ${name} = ${value}`, 'ok');
		});
	}

	// ---------- Settings ----------
	function patchSettings(
		patch: Record<string, unknown>,
		toastMsg = 'Auto-shutdown policy updated'
	) {
		withBusy('settings', async () => {
			await api('/api/settings', 'PATCH', patch);
			pushToast(toastMsg, 'ok');
		});
	}

	function patchPushSettings(patch: { enabled?: boolean; events?: Partial<PushAlertEvents> }) {
		patchSettings({ push: patch }, 'Push notification settings updated');
	}

	function handleNumericSetting(
		key: 'onBatteryGraceSec' | 'chargeThresholdPct' | 'runtimeThresholdSec',
		inputEl: HTMLInputElement
	) {
		const fallback = appState?.settings[key] ?? 0;
		const clamped = clampNonNegativeInt(inputEl.value, fallback);
		const value = key === 'chargeThresholdPct' ? Math.min(100, clamped) : clamped;
		inputEl.value = String(value);
		if (value !== fallback) {
			patchSettings({ [key]: value });
		}
	}

	// ---------- Clients ----------
	function newClient() {
		clientSaveError = null;
		editingClient = {
			name: '',
			mac: '',
			ip: '',
			agentPort: 8765,
			agentToken: '',
			broadcastAddr: '255.255.255.255',
			wolPort: 9,
			shutdownOrder: 100,
			shutdownDelaySec: 5,
			enabled: true,
			os: 'linux',
			notes: ''
		};
	}

	function editClient(c: PublicClient) {
		clientSaveError = null;
		editingClient = { ...c, agentToken: '' };
	}

	async function saveClient(draft: ClientForm) {
		clientSaveError = null;
		const payload = buildClientPayload(draft);
		busy = { ...busy, saveClient: true };
		try {
			if (draft.id) {
				await api(`/api/clients/${draft.id}`, 'PATCH', payload);
				pushToast(`Updated ${draft.name}`, 'ok');
			} else {
				await api('/api/clients', 'POST', payload);
				pushToast(`Added ${draft.name}`, 'ok');
			}
			editingClient = null;
			await refresh();
		} catch (err) {
			// Surface save failures inline inside the modal because <dialog> sits
			// in the top layer above .toast-stack and makes the background inert.
			clientSaveError = (err as Error).message || 'Failed to save machine';
		} finally {
			busy = { ...busy, saveClient: false };
		}
	}

	function removeClient(c: PublicClient) {
		confirmReq = {
			title: `Delete \u201c${c.name}\u201d?`,
			message: `Remove ${c.name} from UPS Sentinel. Its agent credentials and shutdown order entry will be deleted.`,
			confirmLabel: 'Delete machine',
			onConfirm: () => {
				withBusy('del:' + c.id, async () => {
					await api(`/api/clients/${c.id}`, 'DELETE');
					pushToast(`Deleted ${c.name}`, 'ok');
					await refresh();
				});
			}
		};
	}

	function wake(c: PublicClient) {
		withBusy('wake:' + c.id, async () => {
			await api(`/api/clients/${c.id}/wake`, 'POST');
			pushToast(`Wake-on-LAN packet sent to ${c.name}`, 'ok');
			wolFlashing = { ...wolFlashing, [c.id]: true };
			setTimeout(() => {
				wolFlashing = { ...wolFlashing, [c.id]: false };
			}, 750);
		});
	}

	function pingClient(c: PublicClient) {
		if (!c.ip.trim()) return;
		withBusy('ping:' + c.id, async () => {
			const r = (await api(`/api/clients/${c.id}/ping`, 'POST')) as {
				ok: boolean;
				latencyMs: number;
				version?: string | null;
				error?: string | null;
			};
			pingMsg = {
				...pingMsg,
				[c.id]: r.ok
					? {
							ok: true,
							text: `${r.latencyMs}${NBSP}ms${r.version ? ` · agent ${r.version}` : ''}`
						}
					: { ok: false, text: `unreachable · ${r.error ?? 'no response'}` }
			};
			await refresh();
		});
	}

	function shutdownClient(c: PublicClient) {
		confirmReq = {
			title: `Shut down \u201c${c.name}\u201d?`,
			message: `Send an immediate graceful shutdown command to ${c.name} (${c.ip || c.mac}).`,
			confirmLabel: 'Shut down machine',
			onConfirm: () => {
				withBusy('off:' + c.id, async () => {
					await api(`/api/clients/${c.id}/shutdown`, 'POST');
					pushToast(`Shutdown signal sent to ${c.name}`, 'warn');
				});
			}
		};
	}

	async function logout() {
		await api('/api/auth/logout', 'POST');
		location.href = '/login';
	}

	function fmtTime(ts: number | null): string {
		if (!ts) return '—';
		return new Date(ts).toLocaleTimeString([], { hour12: false });
	}
</script>

<main class="wrap">
	{#if isDemoMode()}
		<DemoBar />
	{/if}

	<header class="topbar spring-in" style="--stagger: 0">
		<a class="brand" href={resolve('/')}>
			<span class="brand-mark-slot"><AppLogo id={activeLogo.id} /></span>
			<div class="brand-copy">
				<h1>UPS Sentinel</h1>
				<span class="brand-sub"><bdi>{ups?.model || 'NUT telemetry console'}</bdi></span>
			</div>
		</a>

		<nav class="nav-pills" aria-label="Primary pages">
			<a class="nav-pill active" href={resolve('/')}>Console</a>
			<a class="nav-pill" href={resolve('/icons')}>Icons gallery</a>
			{#if !isDemoMode()}
				<a class="nav-pill" href={resolve('/login')}>Passkey</a>
			{/if}
		</nav>

		<div class="topbar-right">
			<span class="badge {connected ? 'mains' : 'neutral'}">
				<span class="beacon"></span>
				<span>{connected ? 'Live' : 'Reconnecting…'}</span>
			</span>
			{#if data.authEnabled}
				<button type="button" class="sm ghost" onclick={logout}>Log out</button>
			{/if}
		</div>
	</header>

	<UpsHero
		{appState}
		{connected}
		muteBusy={!!busy['cmd:beeper.mute']}
		onMute={() => runCmd('beeper.mute')}
	/>

	<!-- Client Fleet & Shutdown Rail -->
	<section class="section spring-in" style="--stagger: 2" aria-labelledby="fleet-heading">
		<div class="section-header">
			<div class="section-title-wrap">
				<h2 id="fleet-heading">Client fleet &amp; shutdown rail</h2>
				<span class="section-meta">
					{#if appState}
						{sortedClients.length}
						{sortedClients.length === 1 ? 'machine' : 'machines'} · {railClients.length} in shutdown rail
					{:else}
						Loading…
					{/if}
				</span>
			</div>
			<button type="button" class="primary sm" onclick={newClient}>
				<Icon name="plus" />
				Add machine
			</button>
		</div>

		{#if railClients.length > 0}
			<div class="rail-pipeline" aria-label="Ordered shutdown sequence">
				{#each railClients as c, idx (c.id)}
					<div
						class="rail-pipe-node"
						class:armed={!!ups?.onBattery && !appState?.policy.triggered}
						class:firing={!!appState?.policy.triggered}
						style="--node-i: {idx}"
					>
						<span class="rail-pipe-order">#{c.shutdownOrder}</span>
						<span class="rail-pipe-name"><bdi>{c.name}</bdi></span>
					</div>
					{#if idx < railClients.length - 1}
						<div class="rail-pipe-link">
							<span class="rail-pipe-wire" class:live={railLive}></span>
							<span class="rail-pipe-delay">+{c.shutdownDelaySec}{NBSP}s</span>
						</div>
					{/if}
				{/each}
			</div>
		{/if}

		<!-- Desktop Table -->
		<div class="panel flush fleet-table-card">
			<div class="fleet-table-wrap">
				<table class="fleet-table">
					<thead>
						<tr>
							<th>Order</th>
							<th>Machine</th>
							<th>Health</th>
							<th>Network</th>
							<th>Last seen</th>
							<th style="text-align: end">Actions</th>
						</tr>
					</thead>
					<tbody>
						{#if !appState}
							<tr>
								<td colspan="6"><div class="skeleton" style="height: 28px"></div></td>
							</tr>
						{:else if sortedClients.length === 0}
							<tr>
								<td colspan="6">
									<div class="empty-state">
										<p>No client machines registered yet.</p>
										<button type="button" class="primary sm" onclick={newClient}>
											Add your first machine
										</button>
									</div>
								</td>
							</tr>
						{:else}
							{#each sortedClients as c, idx (c.id)}
								{@const health = deriveClientStatus(c)}
								{@const ping = pingMsg[c.id]}
								{@const pingBusy = !!busy['ping:' + c.id]}
								{@const noIp = !c.ip.trim()}
								<tr class="row-spring" class:wol-flash={!!wolFlashing[c.id]} style="--row-i: {idx}">
									<td>
										{#if c.enabled}
											<span class="rail-pill">
												#{c.shutdownOrder}
												<span class="delay">+{c.shutdownDelaySec}{NBSP}s</span>
											</span>
										{:else}
											<span class="rail-pill excluded">Excluded</span>
										{/if}
									</td>
									<td class="client-name-cell">
										<div class="client-name-row">
											<span class="client-name" title={c.name}><bdi>{c.name}</bdi></span>
											{#if c.os}<span class="os-tag">{c.os}</span>{/if}
										</div>
										{#if c.notes}
											<div class="client-notes" title={c.notes}><bdi>{c.notes}</bdi></div>
										{/if}
									</td>
									<td>
										<div class="health-stack">
											<span class="badge {health.tone}">
												<span class="beacon"></span>{health.label}
											</span>
											<span class="health-source">{health.source}</span>
											{#if pingBusy}
												<span class="pinging-sonar"><span class="beacon"></span>Pinging…</span>
											{:else if ping}
												<span class="ping-inline {ping.ok ? 'ok' : 'bad'}">
													<Icon name={ping.ok ? 'check' : 'close'} />
													{ping.text}
												</span>
											{/if}
										</div>
									</td>
									<td>
										<div class="net-stack">
											<span><bdi>{c.ip || '—'}</bdi></span>
											<span class="net-mac">{c.mac}</span>
										</div>
									</td>
									<td class="time-cell">{fmtTime(c.status.lastHeartbeat)}</td>
									<td>
										<div class="actions-cluster">
											<button
												type="button"
												class="sm ghost"
												disabled={noIp || pingBusy}
												title={noIp ? 'Add an IP address to ping' : 'Ping reachability'}
												onclick={() => pingClient(c)}
											>
												<Icon name="ping-radar" />
												{pingBusy ? 'Pinging…' : 'Ping'}
											</button>
											<button
												type="button"
												class="sm ghost"
												disabled={!!busy['wake:' + c.id]}
												onclick={() => wake(c)}
											>
												<Icon name="wake-wol" />
												Wake
											</button>
											<button type="button" class="sm ghost" onclick={() => editClient(c)}>
												Edit
											</button>
											<span class="actions-divider" aria-hidden="true"></span>
											<button
												type="button"
												class="sm danger"
												disabled={!!busy['off:' + c.id]}
												onclick={() => shutdownClient(c)}
											>
												Shutdown
											</button>
											<button
												type="button"
												class="sm ghost icon-only"
												disabled={!!busy['del:' + c.id]}
												aria-label={`Delete ${c.name}`}
												title="Delete machine"
												onclick={() => removeClient(c)}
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

		<!-- Mobile Cards (< 768px) -->
		<div class="fleet-cards">
			{#if !appState}
				<div class="fleet-card">
					<div class="skeleton" style="height: 24px; width: 65%"></div>
				</div>
			{:else if sortedClients.length === 0}
				<div class="fleet-card empty-state">
					<p>No client machines registered yet.</p>
					<button type="button" class="primary sm" onclick={newClient}>
						Add your first machine
					</button>
				</div>
			{:else}
				{#each sortedClients as c, idx (c.id)}
					{@const health = deriveClientStatus(c)}
					{@const ping = pingMsg[c.id]}
					{@const pingBusy = !!busy['ping:' + c.id]}
					{@const noIp = !c.ip.trim()}
					<article
						class="fleet-card row-spring"
						class:wol-flash={!!wolFlashing[c.id]}
						style="--row-i: {idx}"
					>
						<div class="fleet-card-top">
							<div style="min-width: 0">
								<div class="client-name-row">
									<span class="client-name"><bdi>{c.name}</bdi></span>
									{#if c.os}<span class="os-tag">{c.os}</span>{/if}
								</div>
								{#if c.notes}
									<div class="client-notes" style="white-space: normal; margin-top: 4px">
										<bdi>{c.notes}</bdi>
									</div>
								{/if}
							</div>
							{#if c.enabled}
								<span class="rail-pill">
									#{c.shutdownOrder}
									<span class="delay">+{c.shutdownDelaySec}{NBSP}s</span>
								</span>
							{:else}
								<span class="rail-pill excluded">Excluded</span>
							{/if}
						</div>

						<div class="health-stack">
							<div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap">
								<span class="badge {health.tone}"><span class="beacon"></span>{health.label}</span>
								<span class="health-source">{health.source}</span>
							</div>
							{#if pingBusy}
								<span class="pinging-sonar"><span class="beacon"></span>Pinging…</span>
							{:else if ping}
								<span class="ping-inline {ping.ok ? 'ok' : 'bad'}">
									<Icon name={ping.ok ? 'check' : 'close'} />
									{ping.text}
								</span>
							{/if}
						</div>

						<div class="fleet-card-meta">
							<div class="fleet-card-kv">
								<span class="k">IP address</span>
								<span class="v"><bdi>{c.ip || '—'}</bdi></span>
							</div>
							<div class="fleet-card-kv">
								<span class="k">MAC address</span>
								<span class="v">{c.mac}</span>
							</div>
							<div class="fleet-card-kv">
								<span class="k">Last heartbeat</span>
								<span class="v">{fmtTime(c.status.lastHeartbeat)}</span>
							</div>
						</div>

						<div class="fleet-card-actions">
							<div class="fleet-card-actions-row">
								<button
									type="button"
									class="ghost"
									disabled={noIp || pingBusy}
									onclick={() => pingClient(c)}
								>
									<Icon name="ping-radar" />
									{pingBusy ? 'Pinging…' : 'Ping'}
								</button>
								<button
									type="button"
									class="ghost"
									disabled={!!busy['wake:' + c.id]}
									onclick={() => wake(c)}
								>
									<Icon name="wake-wol" />
									Wake
								</button>
								<button type="button" class="ghost" onclick={() => editClient(c)}>Edit</button>
							</div>
							<div class="fleet-card-actions-row destructive">
								<button
									type="button"
									class="danger"
									disabled={!!busy['off:' + c.id]}
									onclick={() => shutdownClient(c)}
								>
									Shutdown
								</button>
								<button
									type="button"
									class="ghost"
									disabled={!!busy['del:' + c.id]}
									onclick={() => removeClient(c)}
								>
									<Icon name="trash-delete" />
									Delete
								</button>
							</div>
						</div>
					</article>
				{/each}
			{/if}
		</div>
	</section>

	<!-- Secondary 2-Column Workbench: UPS Controls + Auto-Shutdown Policy -->
	<section class="section workbench" aria-label="UPS controls and shutdown policy">
		<!-- UPS Controls -->
		<div class="panel spring-in" style="--stagger: 3">
			<div class="panel-header">
				<div class="panel-header-title">
					<Icon name="edit-sliders" />
					<h2>UPS controls</h2>
				</div>
				{#if caps}
					<span class="section-meta">{caps.commands.length} commands</span>
				{/if}
			</div>

			{#if !caps}
				<div class="skeleton" style="height: 36px; margin-bottom: 12px"></div>
				<div class="skeleton" style="height: 36px; width: 82%"></div>
			{:else}
				<div class="control-group">
					<span class="overline">Beeper</span>
					<div class="btn-group">
						<button
							type="button"
							class="sm"
							disabled={!hasCmd('beeper.mute') || !!busy['cmd:beeper.mute']}
							onclick={() => runCmd('beeper.mute')}
						>
							<Icon name="beeper-mute" />
							Mute
						</button>
						<button
							type="button"
							class="sm"
							disabled={!hasCmd('beeper.disable') || !!busy['cmd:beeper.disable']}
							onclick={() => runCmd('beeper.disable')}
						>
							Disable
						</button>
						<button
							type="button"
							class="sm"
							disabled={!hasCmd('beeper.enable') || !!busy['cmd:beeper.enable']}
							onclick={() => runCmd('beeper.enable')}
						>
							<Icon name="beeper-on" />
							Enable
						</button>
					</div>
				</div>

				<div class="control-group">
					<span class="overline">Battery self-test</span>
					<div class="btn-group">
						<button
							type="button"
							class="sm"
							disabled={!hasCmd('test.battery.start.quick') ||
								!!busy['cmd:test.battery.start.quick']}
							onclick={() => runCmd('test.battery.start.quick')}
						>
							<Icon name="self-test" />
							Quick test
						</button>
						<button
							type="button"
							class="sm"
							disabled={!hasCmd('test.battery.start.deep') || !!busy['cmd:test.battery.start.deep']}
							onclick={() => runCmd('test.battery.start.deep')}
						>
							Deep test
						</button>
						<button
							type="button"
							class="sm"
							disabled={!hasCmd('test.battery.stop') || !!busy['cmd:test.battery.stop']}
							onclick={() => runCmd('test.battery.stop')}
						>
							Stop test
						</button>
					</div>
				</div>

				{#if hasCmd('load.off') || hasCmd('load.on')}
					<div class="breaker-bay">
						<div class="breaker-head">
							<Icon name="breaker-off" />
							<span class="overline" style="color: inherit">Master load breaker</span>
						</div>
						<p class="breaker-note">
							Single load bank: cutting load power drops every connected machine and this host
							immediately.
						</p>
						<div class="btn-group">
							<button
								type="button"
								class="sm danger"
								disabled={!hasCmd('load.off') || !!busy['cmd:load.off']}
								onclick={() => runCmd('load.off')}
							>
								<Icon name="breaker-off" />
								Cut load power
							</button>
							<button
								type="button"
								class="sm ghost"
								disabled={!hasCmd('load.on') || !!busy['cmd:load.on']}
								onclick={() => runCmd('load.on')}
							>
								<Icon name="breaker-on" />
								Restore load
							</button>
						</div>
					</div>
				{/if}

				{#if userRwVars.length > 0}
					<div class="control-group">
						<span class="overline">UPS thresholds &amp; delays</span>
						<div class="rw-list">
							{#each userRwVars as v (v.name)}
								{@const live = ups?.vars[v.name] ?? v.value}
								{@const draftVal = rwEdits[v.name] ?? live}
								{@const dirty = rwEdits[v.name] !== undefined && rwEdits[v.name] !== live}
								<div class="rw-item">
									<div class="rw-label-row">
										<label class="rw-label" for={`rw-${v.name}`}>
											{v.label}{v.unit ? ` (${v.unit})` : ''}
										</label>
										<span class="rw-key">{v.name}</span>
									</div>
									<div class="rw-input-row">
										<input
											id={`rw-${v.name}`}
											type="text"
											class="mono tabular"
											value={draftVal}
											oninput={(e) => {
												rwEdits = {
													...rwEdits,
													[v.name]: (e.target as HTMLInputElement).value
												};
											}}
										/>
										<button
											type="button"
											class="sm {dirty ? 'primary' : 'ghost'}"
											disabled={!dirty || !!busy['rw:' + v.name]}
											onclick={() => saveRw(v.name)}
										>
											Save
										</button>
									</div>
								</div>
							{/each}
						</div>
					</div>
				{/if}
			{/if}
		</div>

		<!-- Auto-Shutdown Policy -->
		<div class="panel spring-in" style="--stagger: 4">
			<div class="panel-header">
				<div class="panel-header-title">
					<Icon name="policy-shield" />
					<h2>Auto-shutdown policy</h2>
				</div>
				{#if appState}
					<span class="badge {appState.settings.autoShutdownEnabled ? 'mains' : 'neutral'}">
						{appState.settings.autoShutdownEnabled ? 'Armed' : 'Disabled'}
					</span>
				{/if}
			</div>

			{#if !appState}
				<div class="skeleton" style="height: 44px; margin-bottom: 12px"></div>
				<div class="skeleton" style="height: 44px; margin-bottom: 12px"></div>
				<div class="skeleton" style="height: 44px; width: 78%"></div>
			{:else}
				<label class="toggle-row">
					<span class="toggle-copy">
						<span class="toggle-title">Shut down clients on battery</span>
						<span class="toggle-sub">
							Runs the ordered shutdown rail when any threshold trips
						</span>
					</span>
					<span class="switch">
						<input
							type="checkbox"
							checked={appState.settings.autoShutdownEnabled}
							disabled={!!busy['settings']}
							onchange={(e) =>
								patchSettings({
									autoShutdownEnabled: (e.target as HTMLInputElement).checked
								})}
						/>
						<span class="switch-track"><span class="switch-thumb"></span></span>
					</span>
				</label>

				<label class="toggle-row">
					<span class="toggle-copy">
						<span class="toggle-title">Trigger immediately on low battery</span>
						<span class="toggle-sub">Bypass grace timer when NUT reports LB</span>
					</span>
					<span class="switch">
						<input
							type="checkbox"
							checked={appState.settings.triggerOnLowBattery}
							disabled={!!busy['settings']}
							onchange={(e) =>
								patchSettings({
									triggerOnLowBattery: (e.target as HTMLInputElement).checked
								})}
						/>
						<span class="switch-track"><span class="switch-thumb"></span></span>
					</span>
				</label>

				<div class="policy-grid">
					<div class="field">
						<label class="field-label" for="policy-grace"><span>Grace period</span></label>
						<div class="input-with-unit">
							<input
								id="policy-grace"
								type="number"
								min="0"
								value={appState.settings.onBatteryGraceSec}
								disabled={!!busy['settings']}
								onchange={(e) =>
									handleNumericSetting('onBatteryGraceSec', e.target as HTMLInputElement)}
							/>
							<span class="input-unit">s</span>
						</div>
					</div>
					<div class="field">
						<label class="field-label" for="policy-charge"><span>Charge floor</span></label>
						<div class="input-with-unit">
							<input
								id="policy-charge"
								type="number"
								min="0"
								max="100"
								value={appState.settings.chargeThresholdPct}
								disabled={!!busy['settings']}
								onchange={(e) =>
									handleNumericSetting('chargeThresholdPct', e.target as HTMLInputElement)}
							/>
							<span class="input-unit">%</span>
						</div>
						<span class="field-hint">0 = off</span>
					</div>
					<div class="field">
						<label class="field-label" for="policy-runtime"><span>Runtime floor</span></label>
						<div class="input-with-unit">
							<input
								id="policy-runtime"
								type="number"
								min="0"
								value={appState.settings.runtimeThresholdSec}
								disabled={!!busy['settings']}
								onchange={(e) =>
									handleNumericSetting('runtimeThresholdSec', e.target as HTMLInputElement)}
							/>
							<span class="input-unit">s</span>
						</div>
						<span class="field-hint">0 = off</span>
					</div>
				</div>

				<label class="toggle-row" style="border-bottom: none; margin-bottom: 0">
					<span class="toggle-copy">
						<span class="toggle-title">Also shut down this host</span>
						<span class="toggle-sub">
							Runs <code>SELF_SHUTDOWN_CMD</code> after all clients finish
						</span>
					</span>
					<span class="switch">
						<input
							type="checkbox"
							checked={appState.settings.shutdownSelf}
							disabled={!!busy['settings']}
							onchange={(e) =>
								patchSettings({
									shutdownSelf: (e.target as HTMLInputElement).checked
								})}
						/>
						<span class="switch-track"><span class="switch-thumb"></span></span>
					</span>
				</label>

				<div class="policy-status-bar">
					<span class="overline" style="display: block; margin-bottom: 4px">Policy engine</span>
					<span>{appState.policy.message}</span>
				</div>
			{/if}
		</div>
	</section>

	<!-- Alert Notifications -->
	<NotificationsCard
		notifications={appState?.notifications ?? null}
		onToast={pushToast}
		onConfirm={(req) => {
			confirmReq = req;
		}}
		onUpdated={(next) => {
			if (appState) appState = { ...appState, notifications: next };
		}}
	/>

	<!-- Push Notifications -->
	<PushNotificationsPanel
		pushState={appState?.push ?? null}
		pushSettings={appState?.settings.push ?? null}
		settingsBusy={!!busy['settings']}
		onPatchPushSettings={patchPushSettings}
		onRefresh={refresh}
		onToast={pushToast}
	/>

	<!-- Activity Stream -->
	<section class="section spring-in" style="--stagger: 6" aria-labelledby="log-heading">
		<div class="section-header">
			<div class="section-title-wrap">
				<h2 id="log-heading">Activity stream</h2>
				<span class="section-meta">Live daemon, NUT, and client events</span>
			</div>
		</div>
		<div class="panel" style="padding: var(--space-3)">
			<div class="log-well" role="log" aria-live="polite">
				{#each (appState?.log ?? []).slice().reverse() as entry, idx (`${entry.ts}-${idx}`)}
					<div class="log-line is-{entry.level}">
						<span class="log-ts">{fmtTime(entry.ts)}</span>
						<span class="log-lvl {entry.level}">
							{entry.level === 'error' ? 'ERR' : entry.level === 'warn' ? 'WARN' : 'INFO'}
						</span>
						<span class="log-msg"><bdi>{entry.msg}</bdi></span>
					</div>
				{:else}
					<div style="padding: 12px 4px; color: var(--ink-muted)">No activity recorded yet.</div>
				{/each}
			</div>
		</div>
	</section>
</main>

<ConfirmDialog request={confirmReq} onClose={() => (confirmReq = null)} />

<ClientDialog
	client={editingClient}
	saving={!!busy['saveClient']}
	serverError={clientSaveError}
	onClose={() => {
		editingClient = null;
		clientSaveError = null;
	}}
	onSave={saveClient}
	onCopied={() => pushToast('Agent ID copied to clipboard', 'ok')}
/>

<div class="toast-stack" aria-live="polite">
	{#each toasts as t (t.id)}
		<div class="toast {t.kind}" role={t.kind === 'error' ? 'alert' : 'status'}>
			<div class="toast-body">{t.message}</div>
			<button
				type="button"
				class="ghost icon-only"
				style="min-height: 24px; width: 24px; border: none"
				aria-label="Dismiss"
				onclick={() => dismissToast(t.id)}
			>
				<Icon name="close" />
			</button>
		</div>
	{/each}
</div>
