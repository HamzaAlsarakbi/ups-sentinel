import { isDemoMode } from '$lib/demo/flag';
import { getDemoEngine } from '$lib/demo/engine';
import type { SentinelState } from '$lib/types';

export interface ApiRequestOptions {
	onUnauthorized?: () => void;
}

export async function fetchState(): Promise<SentinelState | null> {
	if (isDemoMode()) {
		const engine = getDemoEngine();
		engine.start();
		return engine.getState();
	}

	try {
		const res = await fetch('/api/state');
		return res.ok ? ((await res.json()) as SentinelState) : null;
	} catch {
		return null;
	}
}

export async function apiRequest(
	path: string,
	method = 'POST',
	body?: unknown,
	opts?: ApiRequestOptions
): Promise<unknown> {
	if (isDemoMode()) {
		const engine = getDemoEngine();
		engine.start();
		return engine.request(path, method, body);
	}

	const res = await fetch(path, {
		method,
		headers: body ? { 'content-type': 'application/json' } : undefined,
		body: body ? JSON.stringify(body) : undefined
	});
	if (res.status === 401) {
		opts?.onUnauthorized?.();
	}
	if (!res.ok) {
		const err = (await res.json().catch(() => ({ message: res.statusText }))) as {
			message?: string;
			error?: string;
		};
		throw new Error(err.message || err.error || `HTTP ${res.status}`);
	}
	return res.json().catch(() => ({}));
}

export function subscribeState(
	onState: (state: SentinelState) => void,
	onConnectionChange: (connected: boolean) => void
): () => void {
	if (isDemoMode()) {
		const engine = getDemoEngine();
		engine.start();
		onConnectionChange(true);
		const unsubscribe = engine.subscribe((state) => {
			onState(state);
		});
		onState(engine.getState());
		return unsubscribe;
	}

	const es = new EventSource('/api/stream');
	es.addEventListener('state', (e) => {
		onState(JSON.parse((e as MessageEvent).data) as SentinelState);
		onConnectionChange(true);
	});
	es.onerror = () => {
		onConnectionChange(false);
	};
	es.onopen = () => {
		onConnectionChange(true);
	};
	return () => es.close();
}
