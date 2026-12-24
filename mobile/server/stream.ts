// Server-Sent Events: live fleet events filtered to the caller's schools.
import { schoolOf } from '../../src/lib/server/core/bus';
import { can, sessionScope, subscribe } from './context';
import { CORS } from './http';
import { route, type Ctx, type Route } from './router';

const PING_MS = 25_000;
/** How often an open stream re-checks its session, so a locked user stops receiving events. */
export const RECHECK_MS = 60_000;

async function stream({ req, scope }: Ctx): Promise<Response> {
	let allowed = scope.schoolIds ? new Set(scope.schoolIds) : null;
	const encoder = new TextEncoder();
	let cleanup = () => {};
	const body = new ReadableStream<Uint8Array>({
		async start(controller) {
			let closed = false;
			const timers: ReturnType<typeof setInterval>[] = [];
			let off: () => void = () => {};
			cleanup = () => {
				closed = true;
				for (const t of timers) clearInterval(t);
				off();
			};
			const send = (chunk: string) => {
				if (closed) return;
				try {
					controller.enqueue(encoder.encode(chunk));
				} catch {
					cleanup();
				}
			};
			const end = () => {
				cleanup();
				try {
					controller.close();
				} catch {
					// already closed by the client
				}
			};
			// Listen for the disconnect first: it may come while we are still subscribing.
			req.signal.addEventListener('abort', cleanup);
			const unsubscribe = await subscribe((e) => {
				if (allowed) {
					const school = schoolOf(e);
					if (!school || !allowed.has(school)) return;
				}
				send(`data: ${JSON.stringify(e)}\n\n`);
			});
			if (closed) {
				unsubscribe();
				return;
			}
			off = unsubscribe;
			timers.push(setInterval(() => send(': ping\n\n'), PING_MS));
			timers.push(
				setInterval(async () => {
					try {
						const now = await sessionScope(req);
						// Ending the stream makes the app reconnect, where it gets a 401 and signs out.
						if (!now || !can(now, 'view')) end();
						else allowed = now.schoolIds ? new Set(now.schoolIds) : null;
					} catch (err) {
						console.error('mobile api: stream session check failed', err);
					}
				}, RECHECK_MS)
			);
			send('retry: 3000\n\n');
		},
		cancel() {
			cleanup();
		}
	});
	return new Response(body, {
		headers: {
			'content-type': 'text/event-stream',
			'cache-control': 'no-cache, no-transform',
			connection: 'keep-alive',
			'x-accel-buffering': 'no',
			...CORS
		}
	});
}

export const streamRoutes: Route[] = [route('GET', '/api/v1/stream', 'view', stream)];
