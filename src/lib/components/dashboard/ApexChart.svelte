<!--
  Thin ApexCharts lifecycle wrapper: render once on mount (client only), update
  in place when `options` change, destroy on unmount.
-->
<script lang="ts">
	import type ApexCharts from 'apexcharts';
	import type { ApexOptions } from 'apexcharts';
	import { onMount, untrack } from 'svelte';

	let {
		options,
		label,
		class: className = ''
	}: { options: ApexOptions; label: string; class?: string } = $props();

	let el: HTMLDivElement;
	let chart: ApexCharts | null = null;

	onMount(() => {
		let destroyed = false;
		import('apexcharts').then(async ({ default: Apex }) => {
			if (destroyed) return;
			chart = new Apex(
				el,
				untrack(() => options)
			);
			await chart.render();
		});
		return () => {
			destroyed = true;
			chart?.destroy();
			chart = null;
		};
	});

	$effect(() => {
		const next = options;
		if (chart) void chart.updateOptions(next, false, false);
	});
</script>

<div bind:this={el} class={className} role="img" aria-label={label}></div>
