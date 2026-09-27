<script lang="ts">
	import { Bell, CircleCheck, CircleX, PackageOpen, Presentation } from '@lucide/svelte';
	import { number } from '$lib/format';
	import { m } from '$lib/paraglide/messages';
	import BoardGlyph from './BoardGlyph.svelte';
	import type { FleetCounts } from './types';

	let { counts, scopeLabel }: { counts: FleetCounts; scopeLabel: string } = $props();

	const openAlerts = $derived(counts.alerts.critical + counts.alerts.warning + counts.alerts.info);
	const onlinePct = $derived(counts.total ? Math.round((counts.online / counts.total) * 100) : 0);
</script>

<div class="grid gap-3 lg:grid-cols-2" role="group" aria-label={m.dashboard_strip_label()}>
	<div
		class="stats w-full stats-vertical rounded-box border border-base-300 bg-base-100 sm:stats-horizontal"
	>
		<div class="stat px-4 py-2">
			<div class="stat-figure text-base-content/60">
				<Presentation class="size-5" aria-hidden="true" />
			</div>
			<div class="stat-title">{m.dashboard_stat_total()}</div>
			<div class="stat-value font-mono text-2xl tabular-nums">{number(counts.total)}</div>
			<div class="stat-desc whitespace-normal">{scopeLabel}</div>
		</div>
		<div class="stat px-4 py-2">
			<div class="stat-figure"><BoardGlyph status="online" /></div>
			<div class="stat-title">{m.dashboard_stat_online()}</div>
			<div class="stat-value font-mono text-2xl tabular-nums">{number(counts.online)}</div>
			<div class="stat-desc whitespace-normal">
				{m.dashboard_stat_online_desc({ pct: onlinePct })}
			</div>
		</div>
		<div class="stat px-4 py-2">
			<div class="stat-figure"><BoardGlyph status="offline" /></div>
			<div class="stat-title">{m.dashboard_stat_offline()}</div>
			<div class="stat-value font-mono text-2xl tabular-nums">{number(counts.offline)}</div>
			<div
				class={[
					'stat-desc whitespace-normal',
					counts.offlineLong > 0 && 'font-medium text-base-content'
				]}
			>
				{m.dashboard_stat_offline_desc({ n: counts.offlineLong })}
			</div>
		</div>
	</div>

	<div
		class="stats w-full stats-vertical rounded-box border border-base-300 bg-base-100 sm:stats-horizontal"
	>
		<div class="stat px-4 py-2">
			<div
				class={['stat-figure', counts.pendingUpdates > 0 ? 'text-info' : 'text-base-content/60']}
			>
				<PackageOpen class="size-5" aria-hidden="true" />
			</div>
			<div class="stat-title">{m.dashboard_stat_updates()}</div>
			<div class="stat-value font-mono text-2xl tabular-nums">{number(counts.pendingUpdates)}</div>
			<div class="stat-desc whitespace-normal">
				{m.dashboard_stat_updates_desc({ n: counts.pendingPackages })}
			</div>
		</div>
		<div class="stat px-4 py-2">
			<div
				class={[
					'stat-figure',
					counts.alerts.critical > 0
						? 'text-error'
						: openAlerts > 0
							? 'text-warning'
							: 'text-base-content/60'
				]}
			>
				<Bell class="size-5" aria-hidden="true" />
			</div>
			<div class="stat-title">{m.dashboard_stat_alerts()}</div>
			<div class="stat-value font-mono text-2xl tabular-nums">{number(openAlerts)}</div>
			<div class="stat-desc whitespace-normal">
				{m.dashboard_stat_alerts_desc({
					critical: counts.alerts.critical,
					warning: counts.alerts.warning,
					info: counts.alerts.info
				})}
			</div>
		</div>
		<div class="stat px-4 py-2">
			<div class={['stat-figure', counts.commandsFailed24h > 0 ? 'text-error' : 'text-success']}>
				{#if counts.commandsFailed24h > 0}
					<CircleX class="size-5" aria-hidden="true" />
				{:else}
					<CircleCheck class="size-5" aria-hidden="true" />
				{/if}
			</div>
			<div class="stat-title">{m.dashboard_stat_failed()}</div>
			<div class="stat-value font-mono text-2xl tabular-nums">
				{number(counts.commandsFailed24h)}
			</div>
			<div class="stat-desc whitespace-normal">
				{m.dashboard_stat_failed_desc({ expired: counts.commandsExpired24h })}
			</div>
		</div>
	</div>
</div>
