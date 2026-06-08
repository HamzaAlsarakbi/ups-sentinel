import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [sveltekit()],
	// Baked in at build time so the running dashboard can show exactly which
	// build it is. Surfaced as the global `__BUILD_TIME__` (see app.d.ts).
	define: {
		__BUILD_TIME__: JSON.stringify(new Date().toISOString())
	}
});
