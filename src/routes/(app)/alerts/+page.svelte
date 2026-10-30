<script lang="ts">
	import { Bell, CheckCheck, FilterX, History, ListChecks, Radio, Trash2 } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { goto, invalidate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import AlertsTable from '$lib/components/alerts/AlertsTable.svelte';
	import ChannelsPanel from '$lib/components/alerts/ChannelsPanel.svelte';
	import DeleteAlertsDialog from '$lib/components/alerts/DeleteAlertsDialog.svelte';
	import RulesPanel from '$lib/components/alerts/RulesPanel.svelte';
	import { severityLabel } from '$lib/labels';
	import { m } from '$lib/paraglide/messages';
	import { live } from '$lib/realtime.svelte';
	import { toasts } from '$lib/toast.svelte';
	import type { AlertRowView } from '$lib/components/alerts/types';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let selected = $state<string[]>([]);
	let acking = $state(false);
	let deleteDialog = $state<DeleteAlertsDialog>();

	// Drop selections that no longer exist after a reload (acknowledged, resolved or deleted rows).
	$effect(() => {
		const rows = data.tab === 'history' ? data.history : data.active;
		const ids = new Set(rows.map((a) => a.id));
		const kept = selected.filter((id) => ids.has(id));
		if (kept.length !== selected.length) selected = kept;
	});

	// Live: any alert transition refreshes this page (debounced). The app shell refreshes the
	// sidebar badge globally (see +layout.svelte).
	$effect(() => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const off = live.on((e) => {
			if (e.type !== 'alert') return;
			clearTimeout(timer);
			timer = setTimeout(() => invalidate('app:alerts'), 800);
		});
		return () => {
			clearTimeout(timer);
			off();
		};
	});

	const tabs = $derived([
		{
			id: 'active',
			label: m.alerts_tab_active(),
			count:
				data.counts.critical + data.counts.warning + data.counts.info + data.counts.acknowledged,
			icon: Bell
		},
		{ id: 'history', label: m.alerts_tab_history(), count: data.counts.resolved, icon: History },
		{ id: 'rules', label: m.alerts_tab_rules(), count: data.rules.length, icon: ListChecks },
		{ id: 'channels', label: m.alerts_tab_channels(), count: data.channels.length, icon: Radio }
	] as const);

	/** Current query string with some parameters changed (null/'' removes them). */
	function qs(changes: Record<string, string | null>): '' | `?${string}` {
		const params: Record<string, string> = Object.fromEntries(page.url.searchParams);
		for (const [k, v] of Object.entries(changes)) {
			if (v === null || v === '') delete params[k];
			else params[k] = v;
		}
		const s = new URLSearchParams(params).toString();
		return s ? `?${s}` : '';
	}

	function setFilter(key: string, value: string) {
		goto(resolve(`/alerts${qs({ [key]: value })}`), {
			keepFocus: true,
			noScroll: true,
			replaceState: true
		});
	}

	const schoolValue = $derived(
		page.url.searchParams.get('school') === 'all' ? 'all' : (data.filters.schoolId ?? 'all')
	);
	const filtered = $derived(
		!!(data.filters.severity || data.filters.status || data.filters.ruleId)
	);
	const hasToolbarActions = $derived(
		(data.tab === 'active' && data.canAcknowledge) ||
			(data.canDelete &&
				(selected.length > 0 || (data.tab === 'history' && data.history.length > 0)))
	);

	function confirmDeleteRow(row: AlertRowView) {
		deleteDialog?.open([row.id], m.alerts_delete_confirm_title(), m.alerts_delete_confirm_body());
	}

	function confirmDeleteSelected() {
		deleteDialog?.open(
			selected,
			m.alerts_delete_confirm_many_title(),
			m.alerts_delete_confirm_selected_body({ count: selected.length })
		);
	}

	function confirmDeleteHistory() {
		deleteDialog?.open(
			data.history.map((r) => r.id),
			m.alerts_delete_confirm_many_title(),
			m.alerts_delete_confirm_selected_body({ count: data.history.length })
		);
	}

	const strip = $derived([
		{
			label: m.severity_critical(),
			value: data.counts.critical,
			tone: 'status-error',
			filter: { tab: 'active', severity: 'critical', status: 'open' }
		},
		{
			label: m.severity_warning(),
			value: data.counts.warning,
			tone: 'status-warning',
			filter: { tab: 'active', severity: 'warning', status: 'open' }
		},
		{
			label: m.severity_info(),
			value: data.counts.info,
			tone: 'status-info',
			filter: { tab: 'active', severity: 'info', status: 'open' }
		},
		{
			label: m.alerts_status_acknowledged(),
			value: data.counts.acknowledged,
			tone: 'status-neutral',
			filter: { tab: 'active', severity: null, status: 'acknowledged' }
		},
		{
			label: m.alerts_strip_resolved(),
			value: data.counts.resolved,
			tone: 'status-success',
			filter: { tab: 'history', severity: null, status: null }
		},
		{
			label: m.alerts_strip_rules(),
			value: data.counts.rulesEnabled,
			tone: null,
			filter: { tab: 'rules', severity: null, status: null }
		}
	]);
</script>

<svelte:head><title>{m.alerts_title()} · {m.app_name()}</title></svelte:head>

<PageHeader title={m.alerts_title()} subtitle={m.alerts_subtitle()} />

<!-- Status strip: one dense row of counts, each a shortcut into the table. -->
<dl class="mt-3 grid grid-cols-3 gap-px border border-base-300 bg-base-300 sm:grid-cols-6">
	{#each strip as s (s.label)}
		<div class="bg-base-100">
			<a
				href={resolve(`/alerts${qs(s.filter)}`)}
				class="flex flex-col gap-0.5 px-3 py-2 hover:bg-base-200"
			>
				<dt class="flex items-center gap-1.5 text-xs text-base-content/70">
					{#if s.tone}<span class={['status', s.tone]} aria-hidden="true"></span>{/if}
					{s.label}
				</dt>
				<dd class="font-mono text-xl font-medium tabular-nums">{s.value}</dd>
			</a>
		</div>
	{/each}
</dl>

<div role="tablist" class="tabs tabs-border mt-3" aria-label={m.alerts_title()}>
	{#each tabs as t (t.id)}
		<a
			role="tab"
			href={resolve(`/alerts${qs({ tab: t.id === 'active' ? null : t.id })}`)}
			class={['tab gap-1.5', data.tab === t.id && 'tab-active']}
			aria-selected={data.tab === t.id}
		>
			<t.icon class="size-4" aria-hidden="true" />
			{t.label}
			<span class="badge badge-ghost font-mono badge-xs tabular-nums">{t.count}</span>
		</a>
	{/each}
</div>

{#if data.tab === 'active' || data.tab === 'history'}
	<div class="flex flex-wrap items-end gap-2 py-3">
		<label class="flex flex-col gap-1 text-xs text-base-content/70">
			{m.alerts_filter_school()}
			<select
				class="select w-52 select-sm"
				value={schoolValue}
				onchange={(e) => setFilter('school', e.currentTarget.value)}
			>
				<option value="all">{m.shell_all_schools()}</option>
				{#each data.schools as s (s.id)}
					<option value={s.id}>{s.name}</option>
				{/each}
			</select>
		</label>
		<label class="flex flex-col gap-1 text-xs text-base-content/70">
			{m.alerts_filter_severity()}
			<select
				class="select w-36 select-sm"
				value={data.filters.severity ?? ''}
				onchange={(e) => setFilter('severity', e.currentTarget.value)}
			>
				<option value="">{m.common_all()}</option>
				{#each ['critical', 'warning', 'info'] as s (s)}
					<option value={s}>{severityLabel[s]()}</option>
				{/each}
			</select>
		</label>
		{#if data.tab === 'active'}
			<label class="flex flex-col gap-1 text-xs text-base-content/70">
				{m.alerts_filter_status()}
				<select
					class="select w-40 select-sm"
					value={data.filters.status ?? ''}
					onchange={(e) => setFilter('status', e.currentTarget.value)}
				>
					<option value="">{m.alerts_filter_status_any()}</option>
					<option value="open">{m.alerts_status_open()}</option>
					<option value="acknowledged">{m.alerts_status_acknowledged()}</option>
				</select>
			</label>
		{/if}
		<label class="flex flex-col gap-1 text-xs text-base-content/70">
			{m.alerts_filter_rule()}
			<select
				class="select w-52 select-sm"
				value={data.filters.ruleId ?? ''}
				onchange={(e) => setFilter('rule', e.currentTarget.value)}
			>
				<option value="">{m.common_all()}</option>
				{#each data.rules as r (r.id)}
					<option value={r.id}>{r.name}</option>
				{/each}
			</select>
		</label>
		{#if filtered}
			<a
				class="btn btn-ghost btn-sm"
				href={resolve(`/alerts${qs({ severity: null, status: null, rule: null })}`)}
			>
				<FilterX class="size-4" aria-hidden="true" />
				{m.common_clear_filters()}
			</a>
		{/if}

		{#if hasToolbarActions}
			<div class="ms-auto flex flex-wrap items-center gap-2">
				{#if data.tab === 'active' && data.canAcknowledge}
					<form
						method="POST"
						action="?/acknowledge"
						use:enhance={() => {
							acking = true;
							return async ({ result, update }) => {
								acking = false;
								if (result.type === 'success') {
									toasts.push(
										'success',
										m.alerts_ack_done({ count: Number(result.data?.count ?? 0) })
									);
									selected = [];
								} else toasts.push('error', m.alerts_error_generic());
								await update({ reset: false });
							};
						}}
					>
						{#each selected as id (id)}<input type="hidden" name="id" value={id} />{/each}
						<button class="btn btn-primary btn-sm" disabled={selected.length === 0 || acking}>
							{#if acking}<span class="loading loading-xs loading-spinner"></span>{:else}<CheckCheck
									class="size-4"
									aria-hidden="true"
								/>{/if}
							{m.alerts_ack_selected({ count: selected.length })}
						</button>
					</form>
				{/if}

				{#if data.canDelete && selected.length === 0 && data.tab === 'history' && data.history.length > 0}
					<button
						type="button"
						class="btn btn-ghost text-error btn-sm"
						onclick={confirmDeleteHistory}
					>
						<Trash2 class="size-4" aria-hidden="true" />
						{m.alerts_delete_visible({ count: data.history.length })}
					</button>
				{/if}

				{#if data.canDelete && selected.length > 0}
					<button type="button" class="btn btn-error btn-sm" onclick={confirmDeleteSelected}>
						<Trash2 class="size-4" aria-hidden="true" />
						{m.alerts_delete_selected({ count: selected.length })}
					</button>
				{/if}
			</div>
		{/if}
	</div>

	{#if data.tab === 'active'}
		{#if data.active.length === 0}
			<div class="border border-dashed border-base-300 px-4 py-10 text-center text-sm">
				<p class="font-medium">{filtered ? m.alerts_empty_filtered() : m.alerts_empty_active()}</p>
				<p class="mt-1 text-base-content/70">{m.alerts_empty_active_hint()}</p>
			</div>
		{:else}
			<AlertsTable
				rows={data.active}
				mode="active"
				canAcknowledge={data.canAcknowledge}
				canDelete={data.canDelete}
				ondelete={confirmDeleteRow}
				bind:selected
			/>
		{/if}
	{:else if data.history.length === 0}
		<div
			class="border border-dashed border-base-300 px-4 py-10 text-center text-sm text-base-content/70"
		>
			{m.alerts_empty_history()}
		</div>
	{:else}
		<AlertsTable
			rows={data.history}
			mode="history"
			canDelete={data.canDelete}
			ondelete={confirmDeleteRow}
			bind:selected
		/>
		<p class="mt-2 text-xs text-base-content/60">{m.alerts_history_note()}</p>
	{/if}
{:else if data.tab === 'rules'}
	<RulesPanel
		rules={data.rules}
		channels={data.channels}
		schools={data.schools}
		canManage={data.permissions.manageAlerts}
		canManageGlobal={data.canManageGlobal}
	/>
{:else}
	<ChannelsPanel
		channels={data.channels}
		canManage={data.permissions.manageAlerts}
		capabilities={data.capabilities}
	/>
{/if}

{#if data.canDelete}
	<DeleteAlertsDialog bind:this={deleteDialog} ondone={() => (selected = [])} />
{/if}
