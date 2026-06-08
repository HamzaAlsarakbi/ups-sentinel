<script lang="ts">
	import '../app.css';
	import favicon from '$lib/assets/favicon.svg';

	let { children } = $props();

	// Injected at build time (see vite.config.ts). Shown to humans in the
	// browser's local timezone; the raw ISO string is kept as the tooltip.
	const buildIso = __BUILD_TIME__;
	const buildLabel = new Date(buildIso).toLocaleString(undefined, {
		year: 'numeric',
		month: 'short',
		day: '2-digit',
		hour: '2-digit',
		minute: '2-digit'
	});
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<title>UPS Sentinel</title>
</svelte:head>

{@render children()}

<footer class="build-stamp" title={`Built ${buildIso}`}>build {buildLabel}</footer>

<style>
	.build-stamp {
		position: fixed;
		right: 8px;
		bottom: 6px;
		font-size: 11px;
		line-height: 1;
		color: var(--muted);
		opacity: 0.6;
		pointer-events: none;
		user-select: none;
		z-index: 50;
	}
</style>
