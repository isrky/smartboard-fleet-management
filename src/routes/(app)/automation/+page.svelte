<script lang="ts">
	import { CalendarClock, Pencil, Play, Plus, Repeat, Trash2 } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import ConfirmDelete from '$lib/components/alerts/ConfirmDelete.svelte';
	import { weekdayLong } from '$lib/components/alerts/labels';
	import AutomationDialog from '$lib/components/automation/AutomationDialog.svelte';
	import SchedulesPanel from '$lib/components/schedules/SchedulesPanel.svelte';
	import { dateTime, relativeTime } from '$lib/format';
	import { commandKindLabel, label } from '$lib/labels';
	import { m } from '$lib/paraglide/messages';
	import { toasts } from '$lib/toast.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	type Row = (typeof data.automations)[number];

	let dialog = $state<ReturnType<typeof AutomationDialog>>();
	let confirm = $state<ReturnType<typeof ConfirmDelete>>();
	let schedulesPanel = $state<SchedulesPanel>();

	function tabHref(id: 'automations' | 'schedules'): '/automation' | '/automation?tab=schedules' {
		return id === 'automations' ? '/automation' : '/automation?tab=schedules';
	}

	const tabs = $derived([
		{
			id: 'automations',
			label: m.automation_tab_commands(),
			count: data.automations.length,
			icon: Repeat
		},
		{
			id: 'schedules',
			label: m.automation_tab_schedules(),
			count: data.schedules.length,
			icon: CalendarClock
		}
	] as const);

	const counts = $derived({
		total: data.automations.length,
		enabled: data.automations.filter((a) => a.enabled).length,
		disabled: data.automations.filter((a) => !a.enabled).length,
		failing: data.automations.filter((a) => a.lastError).length
	});

	function scheduleLabel(row: Row) {
		if (row.frequency === 'daily') return m.automation_schedule_daily({ time: row.time });
		if (row.frequency === 'weekly')
			return m.automation_schedule_weekly({
				day: weekdayLong[row.weekday ?? 1](),
				time: row.time
			});
		return m.automation_schedule_monthly({ day: row.dayOfMonth ?? 1, time: row.time });
	}

	function targetLabel(row: Row) {
		if (row.targetKind === 'all') return m.automation_target_all();
		return row.targetName ?? '—';
	}
</script>

<svelte:head><title>{m.automation_title()} · {m.app_name()}</title></svelte:head>

<div class="flex flex-col gap-4">
	<PageHeader title={m.automation_title()} subtitle={m.automation_subtitle()}>
		{#snippet actions()}
			{#if data.canManage}
				{#if data.tab === 'schedules'}
					<button class="btn btn-primary btn-sm" onclick={() => schedulesPanel?.openNew()}>
						<Plus class="size-4" aria-hidden="true" />
						{m.schedules_new()}
					</button>
				{:else}
					<button class="btn btn-primary btn-sm" onclick={() => dialog?.open()}>
						<Plus class="size-4" aria-hidden="true" />
						{m.automation_new()}
					</button>
				{/if}
			{/if}
		{/snippet}
	</PageHeader>

	<div role="tablist" class="tabs tabs-border" aria-label={m.automation_title()}>
		{#each tabs as t (t.id)}
			<a
				role="tab"
				href={resolve(tabHref(t.id))}
				class={['tab gap-1.5', data.tab === t.id && 'tab-active']}
				aria-selected={data.tab === t.id}
			>
				<t.icon class="size-4" aria-hidden="true" />
				{t.label}
				<span class="badge badge-ghost font-mono badge-xs tabular-nums">{t.count}</span>
			</a>
		{/each}
	</div>

	{#if data.tab === 'schedules'}
		<SchedulesPanel
			schedules={data.schedules}
			boards={data.boards}
			boardId={data.boardId}
			effective={data.effective}
			groups={data.groups}
			schools={data.schools}
			today={data.today}
			manageableSchoolIds={data.manageableSchoolIds}
			canManageGlobal={data.canManageGlobal}
			canManage={data.canManage}
			bind:this={schedulesPanel}
		/>
	{:else}
		<div class="stats w-full stats-vertical rounded-box border border-base-300 sm:stats-horizontal">
			<div class="stat py-2">
				<div class="stat-title">{m.automation_strip_total()}</div>
				<div class="stat-value font-mono text-2xl tabular-nums">{counts.total}</div>
			</div>
			<div class="stat py-2">
				<div class="stat-title">{m.automation_strip_enabled()}</div>
				<div class="stat-value font-mono text-2xl tabular-nums">{counts.enabled}</div>
			</div>
			<div class="stat py-2">
				<div class="stat-title">{m.automation_strip_disabled()}</div>
				<div class="stat-value font-mono text-2xl tabular-nums">{counts.disabled}</div>
			</div>
			<div class="stat py-2">
				<div class="stat-title">{m.automation_strip_failing()}</div>
				<div class="stat-value font-mono text-2xl tabular-nums">{counts.failing}</div>
			</div>
		</div>

		{#if data.automations.length === 0}
			<section
				class="flex flex-col items-start gap-3 rounded-box border border-dashed border-base-300 p-6"
				aria-labelledby="automation-empty"
			>
				<Repeat class="size-6 text-base-content/60" aria-hidden="true" />
				<div>
					<h2 id="automation-empty" class="font-semibold">{m.automation_empty_title()}</h2>
					<p class="max-w-prose text-sm text-base-content/70">{m.automation_empty_body()}</p>
				</div>
				{#if data.canManage}
					<button class="btn btn-primary btn-sm" onclick={() => dialog?.open()}>
						<Plus class="size-4" aria-hidden="true" />
						{m.automation_new()}
					</button>
				{/if}
			</section>
		{:else}
			<div class="max-w-full overflow-x-auto rounded-box border border-base-300">
				<table class="table table-sm">
					<thead>
						<tr>
							<th>{m.automation_col_name()}</th>
							<th>{m.automation_col_command()}</th>
							<th class="max-md:hidden">{m.automation_col_target()}</th>
							<th>{m.automation_col_schedule()}</th>
							<th class="max-lg:hidden">{m.automation_col_next()}</th>
							<th class="max-xl:hidden">{m.automation_col_last()}</th>
							<th><span class="sr-only">{m.common_actions()}</span></th>
						</tr>
					</thead>
					<tbody>
						{#each data.automations as row (row.id)}
							<tr class={['hover:bg-base-200/60', !row.enabled && 'text-base-content/60']}>
								<td class="min-w-44">
									<div class="font-medium text-base-content">{row.name}</div>
									<div class="text-xs text-base-content/60">{row.timezone}</div>
								</td>
								<td
									><span class="badge badge-ghost badge-sm"
										>{label(commandKindLabel, row.kind)}</span
									></td
								>
								<td class="max-md:hidden">
									<span class="badge badge-outline badge-sm">{targetLabel(row)}</span>
								</td>
								<td class="whitespace-nowrap">
									<span class="inline-flex items-center gap-1.5">
										<CalendarClock class="size-3.5 text-base-content/60" aria-hidden="true" />
										{scheduleLabel(row)}
									</span>
								</td>
								<td class="font-mono text-xs whitespace-nowrap tabular-nums max-lg:hidden">
									{#if row.enabled}
										<span title={dateTime(row.nextRunAt)}>{dateTime(row.nextRunAt)}</span>
									{:else}
										—
									{/if}
								</td>
								<td class="max-xl:hidden">
									{#if row.lastRunAt}
										<div class="text-xs whitespace-nowrap" title={dateTime(row.lastRunAt)}>
											{relativeTime(row.lastRunAt)}
										</div>
										{#if row.lastJobId}
											<a class="link text-xs" href={resolve(`/jobs/${row.lastJobId}`)}
												>{m.automation_open_last_run()}</a
											>
										{/if}
										{#if row.lastError}
											<div class="max-w-48 truncate text-xs text-error" title={row.lastError}>
												{row.lastError}
											</div>
										{/if}
									{:else}
										<span class="text-xs text-base-content/50">{m.automation_never_run()}</span>
									{/if}
								</td>
								<td class="text-right whitespace-nowrap">
									{#if row.manageable}
										<form
											method="POST"
											action="?/toggle"
											class="inline-flex items-center"
											use:enhance={() =>
												async ({ result, update }) => {
													if (result.type === 'success')
														toasts.push('success', m.automation_toggled());
													else toasts.push('error', m.automation_error_generic());
													await update({ reset: false });
												}}
										>
											<input type="hidden" name="id" value={row.id} />
											<input type="hidden" name="enabled" value={String(!row.enabled)} />
											<input
												type="checkbox"
												class="toggle toggle-sm"
												checked={row.enabled}
												aria-label={m.automation_toggle({ name: row.name })}
												onchange={(e) => e.currentTarget.form?.requestSubmit()}
											/>
										</form>
										<form
											method="POST"
											action="?/run"
											class="inline-flex"
											use:enhance={() =>
												async ({ result, update }) => {
													if (result.type === 'success')
														toasts.push('success', m.automation_run_started());
													else toasts.push('error', m.automation_run_failed());
													await update({ reset: false });
												}}
										>
											<input type="hidden" name="id" value={row.id} />
											<button class="btn btn-ghost btn-xs" title={m.automation_run_now()}>
												<Play class="size-3.5" aria-hidden="true" />
											</button>
										</form>
										<button
											class="btn btn-ghost btn-xs"
											onclick={() => dialog?.open(row)}
											aria-label={m.automation_edit({ name: row.name })}
										>
											<Pencil class="size-3.5" aria-hidden="true" />
										</button>
										<button
											class="btn btn-square btn-ghost btn-xs"
											aria-label={m.automation_delete({ name: row.name })}
											onclick={() =>
												confirm?.open(
													row.id,
													m.automation_delete({ name: row.name }),
													m.automation_delete_body()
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
			<p class="text-xs text-base-content/60">{m.automation_footnote()}</p>
		{/if}
	{/if}
</div>

{#if data.canManage && data.tab === 'automations'}
	<AutomationDialog
		bind:this={dialog}
		schools={data.targets.schools.filter((s) => data.manageableSchoolIds.includes(s.id))}
		groups={data.targets.groups.filter((g) =>
			g.schoolId ? data.manageableSchoolIds.includes(g.schoolId) : data.canManageGlobal
		)}
		canManageGlobal={data.canManageGlobal}
		kinds={data.kinds}
		scripts={data.scripts}
		releases={data.releases}
	/>
	<ConfirmDelete bind:this={confirm} action="?/delete" done={m.automation_deleted()} />
{/if}
