<!-- One classroom in the building grid: its name, its board(s) as BoardTiles, and room actions. -->
<script lang="ts">
	import { ArrowRightLeft, Ellipsis, Pencil, Send, Trash2 } from '@lucide/svelte';
	import BoardTile from '$lib/components/BoardTile.svelte';
	import { m } from '$lib/paraglide/messages';
	import type { BoardRow, RoomRow } from './model';

	let {
		room,
		boards,
		highlight = null,
		canManage,
		canCommand,
		live = false,
		oncommand,
		onedit,
		ondelete,
		onassign
	}: {
		room: RoomRow;
		boards: BoardRow[];
		/** When a group is highlighted: ids of its members (others are dimmed). */
		highlight?: Set<string> | null;
		canManage: boolean;
		canCommand: boolean;
		/** Refresh the board pictures twice a second instead of once a minute. */
		live?: boolean;
		oncommand: (room: RoomRow) => void;
		onedit: (room: RoomRow) => void;
		ondelete: (room: RoomRow) => void;
		onassign: (room: RoomRow) => void;
	} = $props();

	let menu = $state<HTMLElement>();
	const menuId = $derived(`room-menu-${room.id}`);
	const anchor = $derived(`--room-${room.id}`);
	const online = $derived(boards.filter((b) => b.status === 'online').length);

	function run(fn: (r: RoomRow) => void) {
		menu?.hidePopover();
		fn(room);
	}
</script>

<article class="flex min-w-0 flex-col gap-1 bg-base-100 p-2" aria-labelledby="{menuId}-title">
	<header class="flex items-center gap-1">
		<h4 id="{menuId}-title" class="min-w-0 truncate text-sm font-semibold">{room.name}</h4>
		<span
			class="font-mono text-xs text-base-content/60 tabular-nums"
			title={m.schools_room_online_title()}
		>
			{online}/{boards.length}
		</span>
		{#if canManage || canCommand}
			<button
				class="btn ms-auto btn-square btn-ghost btn-xs"
				popovertarget={menuId}
				style="anchor-name:{anchor}"
				aria-label={m.schools_room_actions({ room: room.name })}
			>
				<Ellipsis class="size-4" aria-hidden="true" />
			</button>
			<ul
				bind:this={menu}
				class="menu dropdown dropdown-end z-10 w-56 rounded-box border border-base-300 bg-base-100 p-1 text-sm shadow-sm"
				popover
				id={menuId}
				style="position-anchor:{anchor}"
			>
				{#if canCommand}
					<li>
						<button disabled={boards.length === 0} onclick={() => run(oncommand)}>
							<Send class="size-4" aria-hidden="true" />{m.schools_room_command()}
						</button>
					</li>
				{/if}
				{#if canManage}
					<li>
						<button onclick={() => run(onassign)}>
							<ArrowRightLeft class="size-4" aria-hidden="true" />{m.schools_room_assign()}
						</button>
					</li>
					<li>
						<button onclick={() => run(onedit)}>
							<Pencil class="size-4" aria-hidden="true" />{m.schools_room_edit()}
						</button>
					</li>
					<li>
						<button class="text-error" onclick={() => run(ondelete)}>
							<Trash2 class="size-4" aria-hidden="true" />{m.schools_room_delete()}
						</button>
					</li>
				{/if}
			</ul>
		{/if}
	</header>

	{#if boards.length}
		<div class="grid grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-1">
			{#each boards as b (b.id)}
				<div class={['transition-opacity', highlight && !highlight.has(b.id) && 'opacity-30']}>
					<BoardTile
						id={b.id}
						label={room.name}
						sublabel={b.name === b.hostname ? b.hostname : `${b.name} · ${b.hostname}`}
						status={b.status}
						screenOn={b.screenOn}
						activeUser={b.activeUser}
						alerts={b.alerts}
						thumb={canCommand}
						{live}
					/>
				</div>
			{/each}
		</div>
	{:else}
		<div
			class="grid min-h-16 place-items-center rounded-sm border border-dashed border-base-300 px-2 text-center text-xs text-base-content/60"
		>
			{#if canManage}
				<button class="btn btn-ghost btn-xs" onclick={() => onassign(room)}>
					<ArrowRightLeft class="size-3.5" aria-hidden="true" />{m.schools_room_assign()}
				</button>
			{:else}
				{m.schools_room_empty()}
			{/if}
		</div>
	{/if}
</article>
