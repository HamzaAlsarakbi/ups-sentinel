<script lang="ts">
	import { onMount } from 'svelte';
	import { getDemoEngine, type DemoScenario } from '$lib/demo/engine';

	const SCENARIOS: Array<{
		id: DemoScenario;
		label: string;
		tone: 'mains' | 'battery' | 'fault';
		dot: 'mains' | 'battery' | 'fault' | 'offline';
	}> = [
		{ id: 'online', label: 'Line Power', tone: 'mains', dot: 'mains' },
		{ id: 'on_battery', label: 'Power Outage', tone: 'battery', dot: 'battery' },
		{ id: 'low_battery', label: 'Low Battery', tone: 'fault', dot: 'fault' },
		{ id: 'unreachable', label: 'NUT Unreachable', tone: 'fault', dot: 'offline' }
	];

	let active = $state<DemoScenario>('online');

	onMount(() => {
		const engine = getDemoEngine();
		engine.start();
		active = engine.getScenario();
		return engine.subscribe(() => {
			active = engine.getScenario();
		});
	});

	function selectScenario(next: DemoScenario) {
		const engine = getDemoEngine();
		engine.start();
		engine.setScenario(next);
		active = engine.getScenario();
	}

	function resetDemo() {
		const engine = getDemoEngine();
		engine.reset();
		active = engine.getScenario();
	}
</script>

<aside
	class="demo-bar spring-in"
	style="--stagger: 0"
	data-scenario={active}
	aria-label="Interactive demo controls"
>
	<div class="demo-bar-meta">
		<span class="demo-pill">
			<span class="demo-pill-dot" aria-hidden="true"></span>
			Interactive demo
		</span>
		<p class="demo-note">
			Simulated <span class="demo-model">CP1500PFCLCDa</span><span class="demo-note-sep">
				·
			</span>Changes stay in your browser
		</p>
		<a
			class="demo-gh-link"
			href="https://github.com/HamzaAlsarakbi/ups-sentinel"
			target="_blank"
			rel="noopener noreferrer"
		>
			<svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
				<path
					fill-rule="evenodd"
					clip-rule="evenodd"
					d="M10 2a8 8 0 0 0-2.53 15.59c.4.07.55-.17.55-.38v-1.49c-2.23.48-2.7-.95-2.7-.95-.36-.92-.89-1.17-.89-1.17-.73-.5.06-.49.06-.49.8.06 1.23.82 1.23.82.72 1.22 1.88.87 2.34.67.07-.52.28-.87.51-1.07-1.78-.2-3.65-.89-3.65-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.65 7.65 0 0 1 4 0c1.53-1.03 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.28.82 2.15 0 3.07-1.87 3.75-3.66 3.95.29.25.54.73.54 1.48v2.2c0 .21.15.46.55.38A8 8 0 0 0 10 2Z"
				/>
			</svg>
			<span>GitHub</span>
		</a>
	</div>

	<div class="demo-bar-controls">
		<div class="demo-scenarios" role="group" aria-label="Simulate UPS scenario">
			{#each SCENARIOS as sc (sc.id)}
				<button
					type="button"
					class="scenario-btn tone-{sc.tone}"
					aria-pressed={active === sc.id}
					onclick={() => selectScenario(sc.id)}
				>
					<span class="scenario-dot {sc.dot}" aria-hidden="true"></span>
					{sc.label}
				</button>
			{/each}
		</div>

		<button type="button" class="sm ghost demo-reset-btn" onclick={resetDemo}>
			<svg
				viewBox="0 0 20 20"
				fill="none"
				stroke="currentColor"
				stroke-width="1.6"
				stroke-linecap="round"
				stroke-linejoin="round"
				aria-hidden="true"
			>
				<path d="M3.5 10a6.5 6.5 0 1 0 1.9-4.6L3.5 7.3" />
				<path d="M3.5 3.5v3.8h3.8" />
			</svg>
			Reset demo
		</button>
	</div>
</aside>

<style>
	.demo-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		flex-wrap: wrap;
		padding: 8px 12px;
		margin-bottom: var(--space-4);
		background: var(--surface-card);
		border: 1px solid var(--hairline-default);
		border-radius: 14px;
		box-shadow:
			var(--specular-top),
			0 10px 28px rgba(0, 0, 0, 0.28);
		transition: border-color var(--dur-base) var(--ease-out);
	}

	.demo-bar[data-scenario='on_battery'] {
		border-color: var(--sig-battery-border);
	}

	.demo-bar[data-scenario='low_battery'],
	.demo-bar[data-scenario='unreachable'] {
		border-color: var(--sig-fault-border);
	}

	.demo-bar-meta {
		display: flex;
		align-items: center;
		gap: 10px;
		flex-wrap: wrap;
		min-width: 0;
	}

	.demo-pill {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 4px 9px;
		border-radius: 999px;
		background: var(--sig-cyan-dim);
		border: 1px solid var(--sig-cyan-border);
		color: var(--sig-cyan);
		font-size: 0.7rem;
		line-height: 1.2;
		font-weight: 600;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		white-space: nowrap;
		text-box: trim-both cap alphabetic;
	}

	.demo-pill-dot {
		width: 5px;
		height: 5px;
		border-radius: 50%;
		background: currentColor;
		flex: 0 0 auto;
	}

	.demo-note {
		font-size: var(--text-overline);
		line-height: 1.4;
		color: var(--ink-secondary);
		text-wrap: pretty;
	}

	.demo-note .demo-model {
		font-family: var(--font-mono);
		color: var(--ink-primary);
	}

	.demo-note-sep {
		color: var(--ink-muted);
		margin: 0 5px;
	}

	.demo-gh-link {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		font-size: var(--text-overline);
		font-weight: 500;
		color: var(--ink-secondary);
		text-decoration: none;
		padding: 4px 7px;
		border-radius: 6px;
		white-space: nowrap;
		transition:
			color var(--dur-fast) var(--ease-out),
			background-color var(--dur-fast) var(--ease-out);
	}

	.demo-gh-link:hover {
		color: var(--ink-primary);
		background: rgba(255, 255, 255, 0.05);
	}

	.demo-gh-link svg {
		width: 13px;
		height: 13px;
		flex: 0 0 auto;
	}

	.demo-bar-controls {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		flex-wrap: wrap;
	}

	.demo-scenarios {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		padding: 3px;
		background: var(--well-deep);
		border: 1px solid var(--hairline-subtle);
		border-radius: 10px;
	}

	.scenario-btn {
		min-height: 28px;
		padding: 0 9px;
		border-radius: 7px;
		border: 1px solid transparent;
		background: transparent;
		color: var(--ink-tertiary);
		font-size: var(--text-overline);
		font-weight: 500;
		box-shadow: none;
		gap: 6px;
		transition:
			background-color var(--dur-fast) var(--ease-out),
			border-color var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out),
			transform var(--dur-fast) var(--ease-pop);
	}

	.scenario-btn:hover:not(:disabled) {
		background: rgba(255, 255, 255, 0.045);
		border-color: transparent;
		color: var(--ink-primary);
		transform: none;
	}

	.scenario-btn:active:not(:disabled) {
		transform: scale(0.97);
	}

	.scenario-dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		flex: 0 0 auto;
		opacity: 0.65;
		transition: opacity var(--dur-fast) var(--ease-out);
	}

	.scenario-dot.mains {
		background: var(--sig-mains);
	}

	.scenario-dot.battery {
		background: var(--sig-battery);
	}

	.scenario-dot.fault {
		background: var(--sig-fault);
	}

	.scenario-dot.offline {
		background: transparent;
		border: 1.5px solid var(--sig-fault);
	}

	.scenario-btn[aria-pressed='true'] {
		font-weight: 600;
		box-shadow: var(--specular-top);
	}

	.scenario-btn[aria-pressed='true'] .scenario-dot {
		opacity: 1;
	}

	.scenario-btn.tone-mains[aria-pressed='true'] {
		background: var(--sig-mains-dim);
		border-color: var(--sig-mains-border);
		color: var(--sig-mains);
	}

	.scenario-btn.tone-battery[aria-pressed='true'] {
		background: var(--sig-battery-dim);
		border-color: var(--sig-battery-border);
		color: var(--sig-battery);
	}

	.scenario-btn.tone-fault[aria-pressed='true'] {
		background: var(--sig-fault-dim);
		border-color: var(--sig-fault-border);
		color: #fda4af;
	}

	.demo-reset-btn {
		min-height: 34px;
		padding: 0 10px;
		font-size: var(--text-overline);
	}

	@media (max-width: 1024px) {
		.demo-bar {
			align-items: stretch;
		}
		.demo-bar-controls {
			width: 100%;
			justify-content: space-between;
		}
	}

	@media (max-width: 768px) {
		.demo-bar {
			padding: var(--space-3);
			gap: var(--space-3);
		}

		.demo-bar-meta {
			width: 100%;
			justify-content: space-between;
			gap: var(--space-2);
		}

		.demo-note {
			order: 3;
			width: 100%;
			color: var(--ink-tertiary);
		}

		.demo-bar-controls {
			flex-direction: column;
			align-items: stretch;
			gap: var(--space-2);
		}

		.demo-scenarios {
			display: grid;
			grid-template-columns: repeat(2, minmax(0, 1fr));
			width: 100%;
			gap: 4px;
			padding: 4px;
		}

		.scenario-btn {
			min-height: 40px;
			justify-content: flex-start;
			padding: 0 12px;
		}

		.demo-reset-btn {
			width: 100%;
			min-height: 40px;
		}
	}
</style>
