import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

const demoMode = process.env.DEMO_MODE === '1' || process.env.DEMO_MODE === 'true';

export default defineConfig({
	plugins: [sveltekit()],
	// Baked in at build time so the running dashboard can show exactly which
	// build it is and so production Node builds compile out demo mode completely.
	define: {
		__BUILD_TIME__: JSON.stringify(new Date().toISOString()),
		__DEMO_MODE__: JSON.stringify(demoMode)
	}
});
