import type { RequestHandler } from './$types';
import { bus } from '$lib/server/events';
import { buildState } from '$lib/server/ups';

export const GET: RequestHandler = ({ request }) => {
	const encoder = new TextEncoder();

	const stream = new ReadableStream({
		start(controller) {
			const send = (event: string, data: unknown) => {
				try {
					controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
				} catch {
					/* stream closed */
				}
			};

			// Initial snapshot.
			send('state', buildState());

			const unsub = bus.onState((state) => send('state', state));
			const keepAlive = setInterval(() => {
				try {
					controller.enqueue(encoder.encode(`: ping\n\n`));
				} catch {
					/* ignore */
				}
			}, 20000);

			const close = () => {
				clearInterval(keepAlive);
				unsub();
				try {
					controller.close();
				} catch {
					/* ignore */
				}
			};

			request.signal.addEventListener('abort', close);
		}
	});

	return new Response(stream, {
		headers: {
			'content-type': 'text/event-stream',
			'cache-control': 'no-cache, no-transform',
			connection: 'keep-alive'
		}
	});
};
