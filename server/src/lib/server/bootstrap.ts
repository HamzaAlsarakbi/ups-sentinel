import { start } from './ups';

// Guard against double-initialisation during dev HMR / multiple imports.
const g = globalThis as unknown as { __sentinelStarted?: boolean };

export function bootstrap() {
	if (g.__sentinelStarted) return;
	g.__sentinelStarted = true;
	start();
}
