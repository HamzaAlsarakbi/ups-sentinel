<script lang="ts">
	import { onMount } from 'svelte';
	import type { SentinelState, PublicClient } from '$lib/types';

	type ClientForm = Partial<PublicClient> & { agentToken?: string };

	let { data }: { data: { authEnabled: boolean; authed: boolean } } = $props();

	let appState = $state<SentinelState | null>(null);
	let connected = $state(false);
	let busy: Record<string, boolean> = $state({});

	const ups = $derived(appState?.ups ?? null);
	const caps = $derived(appState?.capabilities ?? null);

	function hasCmd(c: string): boolean {
		return !!caps?.commands.includes(c);
	}

	function redirectToLogin() {
		location.href = `/login?redirect=${encodeURIComponent(location.pathname)}`;
	}

	// ---------- data feed ----------
	onMount(() => {
		void refresh().catch(() => {});

		const es = new EventSource('/api/stream');
		es.addEventListener('state', (e) => {
			appState = JSON.parse((e as MessageEvent).data);
			connected = true;
		});
		es.onerror = () => (connected = false);
		es.onopen = () => (connected = true);
		return () => es.close();
	});

	async function api(path: string, method = 'POST', body?: unknown) {
		const res = await fetch(path, {
			method,
			headers: body ? { 'content-type': 'application/json' } : undefined,
			body: body ? JSON.stringify(body) : undefined
		});
		if (res.status === 401) {
			redirectToLogin();
			throw new Error('Session expired');
		}
		if (!res.ok) {
			const err = await res.json().catch(() => ({ message: res.statusText }));
			throw new Error(err.message || err.error || `HTTP ${res.status}`);
		}
		return res.json().catch(() => ({}));
	}

	async function withBusy(key: string, fn: () => Promise<unknown>) {
		busy = { ...busy, [key]: true };
		try {
			await fn();
		} catch (err) {
			alert((err as Error).message);
		} finally {
			busy = { ...busy, [key]: false };
		}
	}

	// ---------- UPS controls ----------
	function runCmd(command: string, confirmMsg?: string) {
		if (confirmMsg && !confirm(confirmMsg)) return;
		withBusy('cmd:' + command, () => api('/api/ups/control', 'POST', { command }));
	}

	let rwEdits: Record<string, string> = $state({});
	function saveRw(name: string) {
		const value = rwEdits[name];
		if (value === undefined || value === '') return;
		withBusy('rw:' + name, async () => {
			await api('/api/ups/control', 'POST', { variable: name, value });
			const next = { ...rwEdits };
			delete next[name];
			rwEdits = next;
		});
	}

	// ---------- settings ----------
	function patchSettings(patch: Record<string, unknown>) {
		withBusy('settings', () => api('/api/settings', 'PATCH', patch));
	}

	// ---------- clients ----------
	let dialog: HTMLDialogElement | undefined = $state();
	let editing: ClientForm | null = $state(null);
	// The agent id is masked by default and revealed/copied on demand.
	let showAgentId = $state(false);
	let copiedId = $state(false);

	function newClient() {
		showAgentId = false;
		copiedId = false;
		editing = {
			name: '',
			mac: '',
			ip: '',
			agentPort: 8765,
			agentToken: '',
			hasAgentToken: false,
			broadcastAddr: '255.255.255.255',
			wolPort: 9,
			shutdownOrder: 100,
			shutdownDelaySec: 5,
			enabled: true,
			os: 'linux',
			notes: ''
		};
		dialog?.showModal();
	}

	function editClient(c: PublicClient) {
		showAgentId = false;
		copiedId = false;
		editing = { ...c, agentToken: '' };
		dialog?.showModal();
	}

	/**
	 * Copy text to the clipboard. navigator.clipboard is undefined in a
	 * non-secure context — i.e. the default plain-HTTP LAN deployment — so fall
	 * back to a hidden <textarea> + execCommand, which works over HTTP.
	 */
	async function copyToClipboard(text: string): Promise<boolean> {
		try {
			if (window.isSecureContext && navigator.clipboard?.writeText) {
				await navigator.clipboard.writeText(text);
				return true;
			}
		} catch {
			// fall through to the legacy path
		}
		try {
			const ta = document.createElement('textarea');
			ta.value = text;
			ta.style.position = 'fixed';
			ta.style.opacity = '0';
			document.body.appendChild(ta);
			ta.focus();
			ta.select();
			const ok = document.execCommand('copy');
			document.body.removeChild(ta);
			return ok;
		} catch {
			return false;
		}
	}

	async function copyAgentId() {
		if (!editing?.id) return;
		if (await copyToClipboard(editing.id)) {
			copiedId = true;
			setTimeout(() => (copiedId = false), 1500);
		}
	}

	async function saveClient() {
		if (!editing) return;
		const id = editing.id;
		const payload: Record<string, unknown> = {
			name: editing.name,
			mac: editing.mac,
			ip: editing.ip,
			agentPort: editing.agentPort,
			broadcastAddr: editing.broadcastAddr,
			wolPort: editing.wolPort,
			shutdownOrder: editing.shutdownOrder,
			shutdownDelaySec: editing.shutdownDelaySec,
			enabled: editing.enabled,
			os: editing.os,
			notes: editing.notes
		};
		if (!id || (editing.agentToken && editing.agentToken.length > 0)) {
			payload.agentToken = editing.agentToken ?? '';
		}
		await withBusy('saveClient', async () => {
			if (id) await api(`/api/clients/${id}`, 'PATCH', payload);
			else await api('/api/clients', 'POST', payload);
			dialog?.close();
			editing = null;
			await refresh();
		});
	}

	function removeClient(c: PublicClient) {
		if (!confirm(`Delete client "${c.name}"?`)) return;
		withBusy('del:' + c.id, async () => {
			await api(`/api/clients/${c.id}`, 'DELETE');
			await refresh();
		});
	}

	function wake(c: PublicClient) {
		withBusy('wake:' + c.id, () => api(`/api/clients/${c.id}/wake`, 'POST'));
	}

	// Last manual ping result per client, shown inline next to the machine.
	let pingMsg: Record<string, { ok: boolean; text: string }> = $state({});

	function pingClient(c: PublicClient) {
		withBusy('ping:' + c.id, async () => {
			const r = await api(`/api/clients/${c.id}/ping`, 'POST');
			pingMsg = {
				...pingMsg,
				[c.id]: r.ok
					? {
							ok: true,
							text: `reachable · ${r.latencyMs}ms${r.version ? ` · agent ${r.version}` : ''}`
						}
					: { ok: false, text: `unreachable · ${r.error ?? 'no response'}` }
			};
			// Pull fresh state so the health badge reflects the new reachability.
			await refresh();
		});
	}

	function shutdownClient(c: PublicClient) {
		if (!confirm(`Send shutdown to "${c.name}"?`)) return;
		withBusy('off:' + c.id, () => api(`/api/clients/${c.id}/shutdown`, 'POST'));
	}

	async function refresh() {
		const res = await fetch('/api/state');
		if (res.status === 401) {
			redirectToLogin();
			return;
		}
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		appState = await res.json();
	}

	async function logout() {
		await api('/api/auth/logout', 'POST');
		location.href = '/login';
	}

	// ---------- formatting ----------
	function fmtRuntime(sec: number | null): string {
		if (sec === null) return '—';
		const m = Math.floor(sec / 60);
		const s = Math.floor(sec % 60);
		if (m >= 60) return `${Math.floor(m / 60)}h ${m % 60}m`;
		return `${m}m ${s}s`;
	}
	function fmtTime(ts: number | null): string {
		if (!ts) return '—';
		return new Date(ts).toLocaleTimeString();
	}

	const upsBadge = $derived.by(() => {
		if (!ups || !ups.reachable) return { cls: 'danger', text: 'NUT UNREACHABLE' };
		if (ups.lowBattery) return { cls: 'danger', text: 'LOW BATTERY' };
		if (ups.onBattery) return { cls: 'warn', text: 'ON BATTERY' };
		if (ups.online) return { cls: 'ok', text: 'ON LINE' };
		return { cls: 'muted', text: 'UNKNOWN' };
	});

	function clientBadge(h: string) {
		if (h === 'online') return 'ok';
		if (h === 'offline') return 'danger';
		return 'muted';
	}
</script>

<div class="wrap">
	<header class="topbar">
		<h1>
			🔋 UPS Sentinel
			<span class="badge {upsBadge.cls}"><span class="dot"></span>{upsBadge.text}</span>
		</h1>
		<div class="row">
			<span class="badge {connected ? 'ok' : 'muted'}">
				<span class="dot"></span>{connected ? 'live' : 'reconnecting'}
			</span>
			{#if data.authEnabled}
				<button class="sm" onclick={logout}>Log out</button>
			{/if}
		</div>
	</header>

	<div class="grid">
		<!-- UPS status -->
		<div class="card">
			<h2>UPS Status</h2>
			<div class="big-status">
				{ups?.charge ?? '—'}<span class="muted" style="font-size:1rem">%</span>
			</div>
			<div class="metric-row">
				<span class="label">Runtime left</span><span>{fmtRuntime(ups?.runtime ?? null)}</span>
			</div>
			<div class="metric-row">
				<span class="label">Load</span><span>
					{ups?.load ?? '—'}% {#if ups?.load != null && ups?.realpowerNominal}<span class="muted">
							(~{Math.round((ups.load / 100) * ups.realpowerNominal)}W of {ups.realpowerNominal}W)
						</span>{/if}
				</span>
			</div>
			<div class="metric-row">
				<span class="label">Input</span><span>{ups?.inputVoltage ?? '—'} V</span>
			</div>
			<div class="metric-row">
				<span class="label">Output</span><span>{ups?.outputVoltage ?? '—'} V</span>
			</div>
			<div class="metric-row">
				<span class="label">Battery</span><span>{ups?.batteryVoltage ?? '—'} V</span>
			</div>
			<div class="metric-row">
				<span class="label">Beeper</span><span>{ups?.beeper ?? '—'}</span>
			</div>
			<div class="metric-row">
				<span class="label">Self-test</span><span>{ups?.testResult ?? '—'}</span>
			</div>
			<div class="metric-row"><span class="label">Model</span><span>{ups?.model ?? '—'}</span></div>
			<p class="hint">
				Updated {fmtTime(ups?.updatedAt ?? null)}{#if ups?.error}
					· {ups.error}{/if}
			</p>
		</div>

		<!-- UPS controls -->
		<div class="card">
			<h2>UPS Controls</h2>
			{#if !caps}
				<p class="muted">Reading capabilities…</p>
			{:else}
				<p class="hint" style="margin-top:0">Beeper</p>
				<div class="btn-group">
					<button
						class="sm"
						disabled={!hasCmd('beeper.mute') || busy['cmd:beeper.mute']}
						onclick={() => runCmd('beeper.mute')}
					>
						Mute
					</button>
					<button
						class="sm"
						disabled={!hasCmd('beeper.disable') || busy['cmd:beeper.disable']}
						onclick={() => runCmd('beeper.disable')}
					>
						Disable
					</button>
					<button
						class="sm"
						disabled={!hasCmd('beeper.enable') || busy['cmd:beeper.enable']}
						onclick={() => runCmd('beeper.enable')}
					>
						Enable
					</button>
				</div>

				<p class="hint">Battery self-test</p>
				<div class="btn-group">
					<button
						class="sm"
						disabled={!hasCmd('test.battery.start.quick') || busy['cmd:test.battery.start.quick']}
						onclick={() => runCmd('test.battery.start.quick')}
					>
						Quick test
					</button>
					<button
						class="sm"
						disabled={!hasCmd('test.battery.start.deep') || busy['cmd:test.battery.start.deep']}
						onclick={() =>
							runCmd(
								'test.battery.start.deep',
								'Run a DEEP battery test? This drains the battery.'
							)}
					>
						Deep test
					</button>
					<button
						class="sm"
						disabled={!hasCmd('test.battery.stop') || busy['cmd:test.battery.stop']}
						onclick={() => runCmd('test.battery.stop')}
					>
						Stop test
					</button>
				</div>

				{#if hasCmd('load.off') || hasCmd('load.on')}
					<p class="hint">Load (⚠ affects everything plugged into the UPS)</p>
					<div class="btn-group">
						<button
							class="sm danger"
							disabled={!hasCmd('load.off') || busy['cmd:load.off']}
							onclick={() =>
								runCmd('load.off', '⚠ This cuts power to EVERYTHING on the UPS. Continue?')}
						>
							Load OFF
						</button>
						<button
							class="sm"
							disabled={!hasCmd('load.on') || busy['cmd:load.on']}
							onclick={() => runCmd('load.on')}
						>
							Load ON
						</button>
					</div>
				{/if}

				{#if caps.rw.length}
					<p class="hint">Settable values</p>
					{#each caps.rw as v (v.name)}
						{#if !v.name.startsWith('driver.')}
							<label class="field">
								<span>
									{v.name}{#if v.description}
										— {v.description}{/if}
								</span>
								<div class="row">
									<input
										value={rwEdits[v.name] ?? ups?.vars[v.name] ?? v.value}
										oninput={(e) => (rwEdits[v.name] = (e.target as HTMLInputElement).value)}
									/>
									<button class="sm" disabled={busy['rw:' + v.name]} onclick={() => saveRw(v.name)}>
										Set
									</button>
								</div>
							</label>
						{/if}
					{/each}
				{/if}
			{/if}
		</div>

		<!-- Auto-shutdown policy -->
		<div class="card">
			<h2>Auto-Shutdown Policy</h2>
			{#if appState}
				<div class="toggle">
					<input
						type="checkbox"
						id="auto"
						checked={appState.settings.autoShutdownEnabled}
						onchange={(e) =>
							patchSettings({ autoShutdownEnabled: (e.target as HTMLInputElement).checked })}
					/>
					<label for="auto">Automatically shut down clients on battery</label>
				</div>
				<label class="field">
					<span>Grace period on battery (seconds)</span>
					<input
						type="number"
						min="0"
						value={appState.settings.onBatteryGraceSec}
						onchange={(e) =>
							patchSettings({ onBatteryGraceSec: +(e.target as HTMLInputElement).value })}
					/>
				</label>
				<div class="toggle">
					<input
						type="checkbox"
						id="lb"
						checked={appState.settings.triggerOnLowBattery}
						onchange={(e) =>
							patchSettings({ triggerOnLowBattery: (e.target as HTMLInputElement).checked })}
					/>
					<label for="lb">Trigger immediately on LOW BATTERY</label>
				</div>
				<label class="field">
					<span>Charge threshold % (0 = off)</span>
					<input
						type="number"
						min="0"
						max="100"
						value={appState.settings.chargeThresholdPct}
						onchange={(e) =>
							patchSettings({ chargeThresholdPct: +(e.target as HTMLInputElement).value })}
					/>
				</label>
				<label class="field">
					<span>Runtime threshold seconds (0 = off)</span>
					<input
						type="number"
						min="0"
						value={appState.settings.runtimeThresholdSec}
						onchange={(e) =>
							patchSettings({ runtimeThresholdSec: +(e.target as HTMLInputElement).value })}
					/>
				</label>
				<div class="toggle">
					<input
						type="checkbox"
						id="self"
						checked={appState.settings.shutdownSelf}
						onchange={(e) =>
							patchSettings({ shutdownSelf: (e.target as HTMLInputElement).checked })}
					/>
					<label for="self">Also shut down this host (needs SELF_SHUTDOWN_CMD)</label>
				</div>
				<p class="hint">{appState.policy.message}</p>
			{/if}
		</div>
	</div>

	<!-- Clients -->
	<div class="section-title">
		<h2>Client Machines</h2>
		<button class="primary sm" onclick={newClient}>+ Add machine</button>
	</div>
	<div class="card" style="padding:0.25rem 0.5rem">
		<table>
			<thead>
				<tr>
					<th>Name</th><th>Status</th><th>IP / MAC</th><th>Order</th><th>Last seen</th><th></th>
				</tr>
			</thead>
			<tbody>
				{#each appState?.clients ?? [] as c (c.id)}
					<tr>
						<td>
							<strong>{c.name}</strong>
							{#if !c.enabled}<span class="badge muted sm">excluded</span>{/if}
							{#if c.notes}<div class="muted" style="font-size:0.78rem">{c.notes}</div>{/if}
						</td>
						<td>
							<span class="badge {clientBadge(c.status.health)}">
								<span class="dot"></span>{c.status.health}
							</span>
							{#if pingMsg[c.id]}
								<div class="ping-result {pingMsg[c.id].ok ? 'ok' : 'bad'}">
									{pingMsg[c.id].ok ? '✓' : '✕'}
									{pingMsg[c.id].text}
								</div>
							{/if}
						</td>
						<td class="muted" style="font-size:0.82rem">{c.ip || '—'}<br />{c.mac || '—'}</td>
						<td>{c.shutdownOrder} <span class="muted">/{c.shutdownDelaySec}s</span></td>
						<td class="muted" style="font-size:0.82rem">
							{fmtTime(c.status.lastHeartbeat)}{#if c.status.agentVersion}<br />agent {c.status
									.agentVersion}{/if}
						</td>
						<td>
							<div class="btn-group">
								<button class="sm" disabled={busy['ping:' + c.id]} onclick={() => pingClient(c)}>
									{busy['ping:' + c.id] ? 'Pinging…' : 'Ping'}
								</button>
								<button class="sm" disabled={busy['wake:' + c.id]} onclick={() => wake(c)}>
									Wake
								</button>
								<button
									class="sm danger"
									disabled={busy['off:' + c.id]}
									onclick={() => shutdownClient(c)}
								>
									Shutdown
								</button>
								<button class="sm" onclick={() => editClient(c)}>Edit</button>
								<button class="sm" onclick={() => removeClient(c)}>✕</button>
							</div>
						</td>
					</tr>
				{:else}
					<tr>
						<td colspan="6" class="muted" style="padding:1rem">
							No machines yet. Add one to manage its power.
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>

	<!-- Log -->
	<div class="section-title"><h2>Activity Log</h2></div>
	<div class="card">
		<div class="log">
			{#each (appState?.log ?? []).slice().reverse() as l, i (`${l.ts}-${i}`)}
				<div class="line {l.level}">{new Date(l.ts).toLocaleTimeString()} · {l.msg}</div>
			{:else}
				<div class="muted">No activity yet.</div>
			{/each}
		</div>
	</div>
</div>

<!-- Add/Edit client dialog -->
<dialog bind:this={dialog} onclose={() => (editing = null)}>
	{#if editing}
		<h2 style="margin-top:0">{editing.id ? 'Edit' : 'Add'} machine</h2>
		{#if editing.id}
			<label class="field">
				<span>
					Agent ID <span class="hint">— set this as <code>AGENT_ID</code> on the host</span>
				</span>
				<div class="agent-id">
					<input
						class="id-input"
						readonly
						type={showAgentId ? 'text' : 'password'}
						value={editing.id}
						aria-label="Agent ID"
					/>
					<button type="button" class="sm" onclick={() => (showAgentId = !showAgentId)}>
						{showAgentId ? 'Hide' : 'Show'}
					</button>
					<button type="button" class="sm" onclick={copyAgentId}>
						{copiedId ? 'Copied ✓' : 'Copy'}
					</button>
				</div>
			</label>
		{/if}
		<label class="field">
			<span>Name</span><input bind:value={editing.name} placeholder="workstation-1" />
		</label>
		<div class="row">
			<label class="field" style="flex:1">
				<span>MAC address (for Wake-on-LAN)</span><input
					bind:value={editing.mac}
					placeholder="aa:bb:cc:dd:ee:ff"
				/>
			</label>
			<label class="field" style="flex:1">
				<span>IP address</span><input bind:value={editing.ip} placeholder="192.168.1.50" />
			</label>
		</div>
		<div class="row">
			<label class="field" style="flex:1">
				<span>Agent port</span><input type="number" bind:value={editing.agentPort} />
			</label>
			<label class="field" style="flex:2">
				<span>Agent token</span><input
					type="password"
					bind:value={editing.agentToken}
					placeholder={editing.id && editing.hasAgentToken
						? 'Leave blank to keep existing token'
						: 'shared secret with the agent'}
				/>
			</label>
		</div>
		<div class="row">
			<label class="field" style="flex:1">
				<span>Shutdown order</span><input type="number" bind:value={editing.shutdownOrder} />
			</label>
			<label class="field" style="flex:1">
				<span>Delay after (s)</span><input type="number" bind:value={editing.shutdownDelaySec} />
			</label>
			<label class="field" style="flex:1"><span>OS</span><input bind:value={editing.os} /></label>
		</div>
		<div class="row">
			<label class="field" style="flex:1">
				<span>WoL broadcast</span><input bind:value={editing.broadcastAddr} />
			</label>
			<label class="field" style="flex:1">
				<span>WoL port</span><input type="number" bind:value={editing.wolPort} />
			</label>
		</div>
		<label class="field"><span>Notes</span><input bind:value={editing.notes} /></label>
		<div class="toggle">
			<input type="checkbox" id="enabled" bind:checked={editing.enabled} />
			<label for="enabled">Include in automatic on-battery shutdown</label>
		</div>
		<div class="row" style="margin-top:0.5rem">
			<button
				onclick={() => {
					dialog?.close();
					editing = null;
				}}
			>
				Cancel
			</button>
			<button class="primary right" disabled={busy['saveClient']} onclick={saveClient}>Save</button>
		</div>
	{/if}
</dialog>
