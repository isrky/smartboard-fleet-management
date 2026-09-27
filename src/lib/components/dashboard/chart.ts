// ApexCharts option builders for the Overview dashboard. Colors are daisyUI
// theme variables so the charts follow the tebesir/karatahta toggle live.
import type { ApexOptions } from 'apexcharts';

const ink = 'var(--color-base-content)';
const rule = 'var(--color-base-300)';

/** The tooltip's own CSS variables live on `.apexcharts-tooltip`, so they are
 * overridden on that element (important, since the library CSS is unlayered). */
const tooltipClass =
	'[--apx-tt-bg:var(--color-base-100)]! [--apx-tt-arrow-bg:var(--color-base-100)]! [--apx-tt-border:var(--color-base-300)]! [--apx-tt-color:var(--color-base-content)]! [--apx-tt-color-muted:color-mix(in_oklab,var(--color-base-content)_65%,transparent)]! font-mono tabular-nums';

function base(): ApexOptions {
	return {
		chart: {
			fontFamily: 'inherit',
			foreColor: ink,
			toolbar: { show: false },
			zoom: { enabled: false },
			animations: { enabled: false },
			parentHeightOffset: 0,
			redrawOnParentResize: true
		},
		colors: [ink],
		dataLabels: { enabled: false },
		legend: { show: false },
		grid: {
			borderColor: rule,
			strokeDashArray: 0,
			padding: { left: 4, right: 8, top: 0, bottom: 0 }
		},
		tooltip: { compact: true, cssClass: tooltipClass, marker: { show: false } },
		states: { hover: { filter: { type: 'none' } }, active: { filter: { type: 'none' } } }
	};
}

/** Single-series area chart over time (fleet CPU or temperature). */
export function trendOptions(opts: {
	name: string;
	points: { x: number; y: number | null }[];
	max?: number;
	/** Axis tick label, e.g. `%40` / `40°C`. */
	axis: (v: number) => string;
	format: (v: number) => string;
	time: (t: number) => string;
}): ApexOptions {
	const b = base();
	return {
		...b,
		chart: { ...b.chart, type: 'area', height: 132, sparkline: { enabled: false } },
		series: [{ name: opts.name, data: opts.points }],
		stroke: { width: 2, curve: 'straight' },
		fill: { type: 'solid', opacity: 0.08 },
		markers: { size: 0, strokeWidth: 2, hover: { size: 4 } },
		xaxis: {
			type: 'datetime',
			labels: {
				datetimeUTC: false,
				style: { fontSize: '11px' },
				formatter: (v: string) => opts.time(Number(v))
			},
			axisBorder: { show: false },
			axisTicks: { show: false },
			tooltip: { enabled: false },
			crosshairs: { stroke: { color: ink, width: 1, dashArray: 0 } }
		},
		yaxis: {
			min: 0,
			max: opts.max,
			tickAmount: 2,
			forceNiceScale: opts.max == null,
			labels: {
				style: { fontSize: '11px' },
				formatter: (v: number) => opts.axis(v)
			}
		},
		tooltip: {
			...b.tooltip,
			x: { formatter: (v: string | number) => opts.time(Number(v)) },
			y: { formatter: (v: number) => opts.format(v) }
		}
	};
}

/** Horizontal bars: boards per version, values labelled at the bar end. */
export function distributionOptions(opts: {
	name: string;
	categories: string[];
	values: number[];
	format: (v: number) => string;
}): ApexOptions {
	const b = base();
	return {
		...b,
		chart: { ...b.chart, type: 'bar', height: 24 + opts.categories.length * 26 },
		series: [{ name: opts.name, data: opts.values }],
		plotOptions: {
			bar: {
				horizontal: true,
				barHeight: '62%',
				borderRadius: 2,
				borderRadiusApplication: 'end',
				dataLabels: { position: 'top' }
			}
		},
		dataLabels: {
			enabled: true,
			textAnchor: 'start',
			offsetX: 22,
			style: { colors: [ink], fontSize: '11px', fontWeight: 500 },
			formatter: (v: number) => String(v)
		},
		grid: { ...b.grid, xaxis: { lines: { show: true } }, yaxis: { lines: { show: false } } },
		xaxis: {
			categories: opts.categories,
			labels: { show: false },
			axisBorder: { show: false },
			axisTicks: { show: false }
		},
		yaxis: {
			labels: { style: { fontSize: '11px' }, maxWidth: 96 }
		},
		tooltip: {
			...b.tooltip,
			y: { formatter: (v: number) => opts.format(v) }
		}
	};
}
