<script lang="ts">
	import { number } from '$lib/format';
	import { m } from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import ApexChart from './ApexChart.svelte';
	import { trendOptions } from './chart';

	let {
		title,
		points,
		unit,
		max
	}: { title: string; points: { x: number; y: number | null }[]; unit: string; max?: number } =
		$props();

	const timeFmt = $derived(
		new Intl.DateTimeFormat(getLocale(), { hour: '2-digit', minute: '2-digit' })
	);
	// Turkish writes the percent sign first (%35,1); other units trail the value.
	const withUnit = (v: string) => (unit === '%' && getLocale() === 'tr' ? `%${v}` : `${v}${unit}`);
	const format = (v: number) => withUnit(number(v, 1));
	const axis = (v: number) => withUnit(number(v));
	const latest = $derived(points.findLast((p) => p.y != null)?.y ?? null);
	const options = $derived(
		trendOptions({ name: title, points, max, format, axis, time: (t) => timeFmt.format(t) })
	);
	const summary = $derived(
		latest == null ? title : `${title}: ${m.dashboard_trend_now({ value: format(latest) })}`
	);
</script>

<div class="min-w-0">
	<div class="flex items-baseline justify-between gap-2 px-3 pt-2">
		<h3 class="text-xs font-medium text-base-content/70">{title}</h3>
		{#if latest != null}
			<span class="font-mono text-sm tabular-nums"
				>{m.dashboard_trend_now({ value: format(latest) })}</span
			>
		{/if}
	</div>
	<ApexChart {options} label={summary} class="h-33 px-1" />
	<div class="sr-only overflow-x-auto">
		<table>
			<caption>{title}</caption>
			<thead><tr><th>{m.dashboard_trend_time_col()}</th><th>{title}</th></tr></thead>
			<tbody>
				{#each points as p (p.x)}
					<tr><td>{timeFmt.format(p.x)}</td><td>{p.y == null ? '—' : format(p.y)}</td></tr>
				{/each}
			</tbody>
		</table>
	</div>
</div>
