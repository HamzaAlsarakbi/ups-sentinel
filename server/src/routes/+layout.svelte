<script lang="ts">
	import '@fontsource/ibm-plex-sans/400.css';
	import '@fontsource/ibm-plex-sans/500.css';
	import '@fontsource/ibm-plex-sans/600.css';
	import '@fontsource/ibm-plex-mono/400.css';
	import '@fontsource/ibm-plex-mono/500.css';
	import '../app.css';
	import { onMount } from 'svelte';
	import favicon from '$lib/assets/favicon.svg';
	import { applyLogoFavicon, getStoredLogo } from '$lib/ui/icons';

	let { children } = $props();

	const buildIso = __BUILD_TIME__;
	const buildLabel = new Date(buildIso).toLocaleString(undefined, {
		year: 'numeric',
		month: 'short',
		day: '2-digit',
		hour: '2-digit',
		minute: '2-digit'
	});

	onMount(() => {
		const chosen = getStoredLogo();
		if (chosen.id !== 'oscilloscope-shield') {
			applyLogoFavicon(chosen);
		}
	});
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	{#if __DEMO_MODE__}
		<title>UPS Sentinel - Interactive Demo</title>
		<meta
			name="description"
			content="Interactive browser demo of UPS Sentinel with a simulated CyberPower CP1500PFCLCDa and homelab shutdown rail."
		/>
	{:else}
		<title>UPS Sentinel</title>
	{/if}
</svelte:head>

{@render children()}

<footer class="app-footer">
	<div class="footer-inner">
		<span>UPS Sentinel · NUT Telemetry Console</span>
		<span title={`Built ${buildIso}`}>Build {buildLabel}</span>
	</div>
</footer>
