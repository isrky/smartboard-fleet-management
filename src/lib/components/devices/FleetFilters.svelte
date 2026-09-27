<!-- Filter toolbar for the fleet table. Every change becomes a URL (see filters.ts). -->
<script lang="ts">
	import { Search, X } from '@lucide/svelte';
	import { m } from '$lib/paraglide/messages';
	import {
		activeFilterCount,
		defaultFilters,
		withFilters,
		type DeviceFilters,
		type StatusFilter
	} from './filters';

	type Options = {
		rooms: { id: string; name: string; block: string | null; schoolName: string }[];
		groups: { id: string; name: string }[];
		etapVersions: string[];
		agentVersions: string[];
	};

	let {
		filters,
		schoolId,
		schools,
		options,
		onapply
	}: {
		filters: DeviceFilters;
		schoolId: string | null;
		schools: { id: string; name: string }[];
		options: Options;
		onapply: (next: DeviceFilters) => void;
	} = $props();

	let q = $derived(filters.q);
	let timer: ReturnType<typeof setTimeout> | undefined;

	function apply(patch: Partial<DeviceFilters>) {
		onapply(withFilters(filters, patch));
	}

	function onSearchInput(e: Event) {
		q = (e.currentTarget as HTMLInputElement).value;
		clearTimeout(timer);
		timer = setTimeout(() => {
			if (q.trim() !== filters.q) apply({ q: q.trim() });
		}, 350);
	}

	function onSearchSubmit(e: SubmitEvent) {
		e.preventDefault();
		clearTimeout(timer);
		apply({ q: q.trim() });
	}

	function val(e: Event) {
		return (e.currentTarget as HTMLSelectElement).value;
	}

	const statusLabel: Record<StatusFilter, () => string> = {
		online: m.status_online,
		offline: m.status_offline,
		revoked: m.devices_status_revoked
	};

	const roomName = $derived(options.rooms.find((r) => r.id === filters.room)?.name);
	const groupName = $derived(options.groups.find((g) => g.id === filters.group)?.name);
	const narrowing = $derived(activeFilterCount(filters));
</script>

<div class="flex flex-col gap-2">
	<div class="flex flex-wrap items-end gap-2">
		<form class="w-full sm:w-72" role="search" onsubmit={onSearchSubmit}>
			<label class="input w-full input-sm">
				<Search class="size-4 opacity-60" aria-hidden="true" />
				<span class="sr-only">{m.devices_search_label()}</span>
				<input
					type="search"
					class="grow"
					placeholder={m.devices_search_placeholder()}
					value={q}
					oninput={onSearchInput}
				/>
			</label>
		</form>

		{#if schools.length > 1}
			<label class="flex flex-col gap-0.5 text-xs text-base-content/70">
				{m.devices_filter_school()}
				<select
					class="select w-full select-sm sm:w-48"
					value={schoolId ?? 'all'}
					onchange={(e) => {
						const v = val(e);
						apply({ school: v === 'all' ? null : v, room: null, group: null });
					}}
				>
					<option value="all">{m.shell_all_schools()}</option>
					{#each schools as s (s.id)}
						<option value={s.id}>{s.name}</option>
					{/each}
				</select>
			</label>
		{/if}

		<label class="flex flex-col gap-0.5 text-xs text-base-content/70">
			{m.devices_filter_room()}
			<select
				class="select w-full select-sm sm:w-44"
				value={filters.room ?? ''}
				onchange={(e) => apply({ room: val(e) || null })}
			>
				<option value="">{m.common_all()}</option>
				{#each options.rooms as r (r.id)}
					<option value={r.id}
						>{schoolId ? '' : `${r.schoolName} — `}{r.block ? `${r.block} · ` : ''}{r.name}</option
					>
				{/each}
			</select>
		</label>

		{#if options.groups.length > 0}
			<label class="flex flex-col gap-0.5 text-xs text-base-content/70">
				{m.devices_filter_group()}
				<select
					class="select w-full select-sm sm:w-40"
					value={filters.group ?? ''}
					onchange={(e) => apply({ group: val(e) || null })}
				>
					<option value="">{m.common_all()}</option>
					{#each options.groups as g (g.id)}
						<option value={g.id}>{g.name}</option>
					{/each}
				</select>
			</label>
		{/if}

		<label class="flex flex-col gap-0.5 text-xs text-base-content/70">
			{m.devices_filter_status()}
			<select
				class="select w-full select-sm sm:w-36"
				value={filters.status ?? ''}
				onchange={(e) => apply({ status: (val(e) || null) as StatusFilter | null })}
			>
				<option value="">{m.common_all()}</option>
				<option value="online">{m.status_online()}</option>
				<option value="offline">{m.status_offline()}</option>
				<option value="revoked">{m.devices_status_revoked()}</option>
			</select>
		</label>

		<label class="flex flex-col gap-0.5 text-xs text-base-content/70">
			{m.devices_filter_etap()}
			<select
				class="select w-full font-mono select-sm sm:w-28"
				value={filters.etap ?? ''}
				onchange={(e) => apply({ etap: val(e) || null })}
			>
				<option value="">{m.common_all()}</option>
				{#each options.etapVersions as v (v)}
					<option value={v}>{v}</option>
				{/each}
			</select>
		</label>

		<label class="flex flex-col gap-0.5 text-xs text-base-content/70">
			{m.devices_filter_agent()}
			<select
				class="select w-full font-mono select-sm sm:w-28"
				value={filters.agent ?? ''}
				onchange={(e) => apply({ agent: val(e) || null })}
			>
				<option value="">{m.common_all()}</option>
				{#each options.agentVersions as v (v)}
					<option value={v}>{v}</option>
				{/each}
			</select>
		</label>

		<label class="label h-8 cursor-pointer text-sm text-base-content">
			<input
				type="checkbox"
				class="toggle toggle-sm"
				checked={filters.updates}
				onchange={(e) => apply({ updates: (e.currentTarget as HTMLInputElement).checked })}
			/>
			{m.devices_filter_updates()}
		</label>
	</div>

	{#if narrowing > 0}
		<div class="flex flex-wrap items-center gap-1.5" aria-label={m.devices_active_filters()}>
			{#snippet chip(text: string, patch: Partial<DeviceFilters>)}
				<button type="button" class="badge gap-1 badge-soft badge-sm" onclick={() => apply(patch)}>
					{text}
					<X class="size-3" aria-hidden="true" />
					<span class="sr-only">{m.devices_remove_filter()}</span>
				</button>
			{/snippet}
			{#if filters.q}{@render chip(`“${filters.q}”`, { q: '' })}{/if}
			{#if filters.room}{@render chip(`${m.devices_filter_room()}: ${roomName ?? '—'}`, {
					room: null
				})}{/if}
			{#if filters.group}{@render chip(`${m.devices_filter_group()}: ${groupName ?? '—'}`, {
					group: null
				})}{/if}
			{#if filters.status}{@render chip(statusLabel[filters.status](), { status: null })}{/if}
			{#if filters.etap}{@render chip(`ETAP ${filters.etap}`, { etap: null })}{/if}
			{#if filters.agent}{@render chip(`${m.devices_filter_agent()} ${filters.agent}`, {
					agent: null
				})}{/if}
			{#if filters.updates}{@render chip(m.devices_filter_updates(), { updates: false })}{/if}
			<button
				type="button"
				class="btn btn-ghost btn-xs"
				onclick={() =>
					onapply({
						...defaultFilters,
						school: filters.school,
						sort: filters.sort,
						dir: filters.dir
					})}
			>
				{m.common_clear_filters()}
			</button>
		</div>
	{/if}
</div>
