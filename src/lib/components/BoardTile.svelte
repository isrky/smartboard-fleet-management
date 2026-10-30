<!--
  Signature element: each smartboard drawn as a tiny 16:9 board with a chalk tray.
  With `thumb` the screen shows the board's latest picture, captured silently on the board:
  full resolution once a minute, or a half-resolution stream at ~2 fps while `live` is on.
  Without `thumb` it encodes the state — lit (in use), dark (on, idle/screen off) or hatched
  (offline) — always paired with a text label so color is never the only cue.
-->
<script lang="ts">
	import { resolve } from '$app/paths';
	import { onDestroy } from 'svelte';
	import { m } from '$lib/paraglide/messages';
	import { live } from '$lib/realtime.svelte';

	let {
		id,
		label,
		sublabel,
		status,
		screenOn = null,
		activeUser = null,
		alerts = 0,
		thumb = false,
		live: liveView = false
	}: {
		id: string;
		label: string;
		sublabel?: string | null;
		status: 'online' | 'offline';
		screenOn?: boolean | null;
		activeUser?: string | null;
		alerts?: number;
		/** Show the board's screen instead of the state text. Needs the `screenshot` capability. */
		thumb?: boolean;
		/** Refresh twice a second (half resolution) instead of once a minute at full quality. */
		live?: boolean;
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

	// Hovering shows the frame at a readable size in a fixed overlay: scaling it inside the
	// 140px tile only crops it behind the neighbours, which is the opposite of the point.
	const PREVIEW_W = 640;
	let link: HTMLAnchorElement | undefined;
	let hover = $state(false);
	let preview = $state<{ left: number; top: number; width: number } | null>(null);
	let showTimer: ReturnType<typeof setTimeout> | null = null;

	function placePreview() {
		if (!link || typeof window === 'undefined') return;
		const r = link.getBoundingClientRect();
		const width = Math.min(PREVIEW_W, window.innerWidth - 24);
		const height = (width * 9) / 16;
		const left = Math.max(
			12,
			Math.min(window.innerWidth - width - 12, r.left + r.width / 2 - width / 2)
		);
		const top = Math.max(
			12,
			Math.min(window.innerHeight - height - 12, r.top + r.height / 2 - height / 2)
		);
		preview = { left, top, width };
	}

	function enter() {
		if (showTimer) clearTimeout(showTimer);
		// A short delay keeps the preview from flashing while the pointer crosses the grid.
		showTimer = setTimeout(() => {
			showTimer = null;
			hover = true;
			placePreview();
		}, 140);
	}

	function leave() {
		if (showTimer) {
			clearTimeout(showTimer);
			showTimer = null;
		}
		hover = false;
	}

	function thumbUrl() {
		// Full resolution when the tile is a snapshot (so zooming into the page stays sharp);
		// half resolution at 2 fps, where motion matters and the bytes add up across a school.
		return liveView
			? `/api/devices/${id}/thumb?w=1280&q=55&maxAge=400`
			: `/api/devices/${id}/thumb?w=1920&q=80&maxAge=0`;
	}

	async function refresh() {
		if (inflight) return;
		inflight = true;
		try {
			const res = await fetch(thumbUrl(), {
				cache: 'no-store',
				headers: etag ? { 'if-none-match': etag } : {}
			});
			if (res.status !== 200) return;
			etag = res.headers.get('etag') ?? '';
			const url = URL.createObjectURL(await res.blob());
			const previous = frame;
			frame = url;
			if (previous) URL.revokeObjectURL(previous);
		} catch {
			// Gateway hiccup or a 204 while the first frame is captured: try again on the next tick.
		} finally {
			inflight = false;
		}
	}

	onDestroy(() => {
		if (showTimer) clearTimeout(showTimer);
		if (frame) URL.revokeObjectURL(frame);
	});

	// Keep the overlay glued to the tile while the page scrolls or resizes.
	$effect(() => {
		if (!hover) return;
		const update = () => placePreview();
		window.addEventListener('scroll', update, { passive: true });
		window.addEventListener('resize', update);
		return () => {
			window.removeEventListener('scroll', update);
			window.removeEventListener('resize', update);
		};
	});

	// Each tile owns its timer, so the snapshot and live rates can differ per page without a
	// shared clock. Hidden tabs stop asking: a classroom page left open overnight is silent.
	$effect(() => {
		if (!thumb || !online) return;
		let stopped = false;
		const kick = () => {
			if (!stopped && document.visibilityState === 'visible') void refresh();
		};
		kick();
		const timer = setInterval(kick, liveView ? 500 : 60_000);
		const onVisible = () => {
			if (document.visibilityState === 'visible') kick();
		};
		document.addEventListener('visibilitychange', onVisible);
		return () => {
			stopped = true;
			clearInterval(timer);
			document.removeEventListener('visibilitychange', onVisible);
		};
	});
</script>

<a
	bind:this={link}
	href={resolve('/(app)/devices/[id]', { id })}
	class="group flex flex-col gap-1 rounded-box p-1.5 outline-offset-2 hover:bg-base-200 focus-visible:outline-2 focus-visible:outline-primary"
	onmouseenter={enter}
	onmouseleave={leave}
	onfocus={enter}
	onblur={leave}
	aria-label="{label}: {online ? m.status_online() : m.status_offline()}{activeUser
		? ` · ${activeUser}`
		: ''}"
>
	<div
		class="relative rounded-sm border-2 border-base-content/60 bg-base-content/60 p-0.5 transition-shadow group-hover:shadow-md"
	>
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
				<img
					src={frame}
					alt=""
					class="absolute inset-0 h-full w-full transform-gpu object-cover transition-transform duration-300 ease-out group-hover:scale-105"
				/>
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

{#if hover && preview && frame && online}
	<!-- Readable preview: the tile is too small to judge what is on the board. -->
	<div
		class="pointer-events-none fixed z-50 overflow-hidden rounded-box border-2 border-base-content/60 bg-base-100 shadow-2xl"
		style="left:{preview.left}px; top:{preview.top}px; width:{preview.width}px"
		aria-hidden="true"
	>
		<img src={frame} alt="" class="aspect-video w-full object-cover" />
		<div class="truncate border-t border-base-300 px-2 py-1 text-center font-mono text-xs">
			{label}{sublabel ? ` · ${sublabel}` : ''}
		</div>
	</div>
{/if}
