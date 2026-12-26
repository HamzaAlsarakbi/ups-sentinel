<script lang="ts">
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import {
		APP_LOGOS,
		UI_ICONS,
		getStoredLogo,
		saveStoredLogo,
		type AppLogoConcept,
		type UiIconDef
	} from '$lib/ui/icons';
	import { isDemoMode } from '$lib/demo/flag';
	import AppLogo from '$lib/components/AppLogo.svelte';
	import Icon from '$lib/components/Icon.svelte';

	let activeLogo = $state<AppLogoConcept>(APP_LOGOS[0]);
	let activeCategory = $state<'all' | UiIconDef['category']>('all');
	let animateAll = $state(false);
	let toastMsg = $state<string | null>(null);

	const filteredIcons = $derived(
		activeCategory === 'all' ? UI_ICONS : UI_ICONS.filter((i) => i.category === activeCategory)
	);

	onMount(() => {
		activeLogo = getStoredLogo();
	});

	function selectLogo(id: string) {
		activeLogo = saveStoredLogo(id);
		toastMsg = `Active app mark switched to ${activeLogo.name}`;
		setTimeout(() => {
			toastMsg = null;
		}, 3200);
	}
</script>

<svelte:head>
	<title>Icons Gallery — UPS Sentinel</title>
</svelte:head>

<main class="wrap">
	<header class="topbar spring-in" style="--stagger: 0">
		<a class="brand" href={resolve('/')}>
			<span class="brand-mark-slot"><AppLogo id={activeLogo.id} /></span>
			<div class="brand-copy">
				<h1>UPS Sentinel</h1>
				<span class="brand-sub">App logos &amp; icon system</span>
			</div>
		</a>

		<nav class="nav-pills" aria-label="Primary pages">
			<a class="nav-pill" href={resolve('/')}>Console</a>
			<a class="nav-pill active" href={resolve('/icons')}>Icons gallery</a>
			{#if !isDemoMode()}
				<a class="nav-pill" href={resolve('/login')}>Passkey</a>
			{/if}
		</nav>

		<div class="topbar-right">
			<button
				type="button"
				class="sm {animateAll ? 'primary' : ''}"
				onclick={() => (animateAll = !animateAll)}
			>
				{animateAll ? 'Pause icon motion' : 'Animate all icons'}
			</button>
		</div>
	</header>

	<section class="section spring-in" style="--stagger: 1" aria-labelledby="logos-heading">
		<div class="section-header">
			<div class="section-title-wrap">
				<h2 id="logos-heading">App logo &amp; favicon concepts</h2>
				<span class="section-meta">
					{APP_LOGOS.length} bespoke SVG marks · click any concept to apply it live
				</span>
			</div>
		</div>

		<div class="logo-grid">
			{#each APP_LOGOS as logo, idx (logo.id)}
				{@const isSelected = logo.id === activeLogo.id}
				<article class="logo-card row-spring" class:selected={isSelected} style="--row-i: {idx}">
					<div class="logo-stage">
						<div class="logo-sizes">
							<div class="logo-size-box">
								<div style="width: 64px; height: 64px"><AppLogo id={logo.id} /></div>
								<span>64px</span>
							</div>
							<div class="logo-size-box">
								<div style="width: 32px; height: 32px"><AppLogo id={logo.id} /></div>
								<span>32px</span>
							</div>
							<div class="logo-size-box">
								<div style="width: 16px; height: 16px"><AppLogo id={logo.id} /></div>
								<span>16px</span>
							</div>
						</div>
						<span class="overline">#{idx + 1}</span>
					</div>

					<div>
						<h3 style="margin-bottom: 4px">{logo.name}</h3>
						<p style="font-size: var(--text-label); color: var(--ink-tertiary)">
							{logo.tagline}
						</p>
					</div>

					<button
						type="button"
						class="sm {isSelected ? 'primary' : 'ghost'}"
						onclick={() => selectLogo(logo.id)}
					>
						{isSelected ? 'Active app icon' : 'Use as app icon'}
					</button>
				</article>
			{/each}
		</div>
	</section>

	<section class="section spring-in" style="--stagger: 2" aria-labelledby="ui-icons-heading">
		<div class="section-header">
			<div class="section-title-wrap">
				<h2 id="ui-icons-heading">Custom UI icon set</h2>
				<span class="section-meta">
					{UI_ICONS.length} inline SVGs · hover any tile or toggle motion
				</span>
			</div>
			<div class="btn-group">
				{#each ['all', 'Power', 'Controls', 'Fleet', 'System'] as cat (cat)}
					<button
						type="button"
						class="sm {activeCategory === cat ? 'primary' : 'ghost'}"
						onclick={() => (activeCategory = cat as typeof activeCategory)}
					>
						{cat === 'all' ? `All (${UI_ICONS.length})` : cat}
					</button>
				{/each}
			</div>
		</div>

		<div class="ui-icon-grid" class:animate-all={animateAll}>
			{#each filteredIcons as ic (ic.id)}
				<div class="ui-icon-tile" data-cat={ic.category}>
					<div class="ui-icon-preview">
						<span class={ic.anim} style="display: grid; place-items: center">
							<Icon name={ic.id} />
						</span>
					</div>
					<div>
						<div style="font-weight: 500; color: var(--ink-primary); font-size: var(--text-label)">
							{ic.name}
						</div>
						<div style="font-family: var(--font-mono); font-size: 0.75rem; color: var(--ink-muted)">
							{ic.id}
						</div>
					</div>
				</div>
			{/each}
		</div>
	</section>
</main>

{#if toastMsg}
	<div class="toast-stack" aria-live="polite">
		<div class="toast ok" role="status">
			<div class="toast-body">{toastMsg}</div>
		</div>
	</div>
{/if}
