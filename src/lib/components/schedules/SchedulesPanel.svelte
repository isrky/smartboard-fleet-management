<!--
  Power schedules, rendered as a tab under /automation. The list, the precedence strip and the
  "which schedule applies" sidebar used to live on their own /schedules page; forms now post to
  the automation route's schedule* actions.
-->
<script lang="ts">
	import {
		CalendarOff,
		ChevronRight,
		Globe,
		Layers,
		Pencil,
		Plus,
		School,
		Search,
		Trash2
	} from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import BoardTile from '$lib/components/BoardTile.svelte';
	import ConfirmDelete from '$lib/components/alerts/ConfirmDelete.svelte';
	import ScheduleDialog from '$lib/components/alerts/ScheduleDialog.svelte';
	import WeekStrip from '$lib/components/alerts/WeekStrip.svelte';
	import { isoDay, tierLabel } from '$lib/components/alerts/labels';
	import type {
		EffectiveScheduleView,
		GroupOption,
		ScheduleBoardOption,
		ScheduleView,
		SchoolOption
	} from '$lib/components/alerts/types';
	import { m } from '$lib/paraglide/messages';
	import { toasts } from '$lib/toast.svelte';

	let {
		schedules,
		boards,
		boardId,
		effective,
		groups,
		schools,
		today,
		manageableSchoolIds,
		canManageGlobal,
		canManage
	}: {
		schedules: ScheduleView[];
		boards: ScheduleBoardOption[];
		boardId: string | null;
		effective: EffectiveScheduleView | null;
		groups: GroupOption[];
		schools: SchoolOption[];
		today: string;
		manageableSchoolIds: string[];
		canManageGlobal: boolean;
		canManage: boolean;
	} = $props();

	let dialog = $state<ScheduleDialog>();
	let confirm = $state<ConfirmDelete>();

	export function openNew() {
		dialog?.open();
	}

	const manageableSchools = $derived(schools.filter((s) => manageableSchoolIds.includes(s.id)));
	const manageableGroups = $derived(
		groups.filter((g) => (g.schoolId ? manageableSchoolIds.includes(g.schoolId) : canManageGlobal))
	);

	const counts = $derived({
		global: schedules.filter((s) => s.tier === 'global').length,
		school: schedules.filter((s) => s.tier === 'school').length,
		group: schedules.filter((s) => s.tier === 'group').length,
		disabled: schedules.filter((s) => !s.enabled).length
	});

	// Most specific first, like the resolution order.
	const tierRank = { group: 0, school: 1, global: 2 } as const;
	const sorted = $derived(
		[...schedules].sort(
			(a, b) =>
				tierRank[a.tier] - tierRank[b.tier] ||
				(a.targetName ?? '').localeCompare(b.targetName ?? '') ||
				new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
		)
	);

	const boardsBySchool = $derived.by(() => {
		const out: Record<string, ScheduleBoardOption[]> = {};
		for (const b of boards) (out[b.schoolName] ??= []).push(b);
		return Object.entries(out);
	});

	function nextHolidays(list: string[]) {
		return list.filter((d) => d >= today).slice(0, 4);
	}

	function lookup(id: string) {
		const q: '' | `?${string}` = id
			? `?tab=schedules&board=${encodeURIComponent(id)}`
			: '?tab=schedules';
		goto(resolve(`/automation${q}`), { keepFocus: true, noScroll: true, replaceState: true });
	}
</script>

{#snippet tierIcon(tier: 'group' | 'school' | 'global')}
	{#if tier === 'group'}
		<Layers class="size-3.5" aria-hidden="true" />
	{:else if tier === 'school'}
		<School class="size-3.5" aria-hidden="true" />
	{:else}
		<Globe class="size-3.5" aria-hidden="true" />
	{/if}
{/snippet}

<!-- Status strip + precedence rule -->
<div class="flex flex-wrap items-stretch border border-base-300">
	<dl class="grid grid-cols-4 gap-px bg-base-300 max-md:w-full md:border-r md:border-base-300">
		{#each [{ label: m.schedules_tier_group(), value: counts.group }, { label: m.schedules_tier_school(), value: counts.school }, { label: m.schedules_tier_global(), value: counts.global }, { label: m.schedules_strip_disabled(), value: counts.disabled }] as s (s.label)}
			<div class="bg-base-100 px-3 py-2">
				<dt class="text-xs text-base-content/70">{s.label}</dt>
				<dd class="font-mono text-xl font-medium tabular-nums">{s.value}</dd>
			</div>
		{/each}
	</dl>
	<div
		class="flex min-w-0 flex-1 flex-col justify-center gap-1 px-3 py-2 max-md:border-t max-md:border-base-300"
	>
		<p class="text-xs text-base-content/70">{m.schedules_precedence_title()}</p>
		<ol class="flex flex-wrap items-center gap-1 text-sm">
			<li class="badge gap-1 badge-outline badge-sm">
				{@render tierIcon('group')}
				{m.schedules_tier_group()}
			</li>
			<li aria-hidden="true"><ChevronRight class="size-3.5 text-base-content/60" /></li>
			<li class="badge gap-1 badge-outline badge-sm">
				{@render tierIcon('school')}
				{m.schedules_tier_school()}
			</li>
			<li aria-hidden="true"><ChevronRight class="size-3.5 text-base-content/60" /></li>
			<li class="badge gap-1 badge-outline badge-sm">
				{@render tierIcon('global')}
				{m.schedules_tier_global()}
			</li>
		</ol>
		<p class="text-xs text-base-content/70">{m.schedules_precedence_body()}</p>
	</div>
</div>

<div class="mt-4 grid gap-4 2xl:grid-cols-[minmax(0,1fr)_22rem]">
	<section class="min-w-0" aria-labelledby="schedules-list">
		<h2 id="schedules-list" class="sr-only">{m.schedules_title()}</h2>
		{#if sorted.length === 0}
			<div class="border border-dashed border-base-300 px-4 py-10 text-center text-sm">
				<CalendarOff class="mx-auto size-6 text-base-content/60" aria-hidden="true" />
				<p class="mt-2 font-medium">{m.schedules_empty()}</p>
				<p class="mt-1 text-base-content/70">{m.schedules_empty_hint()}</p>
				{#if canManage}
					<button class="btn mt-3 btn-primary btn-sm" onclick={() => dialog?.open()}>
						<Plus class="size-4" aria-hidden="true" />
						{m.schedules_new()}
					</button>
				{/if}
			</div>
		{:else}
			<div class="max-w-full overflow-x-auto border border-base-300">
				<table class="table table-sm">
					<thead>
						<tr>
							<th>{m.schedules_col_name()}</th>
							<th>{m.schedules_col_scope()}</th>
							<th>{m.schedules_col_week()}</th>
							<th class="text-end">{m.schedules_col_holidays()}</th>
							<th>{m.schedules_col_status()}</th>
							<th class="text-end"><span class="sr-only">{m.common_actions()}</span></th>
						</tr>
					</thead>
					<tbody>
						{#each sorted as s (s.id)}
							<tr
								class={[
									'hover:bg-base-200',
									(!s.enabled || s.shadowedBy) && 'text-base-content/60'
								]}
							>
								<td class="min-w-40">
									<div class="font-medium text-base-content">{s.name}</div>
									<div class="font-mono text-xs text-base-content/60">{s.schedule.timezone}</div>
								</td>
								<td class="whitespace-nowrap">
									<span class="inline-flex items-center gap-1.5">
										{@render tierIcon(s.tier)}
										{tierLabel[s.tier]()}
									</span>
									{#if s.targetName}<div class="text-xs">{s.targetName}</div>{/if}
								</td>
								<td><WeekStrip schedule={s.schedule} /></td>
								<td class="text-end">
									<span class="font-mono tabular-nums">{s.schedule.holidays.length}</span>
									{#if nextHolidays(s.schedule.holidays)[0]}
										<div class="text-xs whitespace-nowrap">
											{m.schedules_next_holiday({
												date: isoDay(nextHolidays(s.schedule.holidays)[0])
											})}
										</div>
									{/if}
								</td>
								<td class="whitespace-nowrap">
									{#if s.manageable}
										<form
											method="POST"
											action="?/scheduleToggle"
											class="inline-flex items-center gap-2"
											use:enhance={() =>
												async ({ result, update }) => {
													if (result.type === 'success')
														toasts.push('success', m.schedules_pushed());
													else toasts.push('error', m.schedules_error_generic());
													await update();
												}}
										>
											<input type="hidden" name="id" value={s.id} />
											<input type="hidden" name="enabled" value={String(!s.enabled)} />
											<input
												type="checkbox"
												class="toggle toggle-sm"
												checked={s.enabled}
												aria-label={m.schedules_toggle({ name: s.name })}
												onchange={(e) => e.currentTarget.form?.requestSubmit()}
											/>
											<span class="text-xs"
												>{s.enabled ? m.schedules_enabled() : m.schedules_disabled()}</span
											>
										</form>
									{:else}
										<span class="text-xs"
											>{s.enabled ? m.schedules_enabled() : m.schedules_disabled()}</span
										>
									{/if}
									{#if s.shadowedBy}
										<div
											class="tooltip tooltip-left block"
											data-tip={m.schedules_shadowed_tip({ name: s.shadowedBy })}
										>
											<span class="badge badge-soft badge-xs badge-warning"
												>{m.schedules_shadowed()}</span
											>
										</div>
									{/if}
								</td>
								<td class="text-end whitespace-nowrap">
									{#if s.manageable}
										<button class="btn btn-ghost btn-xs" onclick={() => dialog?.open(s)}>
											<Pencil class="size-3.5" aria-hidden="true" />
											{m.common_edit()}
										</button>
										<button
											class="btn btn-square btn-ghost btn-xs"
											aria-label={m.schedules_delete({ name: s.name })}
											onclick={() =>
												confirm?.open(
													s.id,
													m.schedules_delete({ name: s.name }),
													m.schedules_delete_body()
												)}
										>
											<Trash2 class="size-3.5" aria-hidden="true" />
										</button>
									{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			<p class="mt-2 text-xs text-base-content/60">{m.schedules_push_note()}</p>
		{/if}
	</section>

	<aside
		class="flex min-w-0 flex-col gap-3 border border-base-300 p-3"
		aria-labelledby="effective-title"
	>
		<div>
			<h2 id="effective-title" class="text-sm font-semibold">{m.schedules_effective_title()}</h2>
			<p class="text-xs text-base-content/70">{m.schedules_effective_hint()}</p>
		</div>
		<label class="flex flex-col gap-1 text-xs text-base-content/70">
			<span class="inline-flex items-center gap-1"
				><Search class="size-3.5" aria-hidden="true" />{m.schedules_effective_board()}</span
			>
			<select
				class="select w-full select-sm"
				value={boardId ?? ''}
				onchange={(e) => lookup(e.currentTarget.value)}
			>
				<option value="">{m.schedules_effective_pick()}</option>
				{#each boardsBySchool as [schoolName, list] (schoolName)}
					<optgroup label={schoolName}>
						{#each list as b (b.id)}
							<option value={b.id}
								>{b.name}{b.roomName && b.roomName !== b.name ? ` · ${b.roomName}` : ''}</option
							>
						{/each}
					</optgroup>
				{/each}
			</select>
		</label>

		{#if effective}
			{@const e = effective}
			<div class="flex items-start gap-3 border-t border-base-300 pt-3">
				<div class="w-28 shrink-0">
					<BoardTile
						id={e.device.id}
						label={e.device.name}
						sublabel={e.device.roomName}
						status={e.device.status}
					/>
				</div>
				<div class="min-w-0 text-sm">
					<div class="text-xs text-base-content/70">{e.device.schoolName}</div>
					{#if e.groups.length}
						<div class="mt-1 flex flex-wrap gap-1">
							{#each e.groups as g (g.id)}<span class="badge badge-ghost badge-xs">{g.name}</span
								>{/each}
						</div>
					{:else}
						<div class="mt-1 text-xs text-base-content/60">{m.schedules_effective_no_groups()}</div>
					{/if}
				</div>
			</div>

			{#if e.winner}
				<div>
					<p class="text-xs text-base-content/70">{m.schedules_effective_applies()}</p>
					<p class="font-medium">{e.winner.name}</p>
					<p class="mb-2 inline-flex items-center gap-1 text-xs">
						{@render tierIcon(e.winner.tier)}
						{m.schedules_effective_from_tier({ tier: tierLabel[e.winner.tier]() })}
					</p>
					<WeekStrip schedule={e.winner.schedule} />
					<p class="mt-2 text-xs text-base-content/70">
						<span class="font-mono">{e.winner.schedule.timezone}</span> ·
						{m.schedules_effective_holidays({ n: e.winner.schedule.holidays.length })}
					</p>
					{#if nextHolidays(e.winner.schedule.holidays).length}
						<ul class="mt-1 flex flex-wrap gap-1">
							{#each nextHolidays(e.winner.schedule.holidays) as d (d)}
								<li class="badge badge-outline font-mono badge-xs">{isoDay(d)}</li>
							{/each}
						</ul>
					{/if}
				</div>
			{:else}
				<div role="status" class="alert alert-soft text-sm">
					<CalendarOff class="size-4" aria-hidden="true" />
					<span>{m.schedules_effective_none()}</span>
				</div>
			{/if}

			{#if e.shadowed.length}
				<div class="border-t border-base-300 pt-2">
					<p class="text-xs text-base-content/70">{m.schedules_effective_overridden()}</p>
					<ul class="mt-1 text-xs">
						{#each e.shadowed as sh (sh.id)}
							<li class="flex items-center gap-1.5 py-0.5 line-through decoration-base-content/40">
								{@render tierIcon(sh.tier)}
								{sh.name}
							</li>
						{/each}
					</ul>
				</div>
			{/if}
		{:else if boards.length === 0}
			<p class="text-xs text-base-content/60">{m.schedules_effective_no_boards()}</p>
		{/if}
	</aside>
</div>

{#if canManage}
	<ScheduleDialog
		bind:this={dialog}
		action="?/scheduleSave"
		schools={manageableSchools}
		groups={manageableGroups}
		{canManageGlobal}
		{today}
	/>
	<ConfirmDelete bind:this={confirm} action="?/scheduleDelete" done={m.schedules_deleted()} />
{/if}
