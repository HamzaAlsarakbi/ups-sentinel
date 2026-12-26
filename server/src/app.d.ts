// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		interface Locals {
			authed: boolean;
		}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}

	/** ISO 8601 build timestamp, injected by Vite `define` (see vite.config.ts). */
	const __BUILD_TIME__: string;
	/** Compile-time demo mode flag, injected by Vite `define` (see vite.config.ts). */
	const __DEMO_MODE__: boolean;
}

export {};
