<script lang="ts">
	import { onMount } from 'svelte';

	let password = $state('');
	let err = $state('');
	let redirectTo = $state('/');

	onMount(() => {
		const p = new URLSearchParams(location.search).get('redirect');
		// Only honour internal paths ("/foo"), never "//host" or "https://host",
		// so a crafted ?redirect= can't bounce a signed-in user to another site.
		if (p && p.startsWith('/') && !p.startsWith('//')) redirectTo = p;
	});

	async function submit(e: Event) {
		e.preventDefault();
		err = '';
		const res = await fetch('/api/auth/login', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ password })
		});
		if (res.ok) {
			location.href = redirectTo;
		} else {
			err = 'Incorrect password';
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
			<button class="primary" type="submit" style="width:100%">Sign in</button>
		</form>
	</div>
</div>
