import { schoolOf } from '$lib/server/core/bus';
import { authorize } from '$lib/server/rbac';
import { subscribe } from '$lib/server/realtime';
import type { RequestHandler } from './$types';

/** Server-Sent Events: live fleet events filtered to the user's schools. */
export const GET: RequestHandler = async ({ locals, request }) => {
	const scope = authorize(locals, 'view');
	const allowed = scope.schoolIds ? new Set(scope.schoolIds) : null;
	const encoder = new TextEncoder();
	let cleanup = () => {};

	const stream = new ReadableStream<Uint8Array>({
		async start(controller) {
			const send = (chunk: string) => {
				try {
					controller.enqueue(encoder.encode(chunk));
				} catch {
					cleanup();
				}
			};
			const unsubscribe = await subscribe((e) => {
				// Scoped users only get events from their schools. Events without a school
				// (e.g. tunnel.closed) are not broadcast to them.
				if (allowed) {
					const school = schoolOf(e);
					if (!school || !allowed.has(school)) return;
				}
				send(`data: ${JSON.stringify(e)}\n\n`);
			});
			const ping = setInterval(() => send(': ping\n\n'), 25_000);
			cleanup = () => {
				clearInterval(ping);
				unsubscribe();
			};
			request.signal.addEventListener('abort', cleanup);
			send('retry: 3000\n\n');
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
