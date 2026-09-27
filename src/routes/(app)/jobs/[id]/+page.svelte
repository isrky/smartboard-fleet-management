<script lang="ts">
	import { Ban, ChevronDown, ChevronRight, House, ListChecks, RotateCcw } from '@lucide/svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { enhance } from '$app/forms';
	import { goto, invalidate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import CommandStatusBadge from '$lib/components/CommandStatusBadge.svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import JobProgress from '$lib/components/jobs/JobProgress.svelte';
	import JobStatusBadge from '$lib/components/jobs/JobStatusBadge.svelte';
	import Pager from '$lib/components/jobs/Pager.svelte';
	import { bucketLabel } from '$lib/components/jobs/labels';
	import { boardHref, jobHref, withQuery } from '$lib/components/jobs/links';
	import {
		buckets,
		deriveJobStatus,
		elapsed,
		finishedPercent,
		moveCount,
		snippet
	} from '$lib/components/jobs/status';
	import { dateTime, relativeTime } from '$lib/format';
	import { commandKindLabel, label } from '$lib/labels';
	import { m } from '$lib/paraglide/messages';
	import { live } from '$lib/realtime.svelte';
	import { toasts } from '$lib/toast.svelte';
	import type { SubmitFunction } from '@sveltejs/kit';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	// Server data, patched in place by live events until the next (debounced) reload.
	let rows = $derived(data.rows);
	let counts = $derived(data.counts);

	const status = $derived(deriveJobStatus(counts));
	const retryable = $derived(counts.failed + counts.expired);
	const cancellable = $derived(data.cancellable);
	const kindLabel = $derived(label(commandKindLabel, data.job.kind));

	const open = new SvelteSet<string>();
	let now = $state(Date.now());

	let dialog = $state<HTMLDialogElement>();
	let pendingAction = $state<'retry' | 'cancel'>('retry');
	let busy = $state(false);

	$effect(() => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const off = live.on((e) => {
			if (e.type !== 'command.update' || e.jobId !== data.job.id) return;
			const i = rows.findIndex((r) => r.id === e.commandId);
			if (i >= 0) {
				const prev = rows[i];
				counts = moveCount(counts, prev.status, e.status);
				rows = rows.with(i, { ...prev, status: e.status, progress: e.progress });
			}
			// Timings, output and rows on other pages come from the server.
			clearTimeout(timer);
			timer = setTimeout(() => invalidate('app:job'), 2000);
		});
		return () => {
			off();
			clearTimeout(timer);
		};
	});

	$effect(() => {
		if (status !== 'running') return;
		const t = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(t);
	});

	function filterHref(bucket: string | null) {
		return withQuery(jobHref(data.job.id), { status: bucket });
	}

	function durationOf(r: (typeof rows)[number]) {
		const start = r.ackedAt ?? r.sentAt;
		if (!start) return '—';
		const end = r.finishedAt ? new Date(r.finishedAt).getTime() : now;
		return elapsed(end - new Date(start).getTime());
	}

	function ask(action: 'retry' | 'cancel') {
		pendingAction = action;
		dialog?.showModal();
	}

	const submit: SubmitFunction = () => {
		busy = true;
		return async ({ result, update }) => {
			busy = false;
			dialog?.close();
			if (result.type === 'success' && result.data) {
				const d = result.data as {
					retried?: { jobId: string | null; count: number };
					cancelled?: number;
				};
				if (d.retried) {
					toasts.push('success', m.jobs_retry_done({ count: d.retried.count }));
					if (d.retried.jobId) return goto(jobHref(d.retried.jobId));
				} else if (d.cancelled != null) {
					toasts.push('success', m.jobs_cancel_done({ count: d.cancelled }));
				}
			} else if (result.type === 'failure') {
				const err = (result.data as { error?: string } | undefined)?.error;
				toasts.push(
					'error',
					err === 'nothing'
						? pendingAction === 'retry'
							? m.jobs_retry_none()
							: m.jobs_cancel_none()
						: err === 'forbidden'
							? m.jobs_action_forbidden()
							: m.jobs_action_failed()
				);
			} else if (result.type === 'error') {
				toasts.push('error', m.jobs_action_failed());
			}
			await update({ reset: false });
		};
	};
</script>

<svelte:head><title>{data.job.name} · {m.jobs_title()} · {m.app_name()}</title></svelte:head>

<div class="flex flex-col gap-4">
	<div class="breadcrumbs py-0 text-sm">
		<ul>
			<li>
				<a href={resolve('/')}
					><House class="size-3.5" aria-hidden="true" /><span class="sr-only"
						>{m.nav_dashboard()}</span
					></a
				>
			</li>
			<li>
				<a href={resolve('/jobs')}
					><ListChecks class="size-3.5" aria-hidden="true" />{m.jobs_back()}</a
				>
			</li>
			<li><span class="max-w-64 truncate">{data.job.name}</span></li>
		</ul>
	</div>

	<PageHeader title={data.job.name}>
		<div class="mt-1 flex flex-wrap items-center gap-2 text-sm text-base-content/70">
			<JobStatusBadge {status} />
			<span>
				{m.jobs_detail_meta({
					kind: kindLabel,
					user: data.job.creatorName ?? m.jobs_system(),
					time: dateTime(data.job.createdAt)
				})}
			</span>
			<span class="font-mono text-xs text-base-content/50">{data.job.id.slice(0, 8)}</span>
		</div>
		{#snippet actions()}
			{#if data.canCommand}
				<button
					type="button"
					class="btn btn-outline btn-sm"
					disabled={cancellable === 0 || busy}
					onclick={() => ask('cancel')}
				>
					<Ban class="size-4" aria-hidden="true" />
					{m.jobs_cancel()}
				</button>
				<button
					type="button"
					class="btn btn-primary btn-sm"
					disabled={retryable === 0 || busy}
					onclick={() => ask('retry')}
				>
					<RotateCcw class="size-4" aria-hidden="true" />
					{m.jobs_retry()}
					{#if retryable > 0}<span class="badge font-mono badge-sm tabular-nums">{retryable}</span
						>{/if}
				</button>
			{/if}
		{/snippet}
	</PageHeader>

	<!-- status strip -->
	<section
		class="grid gap-3 rounded-box border border-base-300 p-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]"
	>
		<div class="flex min-w-0 flex-col gap-2">
			<div class="flex items-baseline gap-2">
				<span class="font-mono text-3xl font-semibold tabular-nums">{finishedPercent(counts)}%</span
				>
				<span class="text-sm text-base-content/70"
					>{m.jobs_detail_total()}: <span class="font-mono tabular-nums">{counts.total}</span></span
				>
			</div>
			<JobProgress {counts} />
			<p class="text-xs text-base-content/60">{m.jobs_detail_live_hint()}</p>
		</div>
		<dl class="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm sm:grid-cols-3">
			<div>
				<dt class="text-xs text-base-content/60">{m.jobs_detail_first_sent()}</dt>
				<dd class="font-mono tabular-nums">{dateTime(data.timing.firstSent)}</dd>
			</div>
			<div>
				<dt class="text-xs text-base-content/60">{m.jobs_detail_last_finished()}</dt>
				<dd class="font-mono tabular-nums">{dateTime(data.timing.lastFinished)}</dd>
			</div>
			<div>
				<dt class="text-xs text-base-content/60">{m.jobs_detail_deadline()}</dt>
				<dd class="font-mono tabular-nums">{dateTime(data.timing.deadline)}</dd>
			</div>
			{#each data.job.summary as a (a.key)}
				<div class="col-span-2 min-w-0 sm:col-span-3">
					<dt class="font-mono text-xs text-base-content/60">{a.key}</dt>
					<dd class="truncate" title={a.value}>{a.value}</dd>
				</div>
			{/each}
		</dl>
	</section>

	<div class="flex flex-wrap items-center justify-between gap-2">
		<div role="tablist" aria-label={m.jobs_detail_filter_label()} class="tabs tabs-box tabs-sm">
			<a
				role="tab"
				href={filterHref(null)}
				class={['tab gap-1', data.filter === null && 'tab-active']}
				aria-selected={data.filter === null}
				data-sveltekit-noscroll
			>
				{m.jobs_detail_all()} <span class="font-mono tabular-nums">{counts.total}</span>
			</a>
			{#each buckets as b (b)}
				{#if counts[b] > 0 || data.filter === b}
					<a
						role="tab"
						href={filterHref(b)}
						class={['tab gap-1', data.filter === b && 'tab-active']}
						aria-selected={data.filter === b}
						data-sveltekit-noscroll
					>
						{bucketLabel[b]()} <span class="font-mono tabular-nums">{counts[b]}</span>
					</a>
				{/if}
			{/each}
		</div>
		<Pager page={data.page} pageSize={data.pageSize} total={data.filteredTotal} />
	</div>

	{#if rows.length === 0}
		<p
			class="rounded-box border border-dashed border-base-300 px-4 py-8 text-center text-sm text-base-content/70"
		>
			{m.jobs_detail_empty()}
		</p>
	{:else}
		<div class="max-w-full overflow-x-auto rounded-box border border-base-300">
			<table class="table table-sm">
				<thead>
					<tr>
						<th class="w-8"><span class="sr-only">{m.jobs_col_output()}</span></th>
						<th>{m.jobs_col_board()}</th>
						<th>{m.jobs_col_room()}</th>
						<th>{m.jobs_col_school()}</th>
						<th>{m.jobs_col_status()}</th>
						<th>{m.jobs_col_progress()}</th>
						<th>{m.jobs_col_duration()}</th>
						<th>{m.jobs_col_error()}</th>
					</tr>
				</thead>
				<tbody>
					{#each rows as r (r.id)}
						{@const expanded = open.has(r.id)}
						{@const problem = r.error ?? (r.status === 'failed' ? r.output : null)}
						<tr class={['hover:bg-base-200', expanded && 'bg-base-200']}>
							<td>
								<button
									type="button"
									class="btn btn-square btn-ghost btn-xs"
									aria-expanded={expanded}
									aria-controls="out-{r.id}"
									aria-label={expanded
										? m.jobs_detail_hide_output({ board: r.deviceName })
										: m.jobs_detail_show_output({ board: r.deviceName })}
									onclick={() => (expanded ? open.delete(r.id) : open.add(r.id))}
								>
									{#if expanded}
										<ChevronDown class="size-4" aria-hidden="true" />
									{:else}
										<ChevronRight class="size-4" aria-hidden="true" />
									{/if}
								</button>
							</td>
							<td class="min-w-32 font-medium">
								<a class="link link-hover" href={boardHref(r.deviceId)}>{r.deviceName}</a>
							</td>
							<td class="whitespace-nowrap">
								{#if r.roomName}
									{r.roomName}{#if r.block}<span class="text-base-content/60">
											· {r.block}</span
										>{/if}
								{:else}
									<span class="text-base-content/50">—</span>
								{/if}
							</td>
							<td class="max-w-48 truncate text-sm">{r.schoolName}</td>
							<td><CommandStatusBadge status={r.status} progress={r.progress} /></td>
							<td class="min-w-28">
								{#if r.status === 'acked' && r.progress != null}
									<progress
										class="progress h-1.5 w-24"
										value={r.progress}
										max="100"
										aria-label="{r.progress}%"
									></progress>
									{#if r.progressMessage}
										<div class="max-w-40 truncate text-xs text-base-content/60">
											{r.progressMessage}
										</div>
									{/if}
								{:else if r.status === 'succeeded'}
									<span class="font-mono text-xs tabular-nums">100%</span>
								{:else}
									<span class="text-base-content/50">—</span>
								{/if}
							</td>
							<td class="font-mono text-sm tabular-nums">{durationOf(r)}</td>
							<td class="max-w-72 truncate font-mono text-xs" title={problem ?? undefined}>
								{#if problem}<span class="text-error">{snippet(problem)}</span>{/if}
							</td>
						</tr>
						{#if expanded}
							<tr id="out-{r.id}" class="bg-base-200">
								<td></td>
								<td colspan="7">
									<div
										class="flex flex-wrap gap-3 pb-1 font-mono text-xs text-base-content/70 tabular-nums"
									>
										{#if r.exitCode != null}<span
												>{m.jobs_detail_exit_code({ code: r.exitCode })}</span
											>{/if}
										{#if r.sentAt}<span>{m.cmd_status_sent()}: {dateTime(r.sentAt)}</span>{/if}
										{#if r.finishedAt}<span
												>{m.jobs_detail_finished()}: {dateTime(r.finishedAt)} ({relativeTime(
													r.finishedAt
												)})</span
											>{/if}
									</div>
									{#if r.error}
										<pre
											class="mb-2 max-h-40 overflow-auto rounded-box border border-error/40 bg-base-100 p-2 font-mono text-xs whitespace-pre-wrap text-error">{r.error}</pre>
									{/if}
									{#if r.output}
										<pre
											class="max-h-80 overflow-auto rounded-box border border-base-300 bg-base-100 p-2 font-mono text-xs whitespace-pre-wrap">{r.output}</pre>
										{#if r.output.length >= 4000}
											<p class="mt-1 text-xs text-base-content/60">
												{m.jobs_detail_output_trimmed()}
											</p>
										{/if}
									{:else if !r.error}
										<p class="text-sm text-base-content/60">{m.jobs_detail_no_output()}</p>
									{/if}
								</td>
							</tr>
						{/if}
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
</div>

<dialog
	bind:this={dialog}
	class="modal modal-bottom sm:modal-middle"
	aria-labelledby="job-action-title"
>
	<form
		method="POST"
		action={pendingAction === 'retry' ? '?/retry' : '?/cancel'}
		class="modal-box flex flex-col gap-3"
		use:enhance={submit}
	>
		<h2 id="job-action-title" class="text-lg font-semibold">
			{pendingAction === 'retry' ? m.jobs_retry_title() : m.jobs_cancel_title()}
		</h2>
		<p class="text-sm">
			{pendingAction === 'retry'
				? m.jobs_retry_body({ kind: kindLabel, count: retryable })
				: m.jobs_cancel_body({ count: cancellable })}
		</p>
		<div class="modal-action mt-0">
			<button type="button" class="btn btn-sm" onclick={() => dialog?.close()}
				>{m.jobs_dialog_back()}</button
			>
			<button
				type="submit"
				class={['btn btn-sm', pendingAction === 'retry' ? 'btn-primary' : 'btn-error']}
				disabled={busy}
			>
				{#if busy}<span class="loading loading-xs loading-spinner"></span>{/if}
				{pendingAction === 'retry' ? m.jobs_retry_confirm() : m.jobs_cancel_confirm()}
			</button>
		</div>
	</form>
	<form method="dialog" class="modal-backdrop"><button>{m.common_close()}</button></form>
</dialog>
