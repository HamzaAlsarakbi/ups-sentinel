import path from 'node:path';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { svelteTesting } from '@testing-library/svelte/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	resolve: {
		alias: {
			$lib: path.resolve(__dirname, 'src/lib'),
			'$app/paths': path.resolve(__dirname, 'src/test-app-paths.ts')
		}
	},
	define: {
		__BUILD_TIME__: JSON.stringify('2026-01-01T00:00:00.000Z'),
		__DEMO_MODE__: false
	},
	test: {
		projects: [
			{
				extends: true,
				test: {
					name: 'server',
					environment: 'node',
					include: ['src/**/*.test.ts'],
					exclude: ['src/**/*.ui.test.ts']
				}
			},
			{
				extends: true,
				plugins: [svelte(), svelteTesting()],
				test: {
					name: 'ui',
					environment: 'happy-dom',
					include: ['src/**/*.ui.test.ts'],
					setupFiles: ['src/test-setup.ts']
				}
			}
		],
		coverage: {
			provider: 'v8',
			reporter: ['text', 'html'],
			include: ['src/hooks.server.ts', 'src/lib/**/*.ts', 'src/routes/**/*.ts'],
			exclude: [
				'src/lib/types.ts',
				'src/lib/index.ts',
				'src/test-setup.ts',
				'src/test-app-paths.ts',
				'**/*.test.ts',
				'**/*.spec.ts'
			],
			thresholds: {
				lines: 80,
				functions: 80,
				branches: 80,
				statements: 80
			}
		}
	}
});
