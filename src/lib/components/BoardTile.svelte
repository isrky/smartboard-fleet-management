<!--
  Signature element: each smartboard drawn as a tiny 16:9 board with a chalk tray.
  With `thumb` the screen shows the board's latest picture (one frame a minute, captured
  silently on the board); otherwise it encodes the state — lit (in use), dark (on, idle/screen off) or
  hatched (offline) — always paired with a text label so color is never the only cue.
-->
<script lang="ts">
	import { resolve } from '$app/paths';
	import { onDestroy, onMount } from 'svelte';
	import { m } from '$lib/paraglide/messages';
	import { live } from '$lib/realtime.svelte';
	import { startThumbClock, thumbClock } from '$lib/thumbs.svelte';

	let {
		id,
		label,
		sublabel,
		status,
		screenOn = null,
		activeUser = null,
		alerts = 0,
		thumb = false
	}: {
		id: string;
		label: string;
		sublabel?: string | null;
		status: 'online' | 'offline';
		screenOn?: boolean | null;
		activeUser?: string | null;
		alerts?: number;
		/** Show the live screen instead of the state text. Needs the `screenshot` capability. */
		thumb?: boolean;
	} = $props();

	const current = $derived(live.statusOf(id, status));
	const screen = $derived(
		current === 'offline' ? 'offline' : activeUser || screenOn ? 'in-use' : 'idle'
	);
	const online = $derived(current === 'online');

	// The last frame that loaded, as an object URL. Kept while the next one is in flight so a
	// slow or empty capture never blanks the tile.
	let frame = $state<string | null>(null);
	let etag = '';
	let inflight = false;

	// Refresh once a minute (see thumbs.svelte.ts). The frame only costs bytes when it changed:
	// an unchanged capture is answered with 304, which matters for older agents whose frames
	// are a few hundred KB.
	async function refresh() {
		if (inflight) return;
		inflight = true;
		try {
			const res = await fetch(`/api/devices/${id}/thumb?w=480&q=55&maxAge=60000`, {
				cache: 'no-store',
				headers: etag ? { 'if-none-match': etag } : {}
			});
			if (res.status !== 200) return;
			const url = URL.createObjectURL(await res.blob());
			const previous = frame;
			frame = url;
			etag = res.headers.get('etag') ?? '';
			if (previous) URL.revokeObjectURL(previous);
		} catch {
			// Gateway hiccup or a 204 while the first frame is captured: try again next tick.
		} finally {
			inflight = false;
		}
	}

	onMount(startThumbClock);
	onDestroy(() => {
		if (frame) URL.revokeObjectURL(frame);
	});

	$effect(() => {
		const tick = thumbClock.tick;
		if (!thumb || !online || tick === 0) return;
		void refresh();
	});
</script>

<a
	href={resolve('/(app)/devices/[id]', { id })}
	class="group flex flex-col gap-1 rounded-box p-1.5 outline-offset-2 hover:bg-base-200 focus-visible:outline-2 focus-visible:outline-primary"
	aria-label="{label}: {online ? m.status_online() : m.status_offline()}{activeUser
		? ` · ${activeUser}`
		: ''}"
>
	<div class="relative rounded-sm border-2 border-base-content/60 bg-base-content/60 p-0.5">
		<div
			class={[
				'relative grid aspect-video place-items-center overflow-hidden rounded-[2px] px-1 text-center',
				screen === 'in-use' && 'bg-primary text-primary-content',
				screen === 'idle' && 'bg-neutral text-neutral-content',
				screen === 'offline' &&
					'bg-base-200 bg-[repeating-linear-gradient(135deg,transparent_0_6px,color-mix(in_oklch,var(--color-base-content)_14%,transparent)_6px_8px)] text-base-content/60'
			]}
		>
			{#if frame && online}
				<img src={frame} alt="" class="absolute inset-0 h-full w-full object-cover" />
			{:else}
				<span class="line-clamp-1 font-mono text-[0.7rem] leading-tight">
					{#if screen === 'offline'}
						{m.status_offline()}
					{:else if activeUser}
						{activeUser}
					{:else}
						{m.status_online()}
					{/if}
				</span>
			{/if}
		</div>
		{#if alerts > 0}
			<span
				class="absolute -top-2 -right-2 badge font-mono badge-xs tabular-nums badge-error"
				title={String(alerts)}>{alerts}</span
			>
		{/if}
	</div>
	<!-- chalk tray -->
	<div class="mx-auto h-1 w-3/4 rounded-b bg-base-content/25" aria-hidden="true"></div>
	<div class="min-w-0 text-center">
		<div class="truncate text-sm font-medium">{label}</div>
		{#if sublabel}<div class="truncate font-mono text-xs text-base-content/60">{sublabel}</div>{/if}
	</div>
</a>
