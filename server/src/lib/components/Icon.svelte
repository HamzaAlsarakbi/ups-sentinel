<script lang="ts">
	let { name }: { name: string } = $props();
</script>

{#if name === 'grid-mains'}
	<svg
		viewBox="0 0 20 20"
		fill="none"
		stroke="currentColor"
		stroke-width="1.6"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<path d="M7 2.5v4M13 2.5v4M5 6.5h10v3a5 5 0 0 1-10 0v-3Z" />
		<path d="M10 14.5v3" />
	</svg>
{:else if name === 'sine-wave'}
	<svg
		viewBox="0 0 20 20"
		fill="none"
		stroke="currentColor"
		stroke-width="1.7"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<path d="M2 10c1.8 0 2.5-5.5 4.2-5.5S8.6 15.5 10.4 15.5s2.5-11 4.2-11S16.5 10 18 10" />
	</svg>
{:else if name === 'battery-charge'}
	<svg
		viewBox="0 0 20 20"
		fill="none"
		stroke="currentColor"
		stroke-width="1.6"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<rect x="2.5" y="5.5" width="13.5" height="9" rx="2" />
		<path d="M17.5 8.5v3" />
		<path
			class="bolt-part"
			d="M9.8 7.5L7.6 10.2h2.2l-.7 2.3 2.3-2.7H9.2l.6-2.3Z"
			fill="currentColor"
			stroke="none"
		/>
	</svg>
{:else if name === 'battery-drain'}
	<svg
		viewBox="0 0 20 20"
		fill="none"
		stroke="currentColor"
		stroke-width="1.6"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<rect x="2.5" y="5.5" width="13.5" height="9" rx="2" />
		<path d="M17.5 8.5v3" />
		<rect x="4.8" y="7.8" width="2.5" height="4.4" rx="0.6" fill="currentColor" stroke="none" />
		<rect
			class="drain-cell"
			x="8.3"
			y="7.8"
			width="2.5"
			height="4.4"
			rx="0.6"
			fill="currentColor"
			stroke="none"
		/>
	</svg>
{:else if name === 'voltage-bus'}
	<svg
		viewBox="0 0 20 20"
		fill="none"
		stroke="currentColor"
		stroke-width="1.6"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<path d="M11 2.2L4.8 11h5l-1 6.8L15.2 9h-5l.8-6.8Z" />
	</svg>
{:else if name === 'load-gauge'}
	<svg
		viewBox="0 0 20 20"
		fill="none"
		stroke="currentColor"
		stroke-width="1.6"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<path d="M3.5 14.5a7.5 7.5 0 1 1 13 0" />
		<path class="needle" d="M10 12.5l3.5-4" />
		<circle cx="10" cy="12.5" r="1.4" fill="currentColor" stroke="none" />
	</svg>
{:else if name === 'runtime-clock'}
	<svg
		viewBox="0 0 20 20"
		fill="none"
		stroke="currentColor"
		stroke-width="1.6"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<circle cx="10" cy="10.5" r="7" />
		<path d="M8 2h4" />
		<path class="clock-hand" d="M10 10.5V6.5M10 10.5l2.8 1.6" />
	</svg>
{:else if name === 'breaker-off'}
	<svg
		viewBox="0 0 20 20"
		fill="none"
		stroke="currentColor"
		stroke-width="1.6"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<path d="M10 2.8v6.2" />
		<path d="M5.4 5.5a6.8 6.8 0 1 0 9.2 0" />
		<path d="M3.5 16.5L16.5 3.5" stroke-opacity="0.7" />
	</svg>
{:else if name === 'breaker-on'}
	<svg
		viewBox="0 0 20 20"
		fill="none"
		stroke="currentColor"
		stroke-width="1.6"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<path d="M10 2.8v6.2" />
		<path d="M5.4 5.5a6.8 6.8 0 1 0 9.2 0" />
	</svg>
{:else if name === 'beeper-on'}
	<svg
		viewBox="0 0 20 20"
		fill="none"
		stroke="currentColor"
		stroke-width="1.6"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<path d="M10.5 4.2L6.2 7.5H3.2v5h3l4.3 3.3V4.2Z" />
		<path class="sound-arc" d="M13.5 7.5a3.5 3.5 0 0 1 0 5" />
		<path class="sound-arc-2" d="M15.8 5.4a6.5 6.5 0 0 1 0 9.2" />
	</svg>
{:else if name === 'beeper-mute'}
	<svg
		viewBox="0 0 20 20"
		fill="none"
		stroke="currentColor"
		stroke-width="1.6"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<path d="M10.5 4.2L6.2 7.5H3.2v5h3l4.3 3.3V4.2Z" />
		<path d="M13.2 7.5l4.2 5M17.4 7.5l-4.2 5" />
	</svg>
{:else if name === 'self-test'}
	<svg
		viewBox="0 0 20 20"
		fill="none"
		stroke="currentColor"
		stroke-width="1.6"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<rect x="3" y="3.5" width="14" height="13" rx="2.5" />
		<path d="M5.5 10.5h2.2l1.4-3.2 2 6.2 1.5-3h1.9" />
	</svg>
{:else if name === 'ping-radar'}
	<svg
		viewBox="0 0 20 20"
		fill="none"
		stroke="currentColor"
		stroke-width="1.6"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<circle cx="10" cy="10" r="2" />
		<path class="radar-r1" d="M6.4 6.4a5.1 5.1 0 0 0 0 7.2M13.6 6.4a5.1 5.1 0 0 1 0 7.2" />
		<path class="radar-r2" d="M3.8 3.8a8.8 8.8 0 0 0 0 12.4M16.2 3.8a8.8 8.8 0 0 1 0 12.4" />
	</svg>
{:else if name === 'wake-wol'}
	<svg
		viewBox="0 0 20 20"
		fill="none"
		stroke="currentColor"
		stroke-width="1.6"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<path d="M10 3v5" />
		<path d="M6.2 4.8a6 6 0 1 0 7.6 0" />
		<path d="M10 15.5l2.2-2.2M10 15.5l-2.2-2.2" />
	</svg>
{:else if name === 'client-shutdown'}
	<svg
		viewBox="0 0 20 20"
		fill="none"
		stroke="currentColor"
		stroke-width="1.6"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<rect x="3" y="3.5" width="14" height="9.5" rx="2" />
		<path d="M7.5 16.5h5M10 13v3.5" />
		<path d="M10 6v3.5" />
	</svg>
{:else if name === 'shutdown-rail'}
	<svg
		viewBox="0 0 20 20"
		fill="none"
		stroke="currentColor"
		stroke-width="1.6"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<circle cx="4.5" cy="10" r="2" />
		<circle cx="10" cy="10" r="2" />
		<circle cx="15.5" cy="10" r="2" />
		<path d="M6.5 10h1.5M12 10h1.5" />
	</svg>
{:else if name === 'agent-heartbeat'}
	<svg
		viewBox="0 0 20 20"
		fill="none"
		stroke="currentColor"
		stroke-width="1.6"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<path d="M2.5 10.5h3.2l1.8-4.5 2.8 8.5 2-4h5.2" />
	</svg>
{:else if name === 'server-node'}
	<svg
		viewBox="0 0 20 20"
		fill="none"
		stroke="currentColor"
		stroke-width="1.6"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<rect x="3" y="3.5" width="14" height="5.5" rx="1.5" />
		<rect x="3" y="11" width="14" height="5.5" rx="1.5" />
		<circle cx="6" cy="6.25" r="0.8" fill="currentColor" stroke="none" />
		<circle cx="6" cy="13.75" r="0.8" fill="currentColor" stroke="none" />
	</svg>
{:else if name === 'passkey'}
	<svg
		viewBox="0 0 20 20"
		fill="none"
		stroke="currentColor"
		stroke-width="1.6"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<circle cx="7.5" cy="8.5" r="3.5" />
		<path d="M10.4 10.8L17 17.2M14.2 14.5l2-2M12.2 12.5l1.6-1.6" />
		<circle cx="7.5" cy="8.5" r="1" fill="currentColor" stroke="none" />
	</svg>
{:else if name === 'eye-show'}
	<svg
		viewBox="0 0 20 20"
		fill="none"
		stroke="currentColor"
		stroke-width="1.6"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<path d="M2.2 10s2.8-5 7.8-5 7.8 5 7.8 5-2.8 5-7.8 5-7.8-5-7.8-5Z" />
		<circle cx="10" cy="10" r="2.2" />
	</svg>
{:else if name === 'eye-hide'}
	<svg
		viewBox="0 0 20 20"
		fill="none"
		stroke="currentColor"
		stroke-width="1.6"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<path d="M3 3l14 14" />
		<path
			d="M8.5 5.2A8 8 0 0 1 10 5c5 0 7.8 5 7.8 5a13 13 0 0 1-2.5 3.1M6.3 6.3A13.3 13.3 0 0 0 2.2 10s2.8 5 7.8 5c1.3 0 2.5-.3 3.6-.8"
		/>
	</svg>
{:else if name === 'policy-shield'}
	<svg
		viewBox="0 0 20 20"
		fill="none"
		stroke="currentColor"
		stroke-width="1.6"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<path d="M10 2.5L16.5 5v4.8c0 4-2.7 6.8-6.5 7.9-3.8-1.1-6.5-3.9-6.5-7.9V5L10 2.5Z" />
		<path d="M7.5 10.2l1.8 1.8 3.4-3.6" />
	</svg>
{:else if name === 'terminal-log'}
	<svg
		viewBox="0 0 20 20"
		fill="none"
		stroke="currentColor"
		stroke-width="1.6"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<rect x="2.8" y="3.5" width="14.4" height="13" rx="2" />
		<path d="M6.2 8l2.5 2-2.5 2M10.5 12h3.3" />
	</svg>
{:else if name === 'warning-fault'}
	<svg
		viewBox="0 0 20 20"
		fill="none"
		stroke="currentColor"
		stroke-width="1.6"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<path d="M10 3.2L17.8 16.6H2.2L10 3.2Z" />
		<path d="M10 8.2v3.6M10 14.3h.01" />
	</svg>
{:else if name === 'copy-clip'}
	<svg
		viewBox="0 0 20 20"
		fill="none"
		stroke="currentColor"
		stroke-width="1.6"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<rect x="7" y="7" width="9.5" height="9.5" rx="2" />
		<path d="M13 7V5a1.5 1.5 0 0 0-1.5-1.5H5A1.5 1.5 0 0 0 3.5 5v6.5A1.5 1.5 0 0 0 5 13h2" />
	</svg>
{:else if name === 'edit-sliders'}
	<svg
		viewBox="0 0 20 20"
		fill="none"
		stroke="currentColor"
		stroke-width="1.6"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<path d="M3.5 6h13M3.5 14h13" />
		<circle cx="7.5" cy="6" r="2" fill="#080c12" />
		<circle cx="13" cy="14" r="2" fill="#080c12" />
	</svg>
{:else if name === 'trash-delete'}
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
			d="M3.5 5.5h13M7.5 5.5V4a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v1.5M5.5 5.5l.8 10.5a1.5 1.5 0 0 0 1.5 1.4h4.4a1.5 1.5 0 0 0 1.5-1.4l.8-10.5"
		/>
	</svg>
{:else if name === 'check'}
	<svg
		viewBox="0 0 16 16"
		fill="none"
		stroke="currentColor"
		stroke-width="1.9"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<path d="M3.2 8.4l3 3.1 6.6-6.8" />
	</svg>
{:else if name === 'close'}
	<svg
		viewBox="0 0 16 16"
		fill="none"
		stroke="currentColor"
		stroke-width="1.7"
		stroke-linecap="round"
		aria-hidden="true"
	>
		<path d="M4 4l8 8M12 4l-8 8" />
	</svg>
{:else if name === 'plus'}
	<svg
		viewBox="0 0 16 16"
		fill="none"
		stroke="currentColor"
		stroke-width="1.8"
		stroke-linecap="round"
		aria-hidden="true"
	>
		<path d="M8 3v10M3 8h10" />
	</svg>
{:else if name === 'bell'}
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
			d="M10 3a4.8 4.8 0 0 0-4.8 4.8v2.6c0 .9-.4 1.8-1 2.4l-.7.7h13l-.7-.7c-.6-.6-1-1.5-1-2.4V7.8A4.8 4.8 0 0 0 10 3Z"
		/>
		<path d="M8.2 15.8a2 2 0 0 0 3.6 0" />
	</svg>
{:else if name === 'info'}
	<svg
		viewBox="0 0 20 20"
		fill="none"
		stroke="currentColor"
		stroke-width="1.6"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<circle cx="10" cy="10" r="7.2" />
		<path d="M10 9.2v4.3M10 6.5h.01" />
	</svg>
{/if}
