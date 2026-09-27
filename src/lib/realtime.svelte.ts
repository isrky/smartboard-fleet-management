// Browser side of the live event stream (/api/stream). One EventSource per tab.
import type { FleetEvent } from '$lib/server/core/bus';

export type { FleetEvent };
type Listener = (e: FleetEvent) => void;

class Live {
	state = $state<'connecting' | 'live' | 'lost'>('connecting');
	/** Latest known online/offline per device, overriding server-rendered data. */
	status = $state<Record<string, 'online' | 'offline'>>({});
	#listeners = new Set<Listener>();
	#source: EventSource | null = null;

	connect() {
		if (this.#source || typeof EventSource === 'undefined') return;
		const source = new EventSource('/api/stream');
		this.#source = source;
		source.onopen = () => (this.state = 'live');
		source.onerror = () =>
			(this.state = source.readyState === EventSource.CLOSED ? 'lost' : 'connecting');
		source.onmessage = (msg) => {
			let e: FleetEvent;
			try {
				e = JSON.parse(msg.data);
			} catch {
				return;
			}
			if (e.type === 'device.status') this.status[e.deviceId] = e.status;
			for (const l of this.#listeners) l(e);
		};
	}

	disconnect() {
		this.#source?.close();
		this.#source = null;
	}

	/** Subscribe inside `$effect(() => live.on(...))` so it unsubscribes on destroy. */
	on(listener: Listener) {
		this.#listeners.add(listener);
		return () => {
			this.#listeners.delete(listener);
		};
	}

	/** Effective status: live update if we have one, else the server-rendered value. */
	statusOf(deviceId: string, fallback: 'online' | 'offline') {
		return this.status[deviceId] ?? fallback;
	}
}

export const live = new Live();
