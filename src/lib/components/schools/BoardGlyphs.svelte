<!--
  A school's boards as a row of tiny 16:9 chalkboard glyphs: solid = online, hatched = offline.
  Decorative echo of BoardTile; the mono "online/total" text carries the meaning.
-->
<script lang="ts">
	import { m } from '$lib/paraglide/messages';

	let { online, total }: { online: number; total: number } = $props();

	const MAX = 24;
	// Past MAX boards each glyph stands for several boards (rounded, but never hides the last online/offline one).
	const glyphs = $derived.by(() => {
		if (total <= MAX) return { on: online, off: total - online };
		const on = online === 0 ? 0 : Math.max(1, Math.round((online / total) * MAX));
		const off = online === total ? 0 : Math.max(1, MAX - on);
		return { on: Math.min(on, MAX - (off > 0 ? 1 : 0)), off };
	});
</script>

<div class="flex min-w-0 flex-col gap-1">
	<span class="font-mono text-sm tabular-nums">
		<span class="font-semibold">{online}</span><span class="text-base-content/60">/{total}</span>
		<span class="sr-only">{m.schools_boards_online_sr({ online, total })}</span>
	</span>
	{#if total > 0}
		<span class="flex max-w-40 flex-wrap gap-0.5" aria-hidden="true">
			{#each { length: glyphs.on }, i (i)}
				<span class="h-1.5 w-2.5 rounded-[1px] bg-success"></span>
			{/each}
			{#each { length: glyphs.off }, i (i)}
				<span
					class="h-1.5 w-2.5 rounded-[1px] border border-base-content/30 bg-[repeating-linear-gradient(135deg,transparent_0_2px,color-mix(in_oklch,var(--color-base-content)_25%,transparent)_2px_3px)]"
				></span>
			{/each}
		</span>
	{/if}
</div>
