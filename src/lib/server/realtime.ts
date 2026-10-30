// One shared LISTEN connection per web process, fanned out to SSE subscribers.
import { EVENTS_CHANNEL, CONTROL_CHANNEL, type ControlMessage, type FleetEvent } from './core/bus';
import { sql } from './db';

type Listener = (e: FleetEvent) => void;
const listeners = new Set<Listener>();
let started: Promise<unknown> | null = null;

function start() {
	started ??= sql
		.listen(EVENTS_CHANNEL, (raw) => {
			let e: FleetEvent;
			try {
				e = JSON.parse(raw);
			} catch {
				return;
			}
			for (const l of listeners) l(e);
		})
		.catch((err) => {
			started = null;
			console.error('realtime listen failed', err);
		});
	return started;
}

export async function subscribe(listener: Listener): Promise<() => void> {
	await start();
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/** Tell the gateway something changed. */
export async function control(msg: ControlMessage) {
	await sql.notify(CONTROL_CHANNEL, JSON.stringify(msg));
}

/** Fan out a fleet event to every SSE subscriber. Best effort: a failed NOTIFY must not fail the action. */
export async function publish(e: FleetEvent) {
	try {
		await sql.notify(EVENTS_CHANNEL, JSON.stringify(e));
	} catch {
		// Live fan-out is best effort.
	}
}
