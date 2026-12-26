<script lang="ts">
	import { onMount } from 'svelte';
	import type { SentinelState } from '$lib/types';
	import {
		deriveUpsStatus,
		formatCountdown,
		formatRuntime,
		formatVoltage,
		formatWatts
	} from '$lib/ui/format';
	import Icon from './Icon.svelte';

	let {
		appState,
		connected,
		muteBusy,
		onMute
	}: {
		appState: SentinelState | null;
		connected: boolean;
		muteBusy: boolean;
		onMute: () => void;
	} = $props();

	const NBSP = '\u00a0';
	const RADIUS = 72;
	const CIRC = 2 * Math.PI * RADIUS;

	const ups = $derived(appState?.ups ?? null);
	const caps = $derived(appState?.capabilities ?? null);
	const policy = $derived(appState?.policy ?? null);
	const status = $derived(deriveUpsStatus(ups));

	// Sync page ambient tint with UPS state
	$effect(() => {
		if (typeof document !== 'undefined') {
			document.body.dataset.state = status.key === 'unknown' ? 'ol' : status.key;
		}
	});

	// Charge-up & smooth spring transition state (starts at 0 on mount so gauge animates up!)
	let mounted = $state(false);
	let displayCharge = $state(0);
	let displayWatts = $state(0);
	let lastChargeTarget = 0;
	let lastWattsTarget = 0;

	onMount(() => {
		const id = requestAnimationFrame(() => {
			mounted = true;
		});
		return () => cancelAnimationFrame(id);
	});

	const chargeTarget = $derived(ups?.charge ?? 0);
	const loadPct = $derived(ups?.load ?? 0);
	const wattsNumeric = $derived(
		ups?.load !== null &&
			ups?.load !== undefined &&
			ups?.realpowerNominal &&
			ups.realpowerNominal > 0
			? Math.round((ups.load / 100) * ups.realpowerNominal)
			: null
	);
	const wattsLabel = $derived(formatWatts(ups?.load ?? null, ups?.realpowerNominal ?? null));

	function animateInt(
		from: number,
		to: number,
		duration: number,
		onStep: (v: number) => void
	): () => void {
		if (typeof window === 'undefined') {
			onStep(to);
			return () => {};
		}
		const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		if (reduced || from === to) {
			onStep(to);
			return () => {};
		}
		let raf = 0;
		const start = performance.now();
		const tick = (nowTs: number) => {
			const t = Math.min(1, (nowTs - start) / duration);
			const eased = 1 - Math.pow(1 - t, 3.4);
			onStep(Math.round(from + (to - from) * eased));
			if (t < 1) raf = requestAnimationFrame(tick);
		};
		raf = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(raf);
	}

	$effect(() => {
		if (!mounted || ups?.charge === null || ups?.charge === undefined) return;
		const from = lastChargeTarget;
		const to = chargeTarget;
		lastChargeTarget = to;
		return animateInt(from, to, 880, (v) => {
			displayCharge = v;
		});
	});

	$effect(() => {
		if (!mounted || wattsNumeric === null) return;
		const from = lastWattsTarget;
		const to = wattsNumeric;
		lastWattsTarget = to;
		return animateInt(from, to, 760, (v) => {
			displayWatts = v;
		});
	});

	// Live 1s countdown ticker ONLY while on battery with an active nextActionAt
	let nowMs = $state(Date.now());
	$effect(() => {
		if (!ups?.onBattery || !policy?.nextActionAt || policy.triggered) return;
		nowMs = Date.now();
		const timer = setInterval(() => {
			nowMs = Date.now();
		}, 1000);
		return () => clearInterval(timer);
	});

	const countdownText = $derived(
		ups?.onBattery && policy?.nextActionAt && !policy.triggered
			? formatCountdown(policy.nextActionAt, nowMs)
			: null
	);

	// Live 60fps pure-sine oscilloscope canvas
	let scopeCanvas: HTMLCanvasElement | undefined = $state();
	$effect(() => {
		const canvas = scopeCanvas;
		if (!canvas) return;
		const ctx = canvas.getContext('2d');
		if (!ctx) return;

		const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		let phase = 0;
		let raf = 0;

		const draw = () => {
			const dpr = Math.min(window.devicePixelRatio || 1, 2);
			const w = canvas.clientWidth || 460;
			const h = canvas.clientHeight || 112;
			if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
				canvas.width = Math.round(w * dpr);
				canvas.height = Math.round(h * dpr);
			}
			ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
			ctx.clearRect(0, 0, w, h);

			const mode = status.key;
			const color =
				mode === 'ob' ? '#f5a524' : mode === 'lb' || mode === 'fault' ? '#f43f5e' : '#10e89b';
			const amp = mode === 'fault' ? 2 : h * 0.25;
			const mid = h * 0.56;

			ctx.strokeStyle = 'rgba(255,255,255,0.06)';
			ctx.lineWidth = 1;
			ctx.beginPath();
			ctx.moveTo(0, mid);
			ctx.lineTo(w, mid);
			ctx.stroke();

			const isGlitchBurst = mode === 'fault' && phase % 3.2 > 2.65;
			const pts: Array<[number, number]> = [];
			for (let x = 0; x <= w; x += 2) {
				const t = (x / w) * Math.PI * 5;
				let y: number;
				if (mode === 'fault') {
					const spike =
						isGlitchBurst && (Math.floor(x / 6) + Math.floor(phase * 18)) % 9 === 0
							? Math.sin(x * 1.7 + phase * 31) * (h * 0.28)
							: 0;
					y = mid + Math.sin(x * 0.35 + phase * 3) * 1.2 + spike;
				} else {
					y = mid + Math.sin(t - phase) * amp;
				}
				pts.push([x, y]);
			}

			const grad = ctx.createLinearGradient(0, mid - amp, 0, h);
			grad.addColorStop(0, color + '24');
			grad.addColorStop(1, color + '00');
			ctx.fillStyle = grad;
			ctx.beginPath();
			ctx.moveTo(0, h);
			for (const [x, y] of pts) ctx.lineTo(x, y);
			ctx.lineTo(w, h);
			ctx.closePath();
			ctx.fill();

			if (isGlitchBurst) {
				ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
				ctx.lineWidth = 1.6;
				ctx.beginPath();
				pts.forEach(([x, y], idx) =>
					idx === 0 ? ctx.moveTo(x + 4, y - 2) : ctx.lineTo(x + 4, y - 2)
				);
				ctx.stroke();
			}

			ctx.strokeStyle = color;
			ctx.lineWidth = 2;
			ctx.beginPath();
			pts.forEach(([x, y], idx) => {
				const dropout = isGlitchBurst && (Math.floor(x / 18) + Math.floor(phase * 12)) % 7 === 0;
				if (idx === 0 || dropout) ctx.moveTo(x, y);
				else ctx.lineTo(x, y);
			});
			ctx.stroke();

			if (!reduced) {
				phase += mode === 'lb' ? 0.075 : mode === 'ob' ? 0.058 : mode === 'fault' ? 0.048 : 0.044;
				raf = requestAnimationFrame(draw);
			}
		};

		draw();
		return () => cancelAnimationFrame(raf);
	});

	const dashOffset = $derived(
		mounted ? CIRC * (1 - Math.max(0, Math.min(100, chargeTarget)) / 100) : CIRC
	);
	const loadBarWidth = $derived(mounted ? Math.min(100, Math.max(0, loadPct)) : 0);
	const loadBarCls = $derived(loadPct >= 80 ? 'high' : loadPct >= 60 ? 'warn' : '');

	const onMains = $derived(!!ups?.reachable && !!ups.online && !ups.onBattery);
	const onBatt = $derived(!!ups?.reachable && !!ups.onBattery);
	// Exact pivoting relay geometry: hinge (206, 41), left length 44.7214
	// +26.565deg -> top contact (166, 21) [GRID], -26.565deg -> bottom contact (166, 61) [BATTERY]
	const bladeAngle = $derived(!ups?.reachable ? 0 : onBatt ? -26.565 : 26.565);
	const bladeColor = $derived(
		!ups?.reachable ? '#f43f5e' : onBatt ? (ups.lowBattery ? '#f43f5e' : '#f5a524') : '#10e89b'
	);
	const mainsBeam = $derived(onMains ? 'mains' : 'idle');
	const battBeam = $derived(onBatt ? (ups?.lowBattery ? 'fault' : 'battery') : 'idle');
	const outBeam = $derived(
		!ups?.reachable ? 'idle' : onBatt ? (ups?.lowBattery ? 'fault' : 'battery') : 'mains'
	);
	const scopeMode = $derived(!ups?.reachable ? 'Offline' : onBatt ? 'Inverter' : 'Mains');

	const canMute = $derived(
		!!caps?.commands.includes('beeper.mute') &&
			ups?.beeper !== 'muted' &&
			ups?.beeper !== 'disabled'
	);

	const heroCls = $derived.by(() => {
		if (status.key === 'fault') return 'state-fault stale';
		if (status.key === 'lb') return 'state-lb';
		if (status.key === 'ob') return 'state-ob';
		return 'state-ol';
	});

	function fmtUpdated(ts: number | null | undefined): string {
		if (!ts) return '—';
		return new Date(ts).toLocaleTimeString([], { hour12: false });
	}
</script>

<section
	class="instrument-hero spring-in {heroCls}"
	style="--stagger: 1"
	aria-label="UPS telemetry"
>
	{#if !appState || !ups}
		<div class="instrument-bar">
			<div class="instrument-bar-left">
				<span class="badge cyan"><span class="beacon"></span>Connecting…</span>
			</div>
			<span class="updated-chip">Syncing telemetry…</span>
		</div>
		<div class="instrument-grid">
			<div class="dial-zone">
				<div class="skeleton" style="width: 154px; height: 154px; border-radius: 50%"></div>
			</div>
			<div class="scope-zone">
				<div class="skeleton" style="height: 112px"></div>
				<div class="skeleton" style="height: 82px"></div>
			</div>
			<div class="readout-zone">
				<div class="skeleton" style="height: 46px"></div>
				<div class="skeleton" style="height: 46px"></div>
				<div class="skeleton" style="height: 36px"></div>
			</div>
		</div>
	{:else}
		<div class="instrument-bar">
			<div class="instrument-bar-left">
				<span class="badge {status.tone}"><span class="beacon"></span>{status.label}</span>
				<span class="model-chip">
					<bdi>{[ups.mfr, ups.model].filter(Boolean).join(' ') || 'UPS'}</bdi>
				</span>
			</div>
			<span class="updated-chip">Updated {fmtUpdated(ups.updatedAt)}</span>
		</div>

		<div class="instrument-grid">
			<!-- Zone 1: Circular Charge Gauge -->
			<div class="dial-zone">
				<div
					class="dial-wrap"
					role="meter"
					aria-label="Battery charge"
					aria-valuemin="0"
					aria-valuemax="100"
					aria-valuenow={ups.charge ?? 0}
				>
					<svg class="dial-svg" viewBox="0 0 170 170">
						<circle class="dial-bezel" cx="85" cy="85" r="82"></circle>
						<circle class="dial-track" cx="85" cy="85" r={RADIUS}></circle>
						<circle class="dial-ticks" cx="85" cy="85" r="59"></circle>
						<circle
							class="dial-arc"
							cx="85"
							cy="85"
							r={RADIUS}
							stroke-dasharray={CIRC.toFixed(2)}
							stroke-dashoffset={dashOffset.toFixed(2)}
						></circle>
					</svg>
					<div class="dial-center">
						<div class="dial-pct">
							<span>{ups.charge === null ? '—' : displayCharge}</span><span class="unit">%</span>
						</div>
						<div class="dial-sub">{status.sub}</div>
					</div>
				</div>
				<span class="overline">Battery charge</span>
			</div>

			<!-- Zone 2: Minimal Sine Oscilloscope + Power-Flow Circuit -->
			<div class="scope-zone">
				<div class="scope-window" aria-label="AC output waveform">
					<div class="scope-grid-bg"></div>
					<div class="scope-hud">
						<span class="scope-hud-mode">{scopeMode}</span>
						<span class="scope-hud-volt">{formatVoltage(ups.outputVoltage)}</span>
					</div>
					<canvas class="scope-canvas" bind:this={scopeCanvas}></canvas>
				</div>

				<div class="power-flow-box" aria-label="Power transfer path">
					<svg class="power-flow-svg" viewBox="0 0 520 82" preserveAspectRatio="xMidYMid meet">
						<path class="flow-track" d="M 124 21 H 166" />
						<path class="flow-track" d="M 124 61 H 166" />
						<path class="flow-track" d="M 322 41 H 396" />

						<path class="flow-beam {mainsBeam}" d="M 124 21 H 166 L 206 41" />
						<path class="flow-beam {battBeam}" d="M 124 61 H 166 L 206 41" />
						<path class="flow-beam {outBeam}" d="M 322 41 H 396" />

						<circle cx="166" cy="21" r="3.2" fill={onMains ? '#10e89b' : '#253244'} />
						<circle
							cx="166"
							cy="61"
							r="3.2"
							fill={onBatt ? (ups.lowBattery ? '#f43f5e' : '#f5a524') : '#253244'}
						/>

						<line
							class="relay-blade"
							x1="161.28"
							y1="41"
							x2="206"
							y2="41"
							stroke={bladeColor}
							stroke-width="2.8"
							stroke-linecap="round"
							style:transform={`rotate(${bladeAngle}deg)`}
						/>
						<circle cx="206" cy="41" r="3.6" fill={bladeColor} />

						<rect
							class="flow-node {onMains ? 'active-mains' : ''}"
							x="1"
							y="5"
							width="123"
							height="32"
							rx="8"
						/>
						<text class="flow-label" x="13" y="17">GRID</text>
						<text class="flow-val" x="13" y="31">{formatVoltage(ups.inputVoltage)}</text>

						<rect
							class="flow-node {onBatt ? (ups.lowBattery ? 'active-fault' : 'active-battery') : ''}"
							x="1"
							y="45"
							width="123"
							height="32"
							rx="8"
						/>
						<text class="flow-label" x="13" y="57">BATTERY</text>
						<text class="flow-val" x="13" y="71">{formatVoltage(ups.batteryVoltage)}</text>

						<rect
							class="flow-node {!ups.reachable
								? 'active-fault'
								: onBatt
									? 'active-battery'
									: 'active-mains'}"
							x="206"
							y="19"
							width="116"
							height="44"
							rx="9"
						/>
						<text class="flow-label" x="264" y="36" text-anchor="middle">UPS CORE</text>
						<text class="flow-val" x="264" y="52" text-anchor="middle">
							{!ups.reachable ? 'OFFLINE' : onBatt ? 'INVERTER' : 'BYPASS'}
						</text>

						<rect
							class="flow-node {outBeam === 'mains'
								? 'active-mains'
								: outBeam === 'battery'
									? 'active-battery'
									: outBeam === 'fault'
										? 'active-fault'
										: ''}"
							x="396"
							y="19"
							width="123"
							height="44"
							rx="9"
						/>
						<text class="flow-label" x="410" y="36">LOAD</text>
						<text class="flow-val" x="410" y="52">
							{wattsLabel ?? (ups.load !== null ? `${ups.load}%` : '—')}
						</text>
					</svg>
				</div>
			</div>

			<!-- Zone 3: Runtime, Load & Quick Mute -->
			<div class="readout-zone">
				<div class="readout-pair">
					<div class="readout-item">
						<span class="overline">Runtime left</span>
						<div class="readout-big">{formatRuntime(ups.runtime)}</div>
						<span class="readout-sub">
							Shutdown floor: {formatRuntime(appState.settings.runtimeThresholdSec || null)}
						</span>
					</div>

					<div class="readout-item">
						<span class="overline">Real power load</span>
						<div class="readout-big">
							{#if wattsNumeric !== null}
								<span>{displayWatts}{NBSP}W</span>
								<span class="readout-sub">
									{ups.load}% of {ups.realpowerNominal}{NBSP}W
								</span>
							{:else}
								<span>{ups.load !== null ? `${ups.load}%` : '—'}</span>
							{/if}
						</div>
						<div class="load-bar" aria-hidden="true">
							<div class="load-bar-fill {loadBarCls}" style:width={`${loadBarWidth}%`}></div>
						</div>
					</div>
				</div>

				<div class="rail-meta-rows">
					<div class="rail-meta-row">
						<span class="k">Self-test</span>
						<span class="v"><bdi>{ups.testResult || '—'}</bdi></span>
					</div>
					<div class="rail-meta-row">
						<span class="k">Beeper</span>
						<span class="v">
							<span>
								{ups.beeper ? ups.beeper[0].toUpperCase() + ups.beeper.slice(1) : '—'}
							</span>
							{#if caps?.commands.includes('beeper.mute')}
								<button
									type="button"
									class="sm {onBatt && canMute ? 'amber' : 'ghost'}"
									disabled={!canMute || muteBusy}
									onclick={onMute}
								>
									<Icon name="beeper-mute" />
									{muteBusy ? 'Muting…' : 'Mute'}
								</button>
							{/if}
						</span>
					</div>
				</div>
			</div>
		</div>

		<!-- Contextual Outage / Fault / SSE Strip -->
		{#if !ups.reachable}
			<div class="alert-strip fault" role="alert">
				<div class="strip-left">
					<span class="strip-icon"><Icon name="warning-fault" /></span>
					<div>
						<div class="strip-title">UPS telemetry unreachable — displaying last known values</div>
						<div class="strip-sub"><bdi>{ups.error || 'No response from NUT upsd'}</bdi></div>
					</div>
				</div>
			</div>
		{:else if ups.lowBattery || policy?.triggered}
			<div class="alert-strip fault" role="alert">
				<div class="strip-left">
					<span class="strip-icon"><Icon name="warning-fault" /></span>
					<div>
						<div class="strip-title">Shutdown sequence triggered</div>
						<div class="strip-sub">{policy?.message}</div>
					</div>
				</div>
				{#if caps?.commands.includes('beeper.mute')}
					<div class="strip-right">
						<button
							type="button"
							class="sm danger"
							disabled={!canMute || muteBusy}
							onclick={onMute}
						>
							<Icon name="beeper-mute" />
							{ups.beeper === 'muted' ? 'Muted' : 'Mute beeper'}
						</button>
					</div>
				{/if}
			</div>
		{:else if ups.onBattery}
			<div class="alert-strip battery" role="status">
				<div class="strip-left">
					<span class="strip-icon"><Icon name="warning-fault" /></span>
					<div>
						<div class="strip-title">Running on battery inverter</div>
						<div class="strip-sub">{policy?.message}</div>
					</div>
				</div>
				<div class="strip-right">
					{#if countdownText}
						<span class="countdown-chip">Shutdown in {countdownText}</span>
					{/if}
					{#if caps?.commands.includes('beeper.mute')}
						<button type="button" class="sm amber" disabled={!canMute || muteBusy} onclick={onMute}>
							<Icon name="beeper-mute" />
							{ups.beeper === 'muted' ? 'Muted' : 'Mute beeper'}
						</button>
					{/if}
				</div>
			</div>
		{:else if !connected}
			<div class="alert-strip battery" role="status">
				<div class="strip-left">
					<span class="strip-icon"><Icon name="warning-fault" /></span>
					<div>
						<div class="strip-title">Event stream disconnected</div>
						<div class="strip-sub">Reconnecting to live telemetry feed…</div>
					</div>
				</div>
			</div>
		{/if}
	{/if}
</section>
