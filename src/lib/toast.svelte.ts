export type Toast = { id: number; kind: 'success' | 'error' | 'info'; text: string };

class Toasts {
	items = $state<Toast[]>([]);
	#next = 1;

	push(kind: Toast['kind'], text: string, ms = 5000) {
		const id = this.#next++;
		this.items.push({ id, kind, text });
		setTimeout(() => this.dismiss(id), ms);
	}

	dismiss(id: number) {
		this.items = this.items.filter((t) => t.id !== id);
	}
}

export const toasts = new Toasts();
