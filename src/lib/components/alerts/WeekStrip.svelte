<!-- Compact Mon→Sun summary of a power schedule: one cell per day with on/off times. -->
<script lang="ts">
	import type { PowerSchedule } from '$lib/protocol';
	import { m } from '$lib/paraglide/messages';
	import { weekdayLong, weekdayShort } from './labels';
	import { gridFromSchedule } from './schedule';

	let { schedule }: { schedule: PowerSchedule } = $props();

	const rows = $derived(gridFromSchedule(schedule));
</script>

<ol
	class="grid w-max grid-cols-7 gap-px border border-base-300 bg-base-300"
	aria-label={m.schedules_week_summary()}
>
	{#each rows as r (r.weekday)}
		<li
			class={[
				'flex w-13 flex-col items-center py-0.5 font-mono text-[0.7rem] leading-tight tabular-nums',
				r.closed
					? 'bg-base-200 bg-[repeating-linear-gradient(135deg,transparent_0_5px,color-mix(in_oklch,var(--color-base-content)_10%,transparent)_5px_6px)] text-base-content/60'
					: 'bg-base-100'
			]}
			title={weekdayLong[r.weekday]()}
		>
			<span class="font-sans font-medium">{weekdayShort[r.weekday]()}</span>
			{#if r.closed}
				<span>{m.schedules_closed_short()}</span>
				<span aria-hidden="true">&nbsp;</span>
			{:else}
				<span>{r.on || '—'}</span>
				<span>{r.off || '—'}</span>
			{/if}
		</li>
	{/each}
</ol>
