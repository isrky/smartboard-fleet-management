<script lang="ts">
	import { CircleX, Download, Filter, Info, Search, SearchX } from '@lucide/svelte';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import Pager from '$lib/components/jobs/Pager.svelte';
	import { boardHref, jobHref, withQuery } from '$lib/components/jobs/links';
	import { dateTime, number, relativeTime } from '$lib/format';
	import { m } from '$lib/paraglide/messages';
	import AuditDetails from './AuditDetails.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const exportHref = $derived(
		withQuery(resolve('/audit/export.csv'), {
			...Object.fromEntries(page.url.searchParams),
			page: null
		})
	);

	const filtered = $derived(
		!!(
			data.filters.q ||
			data.filters.userId ||
			data.filters.action ||
			data.filters.targetType ||
			data.filters.from ||
			data.filters.to
		)
	);

	/** Link to the audited object where the console has a page for it. */
	function targetHref(type: string | null, id: string | null) {
		if (!type || !id) return null;
		if (type === 'device') return boardHref(id);
		if (type === 'job') return jobHref(id);
		return null;
	}
</script>

<svelte:head><title>{m.audit_title()} · {m.app_name()}</title></svelte:head>

<div class="flex flex-col gap-4">
	<PageHeader title={m.audit_title()} subtitle={m.audit_subtitle()}>
		{#snippet actions()}
			<a
				class="btn btn-primary btn-sm"
				href={exportHref}
				download
				title={m.audit_export_hint()}
				data-sveltekit-reload
			>
				<Download class="size-4" aria-hidden="true" />
				{m.audit_export()}
			</a>
		{/snippet}
	</PageHeader>

	<!-- status strip -->
	<div class="stats w-full stats-vertical rounded-box border border-base-300 sm:stats-horizontal">
		<div class="stat py-2">
			<div class="stat-title">{m.audit_strip_total()}</div>
			<div class="stat-value font-mono text-2xl tabular-nums">{number(data.strip.total)}</div>
			{#if data.strip.first}
				<div class="stat-desc font-mono tabular-nums">
					{m.audit_strip_since({ time: dateTime(data.strip.first) })}
				</div>
			{/if}
		</div>
		<div class="stat py-2">
			<div class="stat-title">{m.audit_strip_last24h()}</div>
			<div class="stat-value font-mono text-2xl tabular-nums">{number(data.strip.last24h)}</div>
		</div>
		<div class="stat py-2">
			<div class="stat-title">{m.audit_strip_actors()}</div>
			<div class="stat-value font-mono text-2xl tabular-nums">{number(data.strip.actors)}</div>
		</div>
	</div>

	<form
		method="GET"
		class="rounded-box border border-base-300 p-3"
		data-sveltekit-keepfocus
		data-sveltekit-noscroll
	>
		<fieldset
			class="fieldset grid grid-cols-1 gap-x-3 gap-y-1 p-0 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_repeat(5,minmax(0,1fr))]"
		>
			<legend class="fieldset-legend inline-flex items-center gap-1.5 pt-0">
				<Filter class="size-4" aria-hidden="true" />
				{m.audit_filters()}
			</legend>
			<div class="flex flex-col gap-1">
				<label class="label" for="audit-q">{m.audit_filter_search()}</label>
				<label class="input w-full input-sm">
					<Search class="size-4 opacity-60" aria-hidden="true" />
					<input
						id="audit-q"
						type="search"
						name="q"
						value={data.filters.q}
						placeholder={m.audit_filter_search_placeholder()}
						class="grow"
					/>
				</label>
			</div>
			<div class="flex flex-col gap-1">
				<label class="label" for="audit-user">{m.audit_filter_user()}</label>
				<select
					id="audit-user"
					name="user"
					class="select w-full select-sm"
					value={data.filters.userId ?? ''}
				>
					<option value="">{m.audit_filter_any_user()}</option>
					{#each data.options.users as u (u.id)}
						<option value={u.id}>{u.name} ({u.email})</option>
					{/each}
				</select>
			</div>
			<div class="flex flex-col gap-1">
				<label class="label" for="audit-action">{m.audit_filter_action()}</label>
				<select
					id="audit-action"
					name="action"
					class="select w-full font-mono select-sm"
					value={data.filters.action ?? ''}
				>
					<option value="">{m.audit_filter_any_action()}</option>
					{#each data.options.actions as a (a)}
						<option value={a}>{a}.*</option>
					{/each}
				</select>
			</div>
			<div class="flex flex-col gap-1">
				<label class="label" for="audit-target">{m.audit_filter_target()}</label>
				<select
					id="audit-target"
					name="target"
					class="select w-full font-mono select-sm"
					value={data.filters.targetType ?? ''}
				>
					<option value="">{m.audit_filter_any_target()}</option>
					{#each data.options.targetTypes as t (t)}
						<option value={t}>{t}</option>
					{/each}
				</select>
			</div>
			<div class="flex flex-col gap-1">
				<label class="label" for="audit-from">{m.audit_filter_from()}</label>
				<input
					id="audit-from"
					type="date"
					name="from"
					class="input w-full font-mono input-sm"
					value={data.filters.from ?? ''}
					max={data.filters.to ?? undefined}
				/>
			</div>
			<div class="flex flex-col gap-1">
				<label class="label" for="audit-to">{m.audit_filter_to()}</label>
				<input
					id="audit-to"
					type="date"
					name="to"
					class="input w-full font-mono input-sm"
					value={data.filters.to ?? ''}
					min={data.filters.from ?? undefined}
				/>
			</div>
		</fieldset>
		<div class="mt-2 flex flex-wrap items-center gap-2">
			<button class="btn btn-sm">
				<Filter class="size-4" aria-hidden="true" />
				{m.audit_filter_apply()}
			</button>
			{#if filtered}
				<a class="btn btn-ghost btn-sm" href={resolve('/audit')}>
					<CircleX class="size-4" aria-hidden="true" />
					{m.common_clear_filters()}
				</a>
			{/if}
			{#if data.scoped}
				<span class="inline-flex items-center gap-1 text-xs text-base-content/70">
					<Info class="size-3.5" aria-hidden="true" />
					{m.audit_scope_note()}
				</span>
			{/if}
		</div>
	</form>

	{#if data.entries.length === 0}
		<div
			class="flex flex-col items-center gap-1 rounded-box border border-dashed border-base-300 px-4 py-10 text-center"
		>
			<SearchX class="size-6 text-base-content/50" aria-hidden="true" />
			<p class="font-medium">{m.audit_empty_title()}</p>
			<p class="max-w-md text-sm text-base-content/70">{m.audit_empty_hint()}</p>
			{#if data.scoped}<p class="max-w-md text-xs text-base-content/60">
					{m.audit_empty_scope()}
				</p>{/if}
		</div>
	{:else}
		<div class="max-w-full overflow-x-auto rounded-box border border-base-300">
			<table class="table table-sm">
				<thead>
					<tr>
						<th>{m.audit_col_time()}</th>
						<th>{m.audit_col_user()}</th>
						<th>{m.audit_col_action()}</th>
						<th>{m.audit_col_target()}</th>
						<th>{m.audit_col_ip()}</th>
						<th>{m.audit_col_details()}</th>
					</tr>
				</thead>
				<tbody>
					{#each data.entries as e (e.id)}
						{@const href = targetHref(e.targetType, e.targetId)}
						<tr class="align-top hover:bg-base-200">
							<td class="whitespace-nowrap">
								<div class="font-mono text-sm tabular-nums">{dateTime(e.ts)}</div>
								<div class="text-xs text-base-content/60">{relativeTime(e.ts)}</div>
							</td>
							<td class="min-w-40">
								{#if e.userName || e.userEmail}
									<div class="text-sm">{e.userName ?? e.userEmail}</div>
									{#if e.userName && e.userEmail}<div class="text-xs text-base-content/60">
											{e.userEmail}
										</div>{/if}
								{:else}
									<span class="text-base-content/60">{m.audit_system()}</span>
								{/if}
							</td>
							<td
								><span class="badge badge-ghost font-mono badge-sm whitespace-nowrap"
									>{e.action}</span
								></td
							>
							<td class="min-w-36">
								{#if e.targetType}
									<div class="font-mono text-xs text-base-content/60">{e.targetType}</div>
									{#if href}
										<a class="link font-mono text-xs link-hover" {href} title={e.targetId}
											>{e.targetId?.slice(0, 8)}</a
										>
									{:else if e.targetId}
										<span class="font-mono text-xs" title={e.targetId}
											>{e.targetId.slice(0, 12)}</span
										>
									{/if}
								{:else}
									<span class="text-base-content/50">—</span>
								{/if}
							</td>
							<td class="font-mono text-xs whitespace-nowrap tabular-nums">{e.ip ?? '—'}</td>
							<td><AuditDetails details={e.details} /></td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}

	<div class="flex flex-wrap items-center justify-between gap-2">
		<span class="font-mono text-xs text-base-content/70 tabular-nums"
			>{m.audit_count({ count: data.total })}</span
		>
		<Pager page={data.page} pageSize={data.pageSize} total={data.total} />
	</div>
</div>
