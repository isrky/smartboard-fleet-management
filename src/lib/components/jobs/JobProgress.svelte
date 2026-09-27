<!--
  Compact per-job progress: a bar for "finished" plus a tally of each outcome.
  Every count carries an icon and a label (title / sr-only), never color alone.
-->
<script lang="ts">
	import { Ban, CircleCheck, CircleX, Clock, Hourglass, LoaderCircle } from '@lucide/svelte';
	import { m } from '$lib/paraglide/messages';
	import { bucketLabel } from './labels';
	import { finishedPercent, type Bucket, type JobCounts } from './status';

	let { counts, compact = false }: { counts: JobCounts; compact?: boolean } = $props();

	const percent = $derived(finishedPercent(counts));
	const done = $derived(counts.total - counts.running - counts.pending);
	const failed = $derived(counts.failed + counts.expired > 0);

	const order: Bucket[] = ['succeeded', 'failed', 'expired', 'running', 'pending', 'cancelled'];
</script>

<div class={['flex min-w-44 flex-col gap-1', compact && 'max-w-64']}>
	<div class="flex items-center gap-2">
		<progress
			class={[
				'progress h-1.5 flex-1',
				failed ? 'progress-warning' : percent === 100 && 'progress-success'
			]}
			value={percent}
			max="100"
			aria-label={m.jobs_progress_aria({ percent })}
		></progress>
		<span class="font-mono text-xs text-base-content/70 tabular-nums">
			{m.jobs_progress_label({ done, total: counts.total })}
		</span>
	</div>
	<ul class="flex flex-wrap gap-x-2.5 gap-y-0.5 font-mono text-xs tabular-nums">
		{#each order as b (b)}
			{#if counts[b] > 0}
				<li class="inline-flex items-center gap-0.5" title={bucketLabel[b]()}>
					{#if b === 'succeeded'}
						<CircleCheck class="size-3 text-success" aria-hidden="true" />
					{:else if b === 'failed'}
						<CircleX class="size-3 text-error" aria-hidden="true" />
					{:else if b === 'expired'}
						<Hourglass class="size-3 text-warning" aria-hidden="true" />
					{:else if b === 'running'}
						<LoaderCircle class="size-3 text-info" aria-hidden="true" />
					{:else if b === 'pending'}
						<Clock class="size-3" aria-hidden="true" />
					{:else}
						<Ban class="size-3" aria-hidden="true" />
					{/if}
					<span class="sr-only">{bucketLabel[b]()}:</span>
					{counts[b]}
				</li>
			{/if}
		{/each}
	</ul>
</div>
