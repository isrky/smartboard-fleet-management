<!--
  Multi-select of a school's boards, grouped the way IT staff think (block · floor · room).
  Emits one `name` checkbox per selected board, so it can sit inside any form action.
-->
<script lang="ts">
	import { Search } from '@lucide/svelte';
	import { m } from '$lib/paraglide/messages';
	import { blockLabel, floorLabel, naturalCompare, type BoardRow, type RoomRow } from './model';

	let {
		boards,
		rooms,
		selected = $bindable([]),
		name = 'deviceId',
		legend
	}: {
		boards: BoardRow[];
		rooms: RoomRow[];
		selected?: string[];
		name?: string;
		legend: string;
	} = $props();

	const uid = $props.id();
	let filter = $state('');

	const sections = $derived.by(() => {
		const q = filter.trim().toLocaleLowerCase('tr');
		const byRoom: Record<string, BoardRow[]> = {};
		for (const b of boards) {
			const r = rooms.find((x) => x.id === b.roomId);
			const hay = `${b.name} ${b.hostname} ${r?.name ?? ''} ${r?.block ?? ''}`.toLocaleLowerCase(
				'tr'
			);
			if (q && !hay.includes(q)) continue;
			(byRoom[r ? r.id : ''] ??= []).push(b);
		}
		const list = Object.entries(byRoom).map(([roomId, list]) => {
			const r = rooms.find((x) => x.id === roomId) ?? null;
			return {
				key: roomId || 'none',
				title: r ? r.name : m.schools_unassigned_title(),
				meta: r ? `${blockLabel(r.block)} · ${floorLabel(r.floor)}` : '',
				sort: r ? `${r.block ?? '~'}|${String(r.floor ?? 99).padStart(3, '0')}|${r.name}` : '~~~',
				boards: list
			};
		});
		return list.sort((a, b) => naturalCompare(a.sort, b.sort));
	});

	function toggleAll(ids: string[], on: boolean) {
		const rest = selected.filter((id) => !ids.includes(id));
		selected = on ? [...rest, ...ids] : rest;
	}
</script>

<fieldset class="fieldset gap-2">
	<legend class="fieldset-legend">
		{legend}
		<span class="font-mono font-normal text-base-content/60 tabular-nums">
			{m.schools_picker_selected({ n: selected.length, total: boards.length })}
		</span>
	</legend>
	<label class="input w-full input-sm">
		<Search class="size-4 opacity-60" aria-hidden="true" />
		<span class="sr-only">{m.schools_picker_filter()}</span>
		<input
			type="search"
			bind:value={filter}
			placeholder={m.schools_picker_filter()}
			autocomplete="off"
		/>
	</label>

	<!-- Hidden inputs carry the selection, so boards hidden by the filter stay selected. -->
	{#each selected as id (id)}<input type="hidden" {name} value={id} />{/each}

	<div class="max-h-72 overflow-y-auto rounded-box border border-base-300">
		{#each sections as section (section.key)}
			{@const ids = section.boards.map((b) => b.id)}
			{@const n = ids.filter((id) => selected.includes(id)).length}
			<div class="border-b border-base-300 last:border-b-0">
				<label
					class="sticky top-0 z-1 flex cursor-pointer items-center gap-2 bg-base-200 px-2 py-1 text-xs font-medium"
				>
					<input
						type="checkbox"
						class="checkbox checkbox-xs"
						checked={n === ids.length}
						indeterminate={n > 0 && n < ids.length}
						onchange={(e) => toggleAll(ids, e.currentTarget.checked)}
						aria-label={m.schools_picker_all_in({ room: section.title })}
					/>
					<span>{section.title}</span>
					{#if section.meta}<span class="font-normal text-base-content/60">{section.meta}</span
						>{/if}
					<span class="ms-auto font-mono font-normal text-base-content/60 tabular-nums"
						>{n}/{ids.length}</span
					>
				</label>
				<ul class="grid gap-x-3 px-2 py-1 sm:grid-cols-2">
					{#each section.boards as b (b.id)}
						<li>
							<label
								class="flex cursor-pointer items-center gap-2 py-0.5 text-sm"
								for="{uid}-{b.id}"
							>
								<input
									id="{uid}-{b.id}"
									type="checkbox"
									class="checkbox checkbox-xs"
									value={b.id}
									bind:group={selected}
								/>
								<span class="truncate">{b.name}</span>
								<span class="truncate font-mono text-xs text-base-content/60">{b.hostname}</span>
							</label>
						</li>
					{/each}
				</ul>
			</div>
		{:else}
			<p class="p-3 text-sm text-base-content/70">
				{boards.length === 0
					? m.schools_picker_no_boards()
					: m.schools_picker_no_match({ q: filter })}
			</p>
		{/each}
	</div>
</fieldset>
