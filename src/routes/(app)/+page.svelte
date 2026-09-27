<script lang="ts">
	import { resolve } from '$app/paths';
	import { CirclePlus, Presentation } from '@lucide/svelte';
	import { invalidateAll } from '$app/navigation';
	import AttentionTable from '$lib/components/dashboard/AttentionTable.svelte';
	import Panel from '$lib/components/dashboard/Panel.svelte';
	import RecentAlerts from '$lib/components/dashboard/RecentAlerts.svelte';
	import RecentJobs from '$lib/components/dashboard/RecentJobs.svelte';
	import SchoolHealth from '$lib/components/dashboard/SchoolHealth.svelte';
	import StatusStrip from '$lib/components/dashboard/StatusStrip.svelte';
	import TrendChart from '$lib/components/dashboard/TrendChart.svelte';
	import VersionChart from '$lib/components/dashboard/VersionChart.svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import { m } from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { live, type FleetEvent } from '$lib/realtime.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const selectedSchool = $derived(data.schools.find((s) => s.id === data.selectedSchoolId) ?? null);
	const scopeLabel = $derived(selectedSchool?.name ?? m.dashboard_scope_all());
	const showSchool = $derived(!selectedSchool && data.schools.length > 1);
	const updatedAt = $derived(
		new Intl.DateTimeFormat(getLocale(), {
			hour: '2-digit',
			minute: '2-digit',
			second: '2-digit'
		}).format(new Date(data.generatedAt))
	);
	const cpuPoints = $derived(data.metrics.map((p) => ({ x: p.t, y: p.cpu })));
	const tempPoints = $derived(data.metrics.map((p) => ({ x: p.t, y: p.temp })));

	// Live: fleet events only nudge a refresh of the aggregates, at most every 10 s.
	const REFRESH_MS = 10_000;
	function relevant(e: FleetEvent) {
		if (
			e.type !== 'device.status' &&
			e.type !== 'alert' &&
			e.type !== 'device.inventory' &&
			!(e.type === 'command.update' && ['succeeded', 'failed', 'expired'].includes(e.status))
		)
			return false;
		return !data.selectedSchoolId || e.schoolId === data.selectedSchoolId;
	}

	$effect(() => {
		let last = Date.now();
		let timer: ReturnType<typeof setTimeout> | null = null;
		const off = live.on((e) => {
			if (!relevant(e) || timer) return;
			timer = setTimeout(
				() => {
					timer = null;
					last = Date.now();
					void invalidateAll();
				},
				Math.max(0, last + REFRESH_MS - Date.now())
			);
		});
		return () => {
			off();
			if (timer) clearTimeout(timer);
		};
	});
</script>

<svelte:head><title>{m.nav_dashboard()} · {m.app_name()}</title></svelte:head>

<div class="flex flex-col gap-3">
	<PageHeader title={m.nav_dashboard()} subtitle="{m.dashboard_subtitle()} · {scopeLabel}">
		{#snippet actions()}
			<span class="font-mono text-xs text-base-content/70 tabular-nums" role="status">
				{m.dashboard_updated_at({ time: updatedAt })}
			</span>
			{#if data.counts.total > 0}
				<a href={resolve('/devices')} class="btn btn-sm">
					<Presentation class="size-4" aria-hidden="true" />
					{m.dashboard_all_boards()}
				</a>
			{/if}
		{/snippet}
	</PageHeader>

	{#if data.counts.total === 0}
		<section
			class="flex flex-col items-start gap-3 rounded-box border border-dashed border-base-300 bg-base-100 p-5 sm:flex-row sm:items-center"
			aria-labelledby="dashboard-empty"
		>
			<!-- empty slate: an unlit board waiting to be mounted -->
			<span class="flex shrink-0 flex-col items-center" aria-hidden="true">
				<span
					class="block h-12 w-20 rounded-sm border-2 border-base-content/50 bg-base-200 bg-[repeating-linear-gradient(135deg,transparent_0_6px,color-mix(in_oklch,var(--color-base-content)_12%,transparent)_6px_8px)]"
				></span>
				<span class="mt-0.5 block h-1 w-14 rounded-b bg-base-content/30"></span>
			</span>
			<div class="min-w-0 flex-1">
				<h2 id="dashboard-empty" class="font-semibold">{m.dashboard_empty_title()}</h2>
				<p class="max-w-prose text-sm text-base-content/70">
					{selectedSchool ? m.dashboard_empty_body_school() : m.dashboard_empty_body()}
				</p>
				{#if !data.permissions.enroll}
					<p class="mt-1 text-sm text-base-content/70">{m.dashboard_empty_no_permission()}</p>
				{/if}
			</div>
			{#if data.permissions.enroll}
				<a href={resolve('/enrollment')} class="btn btn-primary btn-sm">
					<CirclePlus class="size-4" aria-hidden="true" />
					{m.dashboard_empty_action()}
				</a>
			{/if}
		</section>
	{:else}
		<StatusStrip counts={data.counts} {scopeLabel} />

		<div class="grid gap-3 xl:grid-cols-3">
			<Panel
				id="dashboard-attention"
				title={m.dashboard_attention_title()}
				description={m.dashboard_attention_desc({ disk: data.limits.disk, temp: data.limits.temp })}
				class="xl:col-span-2"
			>
				{#snippet meta()}
					<span class="badge badge-ghost font-mono badge-sm tabular-nums">
						{m.dashboard_attention_count({
							shown: data.attention.length,
							total: data.attentionTotal
						})}
					</span>
				{/snippet}
				<AttentionTable rows={data.attention} limits={data.limits} {showSchool} />
			</Panel>

			<Panel id="dashboard-schools" title={m.dashboard_schools_title()}>
				<SchoolHealth schools={data.schoolHealth} />
			</Panel>
		</div>

		<div class="grid gap-3 lg:grid-cols-3">
			<Panel
				id="dashboard-trend"
				title={m.dashboard_trend_title()}
				description={m.dashboard_trend_desc()}
				class="lg:col-span-2"
			>
				{#if data.metrics.length === 0}
					<p class="px-3 py-6 text-sm text-base-content/70">{m.dashboard_trend_empty()}</p>
				{:else}
					<div class="grid divide-base-300 pb-1 max-sm:divide-y sm:grid-cols-2 sm:divide-x">
						<TrendChart title={m.dashboard_trend_cpu()} points={cpuPoints} unit="%" max={100} />
						<TrendChart title={m.dashboard_trend_temp()} points={tempPoints} unit="°C" />
					</div>
				{/if}
			</Panel>

			<Panel id="dashboard-versions" title={m.dashboard_versions_title()}>
				<div class="grid divide-y divide-base-300">
					<VersionChart title={m.dashboard_etap_title()} versions={data.etapVersions} />
					<VersionChart title={m.dashboard_agent_title()} versions={data.agentVersions} />
				</div>
			</Panel>
		</div>

		<div class="grid gap-3 lg:grid-cols-2">
			<Panel id="dashboard-alerts" title={m.dashboard_alerts_title()}>
				{#snippet meta()}
					<a href={resolve('/alerts')} class="link link-hover">{m.dashboard_alerts_all()}</a>
				{/snippet}
				<RecentAlerts alerts={data.recentAlerts} {showSchool} />
			</Panel>

			<Panel id="dashboard-jobs" title={m.dashboard_jobs_title()}>
				{#snippet meta()}
					<a href={resolve('/jobs')} class="link link-hover">{m.dashboard_jobs_all()}</a>
				{/snippet}
				<RecentJobs jobs={data.recentJobs} />
			</Panel>
		</div>
	{/if}
</div>
