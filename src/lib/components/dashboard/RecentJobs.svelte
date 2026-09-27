<script lang="ts">
	import { resolve } from '$app/paths';
	import { CircleCheck, CircleX, Clock } from '@lucide/svelte';
	import { relativeTime } from '$lib/format';
	import { commandKindLabel, label } from '$lib/labels';
	import { m } from '$lib/paraglide/messages';
	import type { RecentJob } from './types';

	let { jobs }: { jobs: RecentJob[] } = $props();
</script>

{#if jobs.length === 0}
	<p class="px-3 py-6 text-sm text-base-content/70">{m.dashboard_jobs_empty()}</p>
{:else}
	<ul class="list">
		{#each jobs as j (j.id)}
			{@const done = j.succeeded + j.failed}
			<li class="list-row items-center gap-3 rounded-none px-3 py-2 hover:bg-base-200">
				<div class="min-w-0 list-col-grow">
					<div class="flex items-baseline justify-between gap-2">
						<a href={resolve(`/jobs/${j.id}`)} class="link truncate text-sm font-medium link-hover"
							>{j.name}</a
						>
						<time
							class="font-mono text-xs whitespace-nowrap tabular-nums"
							datetime={new Date(j.createdAt).toISOString()}
						>
							{relativeTime(j.createdAt)}
						</time>
					</div>
					<div class="text-xs text-base-content/70">{label(commandKindLabel, j.kind)}</div>
					<progress
						class="progress mt-1 h-1.5 w-full"
						value={done}
						max={j.total}
						aria-label={m.dashboard_job_progress({ done, total: j.total })}
					></progress>
					<div class="mt-0.5 flex flex-wrap gap-x-3 font-mono text-xs tabular-nums">
						<span class="inline-flex items-center gap-1">
							<CircleCheck
								class="size-3.5 text-success"
								aria-hidden="true"
							/>{m.dashboard_job_succeeded({ n: j.succeeded })}
						</span>
						<span class={['inline-flex items-center gap-1', j.failed > 0 && 'font-semibold']}>
							<CircleX
								class={['size-3.5', j.failed > 0 ? 'text-error' : 'text-base-content/50']}
								aria-hidden="true"
							/>{m.dashboard_job_failed({ n: j.failed })}
						</span>
						<span class="inline-flex items-center gap-1">
							<Clock
								class="size-3.5 text-base-content/60"
								aria-hidden="true"
							/>{m.dashboard_job_pending({ n: j.pending })}
						</span>
					</div>
				</div>
			</li>
		{/each}
	</ul>
{/if}
