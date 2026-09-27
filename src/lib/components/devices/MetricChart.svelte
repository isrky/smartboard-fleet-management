<!--
  Time-series line chart (ApexCharts core API). Series colors come from daisyUI theme tokens,
  resolved to concrete colors at runtime and re-resolved when the theme toggles.
-->
<script lang="ts">
	import type ApexCharts from 'apexcharts';
	import type { ApexOptions } from 'apexcharts';
	import { untrack } from 'svelte';
	import { getLocale } from '$lib/paraglide/runtime';

	export type ChartSeries = {
		name: string;
		/** daisyUI color token, e.g. 'base-content', 'primary' */
		token: 'base-content' | 'primary' | 'secondary' | 'info';
		dash?: number;
		data: [number, number | null][];
	};

	let {
		series,
		unit,
		yMax,
		height = 200,
		label
	}: {
		series: ChartSeries[];
		unit: string;
		yMax?: number;
		height?: number;
		label: string;
	} = $props();

	let el = $state<HTMLDivElement>();
	let chart: ApexCharts | null = null;

	/** Resolve a CSS color (any syntax, incl. oklch) to rgb via a 1px canvas. */
	function resolveColor(token: string): string {
		const probe = document.createElement('span');
		probe.style.color = `var(--color-${token})`;
		document.body.appendChild(probe);
		const css = getComputedStyle(probe).color;
		probe.remove();
		const ctx = document.createElement('canvas').getContext('2d');
		if (!ctx) return css;
		ctx.fillStyle = css;
		ctx.fillRect(0, 0, 1, 1);
		const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
		return `rgb(${r}, ${g}, ${b})`;
	}

	function options(): ApexOptions {
		const fore = resolveColor('base-content');
		const grid = resolveColor('base-300');
		const [r = 255, g = 255, b = 255] = (resolveColor('base-100').match(/\d+/g) ?? []).map(Number);
		const dark = 0.2126 * r + 0.7152 * g + 0.0722 * b < 128;
		const locale = getLocale();
		return {
			chart: {
				type: 'line',
				height,
				foreColor: fore,
				fontFamily: 'inherit',
				toolbar: { show: false },
				zoom: { enabled: false },
				animations: { enabled: false },
				background: 'transparent'
			},
			series: series.map((s) => ({ name: s.name, data: s.data })),
			colors: series.map((s) => resolveColor(s.token)),
			stroke: { width: 2, curve: 'straight', dashArray: series.map((s) => s.dash ?? 0) },
			markers: { size: 0 },
			grid: { borderColor: grid, strokeDashArray: 0, padding: { left: 4, right: 8 } },
			legend: {
				show: series.length > 1,
				position: 'top',
				horizontalAlign: 'left',
				fontSize: '12px'
			},
			dataLabels: { enabled: false },
			xaxis: {
				type: 'datetime',
				labels: { datetimeUTC: false, style: { fontSize: '11px' } },
				axisBorder: { color: grid },
				axisTicks: { color: grid }
			},
			yaxis: {
				min: 0,
				max: yMax,
				tickAmount: 4,
				labels: { formatter: (v: number) => `${Math.round(v)}${unit}`, style: { fontSize: '11px' } }
			},
			tooltip: {
				theme: dark ? 'dark' : 'light',
				x: {
					formatter: (v: number) =>
						new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' }).format(v)
				},
				y: { formatter: (v: number | null) => (v == null ? '—' : `${v.toFixed(1)}${unit}`) }
			},
			noData: { text: '—' }
		};
	}

	// Create once on mount (the library touches window), destroy on unmount.
	$effect(() => {
		const target = el;
		if (!target) return;
		let disposed = false;
		import('apexcharts').then(({ default: Apex }) => {
			if (disposed) return;
			chart = new Apex(target, untrack(options));
			chart.render();
		});
		const recolor = (e: Event) => {
			if ((e.target as HTMLElement | null)?.classList?.contains('theme-controller')) {
				requestAnimationFrame(() => chart?.updateOptions(options(), false, false));
			}
		};
		document.addEventListener('change', recolor);
		return () => {
			disposed = true;
			document.removeEventListener('change', recolor);
			chart?.destroy();
			chart = null;
		};
	});

	// Data or range changed: update in place.
	$effect(() => {
		const next = options();
		untrack(() => chart?.updateOptions(next, false, false));
	});
</script>

<div bind:this={el} class="min-h-[200px] w-full" role="img" aria-label={label}></div>
