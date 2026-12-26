import type { RequestHandler } from './$types';
import { bus } from '$lib/server/events';
import { buildState } from '$lib/server/ups';

const activeStreams = new Set<() => void>();
let shutdownHookInstalled = false;

function ensureShutdownHook() {
	if (shutdownHookInstalled) return;
	shutdownHookInstalled = true;
	process.once('sveltekit:shutdown', () => {
		for (const close of [...activeStreams]) close();
	});
}

export const GET: RequestHandler = ({ request }) => {
	ensureShutdownHook();
	const encoder = new TextEncoder();
	let cleanup: () => void = () => {};

	const stream = new ReadableStream({
		start(controller) {
			if (request.signal.aborted) {
				try {
					controller.close();
				} catch {
					/* ignore */
				}
				return;
			}

			let closed = false;
			let unsub: (() => void) | null = null;
			let keepAlive: ReturnType<typeof setInterval> | null = null;

			cleanup = () => {
				if (closed) return;
				closed = true;
				if (keepAlive) {
					clearInterval(keepAlive);
					keepAlive = null;
				}
				if (unsub) {
					unsub();
					unsub = null;
				}
				activeStreams.delete(cleanup);
				request.signal.removeEventListener('abort', cleanup);
				try {
					controller.close();
				} catch {
					/* ignore */
				}
			};

			const send = (event: string, data: unknown) => {
				if (closed) return;
				try {
					controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
				} catch {
					cleanup();
				}
			};

			activeStreams.add(cleanup);
			request.signal.addEventListener('abort', cleanup, { once: true });

			// Initial snapshot.
			send('state', buildState());
			if (closed) return;

			unsub = bus.onState((state) => send('state', state));
			keepAlive = setInterval(() => {
				if (closed) return;
				try {
					controller.enqueue(encoder.encode(`: ping\n\n`));
				} catch {
					cleanup();
				}
			}, 20000);
			keepAlive.unref?.();
		},
		cancel() {
			cleanup();
		}
	});

	return new Response(stream, {
		headers: {
			'content-type': 'text/event-stream',
			'cache-control': 'no-cache, no-transform',
			connection: 'keep-alive',
			'x-accel-buffering': 'no'
		}
	});
};
