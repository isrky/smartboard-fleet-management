<script lang="ts">
	import { m } from '$lib/paraglide/messages';
	import ApexChart from './ApexChart.svelte';
	import { distributionOptions } from './chart';
	import type { VersionCount } from './types';

	let { title, versions }: { title: string; versions: VersionCount[] } = $props();

	const rows = $derived(
		versions.map((v) => ({ label: v.version ?? m.dashboard_version_unknown(), count: v.count }))
	);
	const options = $derived(
		distributionOptions({
			name: m.dashboard_boards_col(),
			categories: rows.map((r) => r.label),
			values: rows.map((r) => r.count),
			format: (v) => `${v} ${m.dashboard_boards_unit()}`
		})
	);
	const summary = $derived(`${title}: ${rows.map((r) => `${r.label} ${r.count}`).join(', ')}`);
</script>

<div class="min-w-0">
	<h3 class="px-3 pt-2 text-xs font-medium text-base-content/70">{title}</h3>
	{#if rows.length > 0}
		<ApexChart {options} label={summary} class="px-1" />
		<div class="sr-only overflow-x-auto">
			<table>
				<caption>{title}</caption>
				<thead
					><tr><th>{m.dashboard_version_col()}</th><th>{m.dashboard_boards_col()}</th></tr></thead
				>
				<tbody>
					{#each rows as r (r.label)}<tr><td>{r.label}</td><td>{r.count}</td></tr>{/each}
				</tbody>
			</table>
		</div>
	{:else}
		<p class="px-3 py-2 text-xs text-base-content/70">—</p>
	{/if}
</div>
