<!--
  Power schedule editor: scope, timezone, Monday-first weekly grid of on/off times, holidays.
  The grid is converted to a PowerSchedule JSON payload which the server validates with zod.
-->
<script lang="ts">
	import { CopyCheck, Save, TriangleAlert } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { m } from '$lib/paraglide/messages';
	import { toasts } from '$lib/toast.svelte';
	import HolidayEditor from './HolidayEditor.svelte';
	import { weekdayLong } from './labels';
	import {
		defaultGrid,
		gridFromSchedule,
		gridProblems,
		scheduleFromGrid,
		type DayRow
	} from './schedule';
	import type { GroupOption, ScheduleView, SchoolOption } from './types';

	let {
		schools,
		groups,
		canManageGlobal,
		today,
		action = '?/save'
	}: {
		/** Schools the user may target. */
		schools: SchoolOption[];
		/** Groups the user may target. */
		groups: GroupOption[];
		canManageGlobal: boolean;
		today: string;
		/** Form action URL; the dialog is reused under the automation route's schedule action. */
		action?: string;
	} = $props();

	const uid = $props.id();
	const timezones = ['Europe/Istanbul', 'Europe/Nicosia', 'UTC'];

	let dialog = $state<HTMLDialogElement>();
	let id = $state<string | null>(null);
	let name = $state('');
	let scope = $state<'global' | 'school' | 'group'>('school');
	let schoolId = $state('');
	let groupId = $state('');
	let timezone = $state('Europe/Istanbul');
	let enabled = $state(true);
	let grid = $state<DayRow[]>(defaultGrid());
	let holidays = $state<string[]>([]);
	let errors = $state<Record<string, string>>({});
	let busy = $state(false);

	const problems = $derived(gridProblems(grid));
	const problemOf = $derived(new Map(problems.map((p) => [p.weekday, p.problem])));
	const payload = $derived(JSON.stringify(scheduleFromGrid(grid, { timezone, holidays, enabled })));

	export function open(s?: ScheduleView) {
		errors = {};
		id = s?.id ?? null;
		name = s?.name ?? '';
		scope = s?.tier ?? (canManageGlobal ? 'global' : 'school');
		schoolId = s?.schoolId ?? schools[0]?.id ?? '';
		groupId = s?.groupId ?? groups[0]?.id ?? '';
		timezone = s?.schedule.timezone ?? 'Europe/Istanbul';
		enabled = s?.enabled ?? true;
		grid = gridFromSchedule(s?.schedule);
		holidays = [...(s?.schedule.holidays ?? [])];
		dialog?.showModal();
	}

	/** Copy Monday's times to the other weekdays (Tue–Fri). */
	function copyMonday() {
		const mon = grid.find((r) => r.weekday === 1);
		if (!mon) return;
		grid = grid.map((r) => (r.weekday >= 2 && r.weekday <= 5 ? { ...mon, weekday: r.weekday } : r));
	}

	function problemText(p: string | undefined) {
		if (p === 'missing') return m.schedules_grid_missing();
		if (p === 'order') return m.schedules_grid_order();
		if (p === 'format') return m.schedules_grid_format();
		return '';
	}
</script>

<dialog bind:this={dialog} class="modal modal-bottom sm:modal-middle" aria-labelledby="{uid}-title">
	<div class="modal-box w-full max-w-5xl">
		<h3 id="{uid}-title" class="text-base font-semibold">
			{id ? m.schedules_edit_title() : m.schedules_new_title()}
		</h3>

		<form
			method="POST"
			{action}
			class="mt-3"
			use:enhance={({ cancel }) => {
				if (problems.length) {
					toasts.push('error', m.schedules_grid_fix());
					cancel();
					return;
				}
				busy = true;
				return async ({ result, update }) => {
					busy = false;
					if (result.type === 'success') {
						toasts.push('success', id ? m.schedules_saved() : m.schedules_created());
						dialog?.close();
						await update();
					} else if (result.type === 'failure') {
						const e = result.data?.errors;
						errors = e && typeof e === 'object' ? (e as Record<string, string>) : {};
						toasts.push('error', m.schedules_form_invalid());
					} else if (result.type === 'error') {
						toasts.push('error', m.schedules_error_generic());
					} else await update();
				};
			}}
		>
			{#if id}<input type="hidden" name="id" value={id} />{/if}
			<input type="hidden" name="schedule" value={payload} />

			<div class="grid gap-x-4 sm:grid-cols-2 lg:grid-cols-4">
				<fieldset class="fieldset lg:col-span-2">
					<label class="label" for="{uid}-name">{m.schedules_name()}</label>
					<input
						id="{uid}-name"
						name="name"
						class={['input w-full input-sm', errors.name && 'input-error']}
						required
						maxlength="120"
						placeholder={m.schedules_name_placeholder()}
						bind:value={name}
					/>
				</fieldset>
				<fieldset class="fieldset">
					<label class="label" for="{uid}-tz">{m.schedules_timezone()}</label>
					<input
						id="{uid}-tz"
						name="timezone"
						list="{uid}-tzs"
						class={['input w-full font-mono input-sm', errors.timezone && 'input-error']}
						required
						bind:value={timezone}
					/>
					<datalist id="{uid}-tzs">
						{#each timezones as tz (tz)}<option value={tz}></option>{/each}
					</datalist>
					{#if errors.timezone}<p class="label text-error">{m.schedules_timezone_error()}</p>{/if}
				</fieldset>
				<fieldset class="fieldset">
					<span class="label">{m.schedules_status()}</span>
					<label class="label cursor-pointer text-base-content">
						<input type="checkbox" class="toggle toggle-sm" name="enabled" bind:checked={enabled} />
						{enabled ? m.schedules_enabled() : m.schedules_disabled()}
					</label>
				</fieldset>

				<fieldset class="fieldset sm:col-span-2 lg:col-span-4">
					<legend class="fieldset-legend">{m.schedules_scope()}</legend>
					<div class="flex flex-wrap items-center gap-2">
						<div class="join">
							<input
								class="btn join-item btn-sm"
								type="radio"
								name="scope"
								value="global"
								aria-label={m.schedules_tier_global()}
								disabled={!canManageGlobal}
								bind:group={scope}
							/>
							<input
								class="btn join-item btn-sm"
								type="radio"
								name="scope"
								value="school"
								aria-label={m.schedules_tier_school()}
								disabled={schools.length === 0}
								bind:group={scope}
							/>
							<input
								class="btn join-item btn-sm"
								type="radio"
								name="scope"
								value="group"
								aria-label={m.schedules_tier_group()}
								disabled={groups.length === 0}
								bind:group={scope}
							/>
						</div>
						{#if scope === 'school'}
							<select
								name="schoolId"
								class={['select w-64 select-sm', errors.schoolId && 'select-error']}
								aria-label={m.schedules_tier_school()}
								bind:value={schoolId}
							>
								{#each schools as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
							</select>
						{:else if scope === 'group'}
							<select
								name="groupId"
								class={['select w-64 select-sm', errors.groupId && 'select-error']}
								aria-label={m.schedules_tier_group()}
								bind:value={groupId}
							>
								{#each groups as g (g.id)}
									<option value={g.id}>{g.name}{g.schoolName ? ` · ${g.schoolName}` : ''}</option>
								{/each}
							</select>
						{/if}
					</div>
					<p class="label text-wrap">{m.schedules_scope_hint()}</p>
				</fieldset>
			</div>

			<section class="mt-3">
				<div class="flex flex-wrap items-center justify-between gap-2">
					<h4 class="text-sm font-semibold">{m.schedules_week()}</h4>
					<button type="button" class="btn btn-ghost btn-xs" onclick={copyMonday}>
						<CopyCheck class="size-3.5" aria-hidden="true" />
						{m.schedules_copy_monday()}
					</button>
				</div>
				<div class="mt-1 max-w-full overflow-x-auto border border-base-300">
					<table class="table table-sm">
						<thead>
							<tr>
								<th>{m.schedules_col_day()}</th>
								<th>{m.schedules_col_closed()}</th>
								<th>{m.schedules_col_on()}</th>
								<th>{m.schedules_col_off()}</th>
								<th class="w-full"><span class="sr-only">{m.schedules_col_note()}</span></th>
							</tr>
						</thead>
						<tbody>
							{#each grid as row, i (row.weekday)}
								<tr class={[row.closed && 'bg-base-200']}>
									<th class="font-medium whitespace-nowrap">{weekdayLong[row.weekday]()}</th>
									<td>
										<input
											type="checkbox"
											class="checkbox checkbox-sm"
											aria-label={m.schedules_closed_day({ day: weekdayLong[row.weekday]() })}
											bind:checked={grid[i].closed}
										/>
									</td>
									<td>
										<input
											type="time"
											class={[
												'input w-28 font-mono tabular-nums input-sm',
												problemOf.get(row.weekday) && 'input-error'
											]}
											aria-label={m.schedules_on_for({ day: weekdayLong[row.weekday]() })}
											disabled={row.closed}
											bind:value={grid[i].on}
										/>
									</td>
									<td>
										<input
											type="time"
											class={[
												'input w-28 font-mono tabular-nums input-sm',
												problemOf.get(row.weekday) && 'input-error'
											]}
											aria-label={m.schedules_off_for({ day: weekdayLong[row.weekday]() })}
											disabled={row.closed}
											bind:value={grid[i].off}
										/>
									</td>
									<td class="text-xs">
										{#if problemOf.get(row.weekday)}
											<span class="inline-flex items-center gap-1 text-error">
												<TriangleAlert class="size-3.5" aria-hidden="true" />
												{problemText(problemOf.get(row.weekday))}
											</span>
										{:else if row.closed}
											<span class="text-base-content/70">{m.schedules_closed_note()}</span>
										{:else if !row.on}
											<span class="text-base-content/70">{m.schedules_off_only_note()}</span>
										{:else if !row.off}
											<span class="text-base-content/70">{m.schedules_on_only_note()}</span>
										{/if}
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
				<p class="mt-1 text-xs text-base-content/70">{m.schedules_week_hint()}</p>
				{#if errors.days}<p class="mt-1 text-xs text-error">{m.schedules_grid_fix()}</p>{/if}
			</section>

			<section class="mt-4">
				<h4 class="mb-1 text-sm font-semibold">{m.schedules_holidays()}</h4>
				<HolidayEditor bind:holidays {today} />
				{#if errors.holidays}<p class="mt-1 text-xs text-error">
						{m.schedules_form_invalid()}
					</p>{/if}
			</section>

			<div class="modal-action">
				<button type="button" class="btn btn-sm" onclick={() => dialog?.close()}
					>{m.common_cancel()}</button
				>
				<button class="btn btn-primary btn-sm" disabled={busy}>
					{#if busy}<span class="loading loading-xs loading-spinner"></span>{:else}<Save
							class="size-4"
							aria-hidden="true"
						/>{/if}
					{m.common_save()}
				</button>
			</div>
		</form>
	</div>
	<form method="dialog" class="modal-backdrop"><button>{m.common_close()}</button></form>
</dialog>
