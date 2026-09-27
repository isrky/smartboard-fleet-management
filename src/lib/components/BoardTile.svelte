<!--
  Signature element: each smartboard drawn as a tiny 16:9 board with a chalk tray.
  The "screen" encodes live state — lit (in use), dark (on, idle/screen off),
  hatched (offline) — always paired with a text label so color is never the only cue.
-->
<script lang="ts">
	import { resolve } from '$app/paths';
	import { m } from '$lib/paraglide/messages';
	import { live } from '$lib/realtime.svelte';

	let {
		id,
		label,
		sublabel,
		status,
		screenOn = null,
		activeUser = null,
		alerts = 0
	}: {
		id: string;
		label: string;
		sublabel?: string | null;
		status: 'online' | 'offline';
		screenOn?: boolean | null;
		activeUser?: string | null;
		alerts?: number;
	} = $props();

	const current = $derived(live.statusOf(id, status));
	const state = $derived(
		current === 'offline' ? 'offline' : activeUser || screenOn ? 'in-use' : 'idle'
	);
</script>

<a
	href={resolve('/(app)/devices/[id]', { id })}
	class="group flex flex-col gap-1 rounded-box p-1.5 outline-offset-2 hover:bg-base-200 focus-visible:outline-2 focus-visible:outline-primary"
	aria-label="{label}: {current === 'online' ? m.status_online() : m.status_offline()}"
>
	<div class="relative rounded-sm border-2 border-base-content/60 bg-base-content/60 p-0.5">
		<div
			class={[
				'grid aspect-video place-items-center rounded-[2px] px-1 text-center',
				state === 'in-use' && 'bg-primary text-primary-content',
				state === 'idle' && 'bg-neutral text-neutral-content',
				state === 'offline' &&
					'bg-base-200 bg-[repeating-linear-gradient(135deg,transparent_0_6px,color-mix(in_oklch,var(--color-base-content)_14%,transparent)_6px_8px)] text-base-content/60'
			]}
		>
			<span class="line-clamp-1 font-mono text-[0.7rem] leading-tight">
				{#if state === 'offline'}
					{m.status_offline()}
				{:else if activeUser}
					{activeUser}
				{:else}
					{m.status_online()}
				{/if}
			</span>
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
