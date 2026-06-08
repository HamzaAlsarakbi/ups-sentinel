import { defineConfig } from 'vitest/config';
import path from 'node:path';

// Standalone Vitest config (no SvelteKit plugin) — the suite covers server-side
// logic that only depends on Node builtins and type-only `$lib/types` imports.
export default defineConfig({
	resolve: {
		alias: {
			$lib: path.resolve(__dirname, 'src/lib')
		}
	},
	test: {
		environment: 'node',
		include: ['src/**/*.{test,spec}.ts'],
		coverage: {
			provider: 'v8',
			reporter: ['text', 'html'],
			// Cover the testable server logic + auth API routes. The NUT socket
			// poller wiring (bootstrap), SSE stream, and Svelte UI are integration
			// surfaces excluded from unit coverage.
			include: ['src/lib/server/**/*.ts', 'src/routes/api/auth/**/*.ts'],
			exclude: ['src/lib/server/bootstrap.ts', '**/*.test.ts', '**/*.spec.ts'],
			thresholds: {
				lines: 80,
				functions: 80,
				branches: 80,
				statements: 80
			}
		}
	}
});
