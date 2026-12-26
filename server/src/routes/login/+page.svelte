<script lang="ts">
	import { onMount } from 'svelte';

	let password = $state('');
	let err = $state('');
	let submitting = $state(false);
	let redirectTo = $state('/');

	onMount(() => {
		const p = new URLSearchParams(location.search).get('redirect');
		// Only honour internal paths ("/foo"), never "//host" or "https://host",
		// so a crafted ?redirect= can't bounce a signed-in user to another site.
		if (p && p.startsWith('/') && !p.startsWith('//')) redirectTo = p;
	});

	async function submit(e: Event) {
		e.preventDefault();
		if (submitting) return;
		err = '';
		submitting = true;
		try {
			const res = await fetch('/api/auth/login', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ password })
			});
			if (res.ok) {
				location.href = redirectTo;
				return;
			}
			if (res.status === 429) {
				err = 'Too many failed attempts. Wait a minute and try again.';
			} else if (res.status === 401) {
				err = 'Incorrect password';
			} else {
				err = `Sign in failed (HTTP ${res.status})`;
			}
		} catch {
			err = 'Network error. Could not reach the server.';
		} finally {
			submitting = false;
		}
	}
</script>

<div class="wrap" style="max-width:360px;margin-top:12vh">
	<div class="card">
		<h1 style="margin-top:0">🔋 UPS Sentinel</h1>
		<form onsubmit={submit}>
			<label class="field">
				<span>Password</span>
				<input type="password" bind:value={password} autocomplete="current-password" />
			</label>
			{#if err}<p style="color:var(--danger)">{err}</p>{/if}
			<button class="primary" type="submit" disabled={submitting} style="width:100%">
				{submitting ? 'Signing in…' : 'Sign in'}
			</button>
		</form>
	</div>
</div>
