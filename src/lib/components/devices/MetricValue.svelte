<!-- One compact metric cell: tabular mono value; over threshold it gets an icon and a short word. -->
<script lang="ts">
	import { TriangleAlert } from '@lucide/svelte';
	import { number } from '$lib/format';

	let {
		value,
		unit = '%',
		high = false,
		flag,
		label
	}: {
		value: number | null | undefined;
		unit?: '%' | '°C';
		high?: boolean;
		/** Short visible word shown when high, e.g. "dolu" / "sıcak". */
		flag?: string;
		label: string;
	} = $props();
</script>

{#if value == null}
	<span class="text-base-content/50" title={label}>—</span>
{:else}
	<span
		class={['inline-flex items-center gap-1 whitespace-nowrap', high && 'font-semibold text-error']}
		title={label}
	>
		{#if high}<TriangleAlert class="size-3.5 shrink-0" aria-hidden="true" />{/if}
		<span class="font-mono tabular-nums">{number(value)}{unit}</span>
		{#if high && flag}<span class="text-xs">{flag}</span>{/if}
	</span>
{/if}
