<script lang="ts">
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
	import { isDemoMode } from '$lib/demo/flag';
	import { APP_LOGOS, getStoredLogo, type AppLogoConcept } from '$lib/ui/icons';
	import AppLogo from '$lib/components/AppLogo.svelte';
	import Icon from '$lib/components/Icon.svelte';

	let activeLogo = $state<AppLogoConcept>(APP_LOGOS[0]);
	let passkeyCount = $state<number | null>(null);
	let authed = $state(false);
	let busy = $state(false);
	let verified = $state(false);
	let err = $state('');
	let shaking = $state(false);
	let redirectTo = $state('/');
	let hostLabel = $state('local console');
	let bgCanvas: HTMLCanvasElement | undefined = $state();

	function triggerShake(message: string) {
		err = message;
		shaking = false;
		requestAnimationFrame(() => {
			shaking = true;
		});
	}

	onMount(() => {
		activeLogo = getStoredLogo();
		if (isDemoMode()) {
			location.replace('/');
			return;
		}
		hostLabel = location.hostname || 'local console';

		const p = new URLSearchParams(location.search).get('redirect');
		// Only honour internal paths ("/foo"), never "//host" or "https://host".
		if (p && p.startsWith('/') && !p.startsWith('//')) redirectTo = p;

		fetch('/api/auth/status')
			.then((r) => (r.ok ? r.json() : null))
			.then((s) => {
				if (s) {
					passkeyCount = s.passkeyCount;
					authed = s.authed;
				} else {
					passkeyCount = 0;
				}
			})
			.catch(() => {
				passkeyCount = 0;
			});

		// Calm ambient pure-sine horizon
		const canvas = bgCanvas;
		if (!canvas) return;
		const ctx = canvas.getContext('2d');
		if (!ctx) return;

		const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		let phase = 0;
		let raf = 0;

		const draw = () => {
			const dpr = Math.min(window.devicePixelRatio || 1, 2);
			const w = canvas.clientWidth || 1000;
			const h = canvas.clientHeight || 600;
			if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
				canvas.width = Math.round(w * dpr);
				canvas.height = Math.round(h * dpr);
			}
			ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
			ctx.clearRect(0, 0, w, h);

			for (let i = 0; i < 2; i++) {
				ctx.strokeStyle = i === 0 ? 'rgba(16,232,155,0.55)' : 'rgba(56,189,248,0.28)';
				ctx.lineWidth = i === 0 ? 1.8 : 1.1;
				ctx.beginPath();
				for (let x = 0; x <= w; x += 6) {
					const t = (x / w) * Math.PI * (3.5 + i);
					const y = h * 0.52 + Math.sin(t - phase * (1 - i * 0.28) + i) * (46 - i * 14);
					if (x === 0) ctx.moveTo(x, y);
					else ctx.lineTo(x, y);
				}
				ctx.stroke();
			}

			if (!reduced) {
				phase += 0.022;
				raf = requestAnimationFrame(draw);
			}
		};
		draw();
		return () => cancelAnimationFrame(raf);
	});

	async function handlePasskey(mode: 'login' | 'register') {
		err = '';
		if (!window.isSecureContext || !window.PublicKeyCredential) {
			triggerShake('WebAuthn passkeys require a secure context (HTTPS or localhost).');
			return;
		}

		busy = true;
		try {
			const optRes = await fetch(`/api/auth/passkey/${mode}/options`, { method: 'POST' });
			if (!optRes.ok) {
				const body = await optRes.json().catch(() => ({}));
				throw new Error(body.message || 'Unable to start passkey challenge');
			}
			const { challengeId, options } = await optRes.json();

			const response =
				mode === 'login'
					? await startAuthentication({ optionsJSON: options })
					: await startRegistration({ optionsJSON: options });

			const verifyRes = await fetch(`/api/auth/passkey/${mode}/verify`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ challengeId, response })
			});
			if (!verifyRes.ok) {
				throw new Error('Passkey verification failed. Touch your authenticator and try again.');
			}

			verified = true;
			setTimeout(() => {
				location.href = redirectTo;
			}, 480);
		} catch (e) {
			const msg =
				e instanceof Error && e.name === 'NotAllowedError'
					? 'Passkey prompt was cancelled or timed out. Try again.'
					: e instanceof Error
						? e.message
						: 'Passkey verification failed.';
			triggerShake(msg);
		} finally {
			if (!verified) busy = false;
		}
	}

	const isLoginMode = $derived((passkeyCount ?? 0) > 0 && !authed);
</script>

<svelte:head>
	<title>Sign in — UPS Sentinel</title>
</svelte:head>

<main class="login-shell">
	<canvas class="login-bg-canvas" bind:this={bgCanvas} aria-hidden="true"></canvas>

	<section
		class="login-vault"
		class:verifying={busy && !verified}
		class:verified
		class:shake={shaking}
		onanimationend={() => (shaking = false)}
		aria-labelledby="login-heading"
	>
		<div class="vault-emblem-stage vault-stagger-1">
			<span class="vault-ring outer" aria-hidden="true"></span>
			<span class="vault-ring" aria-hidden="true"></span>
			<div class="vault-logo-core">
				{#if verified}
					<Icon name="check" />
				{:else}
					<AppLogo id={activeLogo.id} />
				{/if}
			</div>
		</div>

		{#if isDemoMode()}
			<div class="vault-heading vault-stagger-2">
				<span class="badge cyan">Interactive demo</span>
				<h1 id="login-heading">Sign-in disabled in demo</h1>
				<p class="vault-footnote">
					This public demo runs locally in your browser with no passkey required. Redirecting to the
					live console…
				</p>
			</div>

			<a
				href={resolve('/')}
				class="passkey-btn vault-stagger-3"
				style="text-decoration: none; display: inline-flex; align-items: center; justify-content: center"
			>
				Open demo console
			</a>
		{:else}
			<div class="vault-heading vault-stagger-2">
				<h1 id="login-heading">UPS Sentinel</h1>
				<span class="vault-host-pill">
					<span class="beacon" style="color: var(--sig-mains)"></span>
					<bdi>{hostLabel}</bdi>
				</span>
			</div>

			{#if err}
				<div class="login-error" role="alert">
					<Icon name="warning-fault" />
					<span>{err}</span>
				</div>
			{/if}

			{#if isLoginMode}
				<button
					type="button"
					class="passkey-btn vault-stagger-3"
					disabled={busy}
					onclick={() => handlePasskey('login')}
				>
					<Icon name="passkey" />
					<span>
						{verified
							? 'Verified — opening console…'
							: busy
								? 'Touch your authenticator…'
								: 'Sign in with passkey'}
					</span>
				</button>
			{:else}
				<button
					type="button"
					class="passkey-btn vault-stagger-3"
					disabled={busy || passkeyCount === null}
					onclick={() => handlePasskey('register')}
				>
					<Icon name="passkey" />
					<span>
						{verified
							? 'Passkey enrolled — opening console…'
							: busy
								? 'Touch your authenticator…'
								: passkeyCount && passkeyCount > 0
									? 'Add another passkey'
									: 'Register passkey'}
					</span>
				</button>

				{#if passkeyCount === 0 || authed}
					<a href={resolve('/')} class="nav-pill" style="font-size: var(--text-label)">
						Back to console
					</a>
				{/if}
			{/if}
		{/if}
	</section>
</main>
