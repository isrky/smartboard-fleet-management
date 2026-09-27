<!-- Live gauge: radial progress with the exact value and a text flag when over threshold. -->
<script lang="ts">
	import { TriangleAlert } from '@lucide/svelte';
	import { number } from '$lib/format';

	let {
		label,
		value,
		max = 100,
		unit = '%',
		high = false,
		flag,
		detail
	}: {
		label: string;
		value: number | null | undefined;
		max?: number;
		unit?: '%' | '°C';
		high?: boolean;
		flag?: string;
		detail?: string;
	} = $props();

	const pct = $derived(
		value == null ? 0 : Math.round(Math.min(100, Math.max(0, (value / max) * 100)))
	);
</script>

<div class="flex items-center gap-3 px-3 py-2">
	<div
		class={[
			'radial-progress shrink-0 font-mono text-xs tabular-nums',
			high ? 'text-error' : 'text-base-content'
		]}
		style="--value:{pct}; --size:3.25rem; --thickness:4px;"
		role="progressbar"
		aria-valuenow={pct}
		aria-valuemin={0}
		aria-valuemax={100}
		aria-label={label}
	>
		{value == null ? '—' : `${number(value)}${unit === '%' ? '%' : '°'}`}
	</div>
	<div class="min-w-0">
		<div class="text-xs text-base-content/70">{label}</div>
		<div class={['font-mono text-sm tabular-nums', high && 'font-semibold text-error']}>
			{value == null ? '—' : `${number(value, 1)}${unit}`}
		</div>
		{#if high && flag}
			<div class="inline-flex items-center gap-1 text-xs font-medium text-error">
				<TriangleAlert class="size-3.5" aria-hidden="true" />{flag}
			</div>
		{:else if detail}
			<div class="truncate font-mono text-xs text-base-content/60 tabular-nums">{detail}</div>
		{/if}
	</div>
</div>
