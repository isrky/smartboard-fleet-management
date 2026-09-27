<script lang="ts">
	import { CircleX, Inbox, ListChecks, Terminal } from '@lucide/svelte';
	import { invalidate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import CommandStatusBadge from '$lib/components/CommandStatusBadge.svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import JobProgress from '$lib/components/jobs/JobProgress.svelte';
	import JobStatusBadge from '$lib/components/jobs/JobStatusBadge.svelte';
	import Pager from '$lib/components/jobs/Pager.svelte';
	import { bucketLabel, jobStatusLabel } from '$lib/components/jobs/labels';
	import { boardHref, jobHref, withQuery } from '$lib/components/jobs/links';
	import {
		buckets,
		deriveJobStatus,
		elapsed,
		jobStatuses,
		snippet
	} from '$lib/components/jobs/status';
	import { dateTime, number, relativeTime } from '$lib/format';
	import { commandKindLabel, label } from '$lib/labels';
	import { m } from '$lib/paraglide/messages';
	import { live } from '$lib/realtime.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let form = $state<HTMLFormElement>();

	function tabHref(tab: string) {
		return withQuery(resolve('/jobs'), { tab: tab === 'commands' ? 'commands' : null });
	}

	const targetLabel = {
		school: m.jobs_target_schools,
		room: m.jobs_target_rooms,
		group: m.jobs_target_groups,
		device: m.jobs_target_devices
	};

	// Progress is aggregated on the server; refresh it (debounced) when commands change.
	$effect(() => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const off = live.on((e) => {
			if (e.type !== 'command.update') return;
			if ((data.tab === 'jobs') !== (e.jobId !== null)) return;
			clearTimeout(timer);
			timer = setTimeout(() => invalidate((u) => u.pathname === '/jobs'), 1500);
		});
		return () => {
			off();
			clearTimeout(timer);
		};
	});
</script>

<svelte:head><title>{m.jobs_title()} · {m.app_name()}</title></svelte:head>

<div class="flex flex-col gap-4">
	<PageHeader title={m.jobs_title()} subtitle={m.jobs_subtitle()} />

	<!-- status strip -->
	<div class="stats w-full stats-vertical rounded-box border border-base-300 sm:stats-horizontal">
		<div class="stat py-2">
			<div class="stat-title">{m.jobs_strip_running()}</div>
			<div class="stat-value font-mono text-2xl tabular-nums">{number(data.strip?.running)}</div>
		</div>
		<div class="stat py-2">
			<div class="stat-title">{m.jobs_strip_failures()}</div>
			<div class="stat-value font-mono text-2xl tabular-nums">{number(data.strip?.failures)}</div>
		</div>
		<div class="stat py-2">
			<div class="stat-title">{m.jobs_strip_completed()}</div>
			<div class="stat-value font-mono text-2xl tabular-nums">{number(data.strip?.completed)}</div>
		</div>
		<div class="stat py-2">
			<div class="stat-title">{m.jobs_strip_waiting()}</div>
			<div class="stat-value font-mono text-2xl tabular-nums">{number(data.strip?.waiting)}</div>
			<div class="stat-desc">{m.jobs_strip_waiting_hint()}</div>
		</div>
	</div>

	<div class="flex flex-wrap items-end justify-between gap-3">
		<div role="tablist" aria-label={m.jobs_tabs_label()} class="tabs tabs-border">
			<a
				role="tab"
				href={tabHref('jobs')}
				class={['tab gap-1.5', data.tab === 'jobs' && 'tab-active']}
				aria-selected={data.tab === 'jobs'}
			>
				<ListChecks class="size-4" aria-hidden="true" />
				{m.jobs_tab_jobs()}
			</a>
			<a
				role="tab"
				href={tabHref('commands')}
				class={['tab gap-1.5', data.tab === 'commands' && 'tab-active']}
				aria-selected={data.tab === 'commands'}
			>
				<Terminal class="size-4" aria-hidden="true" />
				{m.jobs_tab_commands()}
			</a>
		</div>

		<form
			bind:this={form}
			method="GET"
			class="flex flex-wrap items-end gap-2"
			data-sveltekit-keepfocus
			data-sveltekit-noscroll
			onchange={() => form?.requestSubmit()}
		>
			{#if data.tab === 'commands'}<input type="hidden" name="tab" value="commands" />{/if}
			<label class="flex flex-col gap-0.5 text-xs text-base-content/70">
				{m.jobs_filter_kind()}
				<select name="kind" class="select w-44 select-sm" value={data.filters.kind ?? ''}>
					<option value="">{m.jobs_filter_any_kind()}</option>
					{#each data.kinds as k (k)}
						<option value={k}>{commandKindLabel[k]()}</option>
					{/each}
				</select>
			</label>
			<label class="flex flex-col gap-0.5 text-xs text-base-content/70">
				{m.jobs_filter_status()}
				<select name="status" class="select w-48 select-sm" value={data.filters.status ?? ''}>
					<option value="">{m.jobs_filter_any_status()}</option>
					{#if data.tab === 'jobs'}
						{#each jobStatuses as s (s)}
							<option value={s}>{jobStatusLabel[s]()}</option>
						{/each}
					{:else}
						{#each buckets as b (b)}
							<option value={b}>{bucketLabel[b]()}</option>
						{/each}
					{/if}
				</select>
			</label>
			<label class="label h-8 cursor-pointer gap-2 text-sm text-base-content">
				<input
					type="checkbox"
					name="mine"
					value="1"
					class="checkbox checkbox-sm"
					checked={data.filters.mine}
				/>
				{m.jobs_filter_mine()}
			</label>
			<noscript><button class="btn btn-sm">{m.jobs_filter_apply()}</button></noscript>
			{#if data.filters.kind || data.filters.status || data.filters.mine}
				<a class="btn btn-ghost btn-sm" href={tabHref(data.tab)}>
					<CircleX class="size-4" aria-hidden="true" />
					{m.common_clear_filters()}
				</a>
			{/if}
		</form>
	</div>

	{#if data.tab === 'jobs'}
		{#if data.jobs.length === 0}
			<div
				class="flex flex-col items-center gap-1 rounded-box border border-dashed border-base-300 px-4 py-10 text-center"
			>
				<Inbox class="size-6 text-base-content/50" aria-hidden="true" />
				<p class="font-medium">{m.jobs_empty_title()}</p>
				<p class="max-w-md text-sm text-base-content/70">{m.jobs_empty_hint()}</p>
			</div>
		{:else}
			<div class="max-w-full overflow-x-auto rounded-box border border-base-300">
				<table class="table table-sm">
					<thead>
						<tr>
							<th>{m.jobs_col_job()}</th>
							<th>{m.jobs_col_target()}</th>
							<th>{m.jobs_col_created_by()}</th>
							<th>{m.jobs_col_created_at()}</th>
							<th>{m.jobs_col_progress()}</th>
							<th>{m.jobs_col_status()}</th>
						</tr>
					</thead>
					<tbody>
						{#each data.jobs as j (j.id)}
							<tr class="hover:bg-base-200">
								<td class="min-w-48">
									<a
										class="link font-medium link-hover"
										href={jobHref(j.id)}
										aria-label={m.jobs_open_job({ name: j.name })}
									>
										{j.name}
									</a>
									{#if label(commandKindLabel, j.kind) !== j.name}
										<div class="text-xs text-base-content/60">
											{label(commandKindLabel, j.kind)}
										</div>
									{/if}
									<div class="font-mono text-xs text-base-content/50">{j.id.slice(0, 8)}</div>
								</td>
								<td class="min-w-40 text-sm">
									{#each j.targets as t (t.kind)}
										<div>
											<span class="font-mono tabular-nums"
												>{targetLabel[t.kind]({ count: t.count })}</span
											>
											{#if t.names.length}
												<span class="text-base-content/70">
													· {t.names.join(', ')}{t.count > t.names.length ? '…' : ''}
												</span>
											{/if}
										</div>
									{/each}
								</td>
								<td class="text-sm whitespace-nowrap">{j.creatorName ?? m.jobs_system()}</td>
								<td class="whitespace-nowrap">
									<div class="text-sm">{relativeTime(j.createdAt)}</div>
									<div class="font-mono text-xs text-base-content/60 tabular-nums">
										{dateTime(j.createdAt)}
									</div>
								</td>
								<td><JobProgress counts={j} compact /></td>
								<td><JobStatusBadge status={deriveJobStatus(j)} /></td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	{:else if data.commands.length === 0}
		<div
			class="flex flex-col items-center gap-1 rounded-box border border-dashed border-base-300 px-4 py-10 text-center"
		>
			<Inbox class="size-6 text-base-content/50" aria-hidden="true" />
			<p class="font-medium">{m.jobs_commands_empty_title()}</p>
			<p class="max-w-md text-sm text-base-content/70">{m.jobs_commands_empty_hint()}</p>
		</div>
	{:else}
		<div class="max-w-full overflow-x-auto rounded-box border border-base-300">
			<table class="table table-sm">
				<thead>
					<tr>
						<th>{m.jobs_col_board()}</th>
						<th>{m.jobs_col_command()}</th>
						<th>{m.jobs_col_status()}</th>
						<th>{m.jobs_col_created_by()}</th>
						<th>{m.jobs_col_created_at()}</th>
						<th>{m.jobs_col_duration()}</th>
						<th>{m.jobs_col_error()}</th>
					</tr>
				</thead>
				<tbody>
					{#each data.commands as c (c.id)}
						<tr class="hover:bg-base-200">
							<td class="min-w-40">
								<a class="link font-medium link-hover" href={boardHref(c.deviceId)}
									>{c.deviceName}</a
								>
								<div class="text-xs text-base-content/60">
									{[c.roomName, c.schoolName].filter(Boolean).join(' · ')}
								</div>
							</td>
							<td class="whitespace-nowrap">{label(commandKindLabel, c.kind)}</td>
							<td><CommandStatusBadge status={c.status} progress={c.progress} /></td>
							<td class="text-sm whitespace-nowrap">{c.creatorName ?? m.jobs_system()}</td>
							<td class="whitespace-nowrap">
								<div class="text-sm">{relativeTime(c.createdAt)}</div>
								<div class="font-mono text-xs text-base-content/60 tabular-nums">
									{dateTime(c.createdAt)}
								</div>
							</td>
							<td class="font-mono text-sm tabular-nums">
								{c.sentAt && c.finishedAt
									? elapsed(new Date(c.finishedAt).getTime() - new Date(c.sentAt).getTime())
									: '—'}
							</td>
							<td
								class="max-w-72 truncate font-mono text-xs text-error"
								title={c.error ?? undefined}
							>
								{snippet(c.error)}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}

	<div class="flex flex-wrap items-center justify-between gap-2">
		<span class="font-mono text-xs text-base-content/70 tabular-nums"
			>{m.jobs_count_total({ count: data.total })}</span
		>
		<Pager page={data.page} pageSize={data.pageSize} total={data.total} />
	</div>
</div>
