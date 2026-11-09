<script lang="ts">
	import {
		ArrowDown,
		ArrowUp,
		ChevronLeft,
		ChevronRight,
		CircleSlash,
		Lock,
		MessageSquare,
		Package,
		Power,
		RotateCw,
		SearchX,
		SquareTerminal,
		TriangleAlert,
		Ellipsis,
		CirclePlus,
		Film,
		Upload
	} from '@lucide/svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { goto, invalidate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import CommandDialog from '$lib/components/CommandDialog.svelte';
	import DeviceStatus from '$lib/components/DeviceStatus.svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import FleetFilters from '$lib/components/devices/FleetFilters.svelte';
	import MetricValue from '$lib/components/devices/MetricValue.svelte';
	import {
		activeFilterCount,
		PAGE_SIZE,
		filtersToSearch,
		pageCount,
		pageWindow,
		schoolOnlyTarget,
		toggleSort,
		withFilters,
		type DeviceFilters,
		type SortKey
	} from '$lib/components/devices/filters';
	import { metricFlags, metricsFromSnapshot, type Metrics } from '$lib/components/devices/metrics';
	import { deviceHref, devicesHref, placeLabel } from '$lib/components/devices/nav';
	import { number, relativeTime } from '$lib/format';
	import { m } from '$lib/paraglide/messages';
	import type { CommandKind } from '$lib/protocol';
	import { live } from '$lib/realtime.svelte';
	import type { JobTarget } from '$lib/server/db/schema/fleet';
	import { toasts } from '$lib/toast.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const pages = $derived(pageCount(data.total));
	const firstRow = $derived(data.total === 0 ? 0 : (data.filters.page - 1) * PAGE_SIZE + 1);
	const lastRow = $derived(Math.min(data.total, data.filters.page * PAGE_SIZE));
	const narrowing = $derived(activeFilterCount(data.filters));

	function go(next: DeviceFilters) {
		goto(devicesHref(next), { keepFocus: true, noScroll: true });
	}

	// A live status/filter change can shrink the result below the current page. Land on the last
	// valid page instead of leaving the table empty while the pagination says there are rows.
	$effect(() => {
		if (data.filters.page > pages) {
			goto(devicesHref(withFilters(data.filters, { page: pages })), {
				keepFocus: true,
				noScroll: true,
				replaceState: true
			});
		}
	});

	// ---- live patches (telemetry/inventory) keyed by device id --------------------------
	const liveMetrics = $state<Record<string, Metrics>>({});
	const liveUpdates = $state<Record<string, number>>({});
	let now = $state(Date.now());

	$effect(() => {
		let statusTimer: ReturnType<typeof setTimeout> | undefined;
		const off = live.on((e) => {
			if (e.type === 'device.telemetry') {
				liveMetrics[e.deviceId] = {
					cpuPct: e.cpuPct,
					memPct: e.memPct,
					diskPct: e.diskPct,
					tempC: e.tempC,
					activeUser: e.activeUser
				};
			} else if (e.type === 'device.inventory') {
				liveUpdates[e.deviceId] = e.upgradableCount;
			} else if (e.type === 'device.status') {
				// The badge is patched by live.statusOf immediately; re-run the server sort so the
				// board actually moves between the online and offline groups and the strip counts
				// and pagination follow. Debounced for a fleet-wide reconnect burst.
				clearTimeout(statusTimer);
				statusTimer = setTimeout(() => invalidate('app:devices'), 400);
			}
		});
		return () => {
			clearTimeout(statusTimer);
			off();
		};
	});

	$effect(() => {
		const t = setInterval(() => (now = Date.now()), 30_000);
		return () => clearInterval(t);
	});

	const rows = $derived(
		data.devices.map((d) => {
			const metrics = liveMetrics[d.id] ?? metricsFromSnapshot(d.telemetry);
			return {
				...d,
				metrics,
				// Offline boards keep their last telemetry in the DB; the list shows "—" instead.
				online: live.statusOf(d.id, d.status) === 'online',
				flags: metricFlags(metrics),
				updates: liveUpdates[d.id] ?? d.upgradableCount,
				place: placeLabel(d.roomBlock, d.roomFloor, d.roomName)
			};
		})
	);

	// ---- selection ----------------------------------------------------------------------
	const selected = new SvelteSet<string>();
	let allMatching = $state(false);
	const pageKey = $derived(filtersToSearch(data.filters) + '|' + data.schoolId);

	$effect(() => {
		void pageKey;
		selected.clear();
		allMatching = false;
	});

	const pageIds = $derived(rows.filter((r) => !r.revokedAt).map((r) => r.id));
	const allOnPage = $derived(pageIds.length > 0 && pageIds.every((id) => selected.has(id)));
	const someOnPage = $derived(!allOnPage && pageIds.some((id) => selected.has(id)));
	const selectionCount = $derived(allMatching ? data.total : selected.size);

	function togglePage(checked: boolean) {
		allMatching = false;
		for (const id of pageIds) {
			if (checked) selected.add(id);
			else selected.delete(id);
		}
	}

	function toggleOne(id: string, checked: boolean) {
		allMatching = false;
		if (checked) selected.add(id);
		else selected.delete(id);
	}

	function clearSelection() {
		selected.clear();
		allMatching = false;
	}

	// ---- bulk commands ------------------------------------------------------------------
	let dialog = $state<ReturnType<typeof CommandDialog>>();
	let target = $state<JobTarget>({ deviceIds: [] });
	let targetCount = $state(0);
	let resolving = $state(false);

	async function openBulk(kind?: CommandKind) {
		if (allMatching) {
			const school = schoolOnlyTarget(data.filters, data.schoolId);
			if (school) {
				target = { schoolIds: [school] };
				targetCount = data.total;
			} else {
				resolving = true;
				try {
					const search = filtersToSearch({ ...data.filters, page: 1 });
					const res = await fetch(`/api/devices/ids${search ? `?${search}` : ''}`);
					if (!res.ok) throw new Error(await res.text());
					const { ids } = (await res.json()) as { ids: string[] };
					target = { deviceIds: ids };
					targetCount = ids.length;
				} catch (err) {
					toasts.push('error', m.devices_resolve_failed({ error: (err as Error).message }));
					return;
				} finally {
					resolving = false;
				}
			}
		} else {
			target = { deviceIds: [...selected] };
			targetCount = selected.size;
		}
		if (targetCount === 0) return;
		dialog?.open(kind);
	}

	const bulkActions: { kind: CommandKind; label: () => string; icon: typeof Lock }[] = [
		{ kind: 'message', label: m.cmd_kind_message, icon: MessageSquare },
		{ kind: 'push_file', label: m.cmd_kind_push_file, icon: Upload },
		{ kind: 'play_video', label: m.cmd_kind_play_video, icon: Film },
		{ kind: 'play_video_url', label: m.cmd_kind_play_video_url, icon: Film },
		{ kind: 'lock_screen', label: m.cmd_kind_lock_screen, icon: Lock },
		{ kind: 'reboot', label: m.cmd_kind_reboot, icon: RotateCw },
		{ kind: 'shutdown', label: m.cmd_kind_shutdown, icon: Power },
		{ kind: 'apt_upgrade', label: m.cmd_kind_apt_upgrade, icon: Package },
		{ kind: 'run_script', label: m.cmd_kind_run_script, icon: SquareTerminal }
	];

	// "All boards in every school I can see" for fleet-wide file/video pushes.
	async function openAll(kind: CommandKind) {
		resolving = true;
		try {
			const res = await fetch('/api/devices/ids?all=1');
			if (!res.ok) throw new Error(await res.text());
			const { ids } = (await res.json()) as { ids: string[] };
			target = { deviceIds: ids };
			targetCount = ids.length;
		} catch (err) {
			toasts.push('error', m.devices_resolve_failed({ error: (err as Error).message }));
			return;
		} finally {
			resolving = false;
		}
		if (targetCount === 0) return;
		dialog?.open(kind);
	}

	// ---- table headers ------------------------------------------------------------------
	const columns: { key: SortKey | null; label: () => string; class?: string }[] = [
		{ key: 'status', label: m.devices_col_status },
		{ key: 'name', label: m.devices_col_board },
		{ key: 'etap', label: m.devices_col_etap },
		{ key: 'cpu', label: m.devices_col_cpu, class: 'text-right' },
		{ key: 'mem', label: m.devices_col_mem, class: 'text-right' },
		{ key: 'disk', label: m.devices_col_disk, class: 'text-right' },
		{ key: 'temp', label: m.devices_col_temp, class: 'text-right' },
		{ key: null, label: m.devices_col_teacher },
		{ key: 'updates', label: m.devices_col_updates, class: 'text-right' },
		{ key: 'lastSeen', label: m.devices_col_last_seen }
	];

	function ariaSort(key: SortKey | null) {
		if (!key || data.filters.sort !== key) return undefined;
		return data.filters.dir === 'asc' ? 'ascending' : 'descending';
	}

	const strip = $derived([
		{
			label: m.devices_strip_total(),
			value: data.strip.total,
			href: devicesHref(withFilters(data.filters, { status: null, updates: false }))
		},
		{
			label: m.status_online(),
			value: data.strip.online,
			href: devicesHref(withFilters(data.filters, { status: 'online' }))
		},
		{
			label: m.status_offline(),
			value: data.strip.offline,
			href: devicesHref(withFilters(data.filters, { status: 'offline' }))
		},
		{ label: m.devices_strip_in_use(), value: data.strip.inUse, href: null },
		{
			label: m.devices_strip_updates(),
			value: data.strip.updates,
			href: devicesHref(withFilters(data.filters, { updates: true }))
		},
		{
			label: m.devices_strip_disk_high(),
			value: data.strip.diskHigh,
			href: devicesHref(withFilters(data.filters, { sort: 'disk', dir: 'desc' }))
		}
	]);
</script>

<svelte:head><title>{m.nav_devices()} · {m.app_name()}</title></svelte:head>

<div class="flex flex-col gap-3">
	<PageHeader title={m.nav_devices()} subtitle={m.devices_subtitle()}>
		{#snippet actions()}
			<a href={resolve('/enrollment')} class="btn btn-sm">
				<CirclePlus class="size-4" aria-hidden="true" />
				{m.devices_add_boards()}
			</a>
			{#if data.permissions.command}
				<button
					type="button"
					class="btn btn-sm"
					disabled={resolving}
					onclick={() => openAll('push_file')}
				>
					<Upload class="size-4" aria-hidden="true" />
					{m.cmd_kind_push_file()}
				</button>
				<button
					type="button"
					class="btn btn-sm"
					disabled={resolving}
					onclick={() => openAll('play_video')}
				>
					<Film class="size-4" aria-hidden="true" />
					{m.cmd_kind_play_video()}
				</button>
			{/if}
		{/snippet}
	</PageHeader>

	<!-- status strip: counts for the school in scope, each one a filter shortcut -->
	<dl class="grid grid-cols-3 border-t border-l border-base-300 sm:grid-cols-6">
		{#each strip as s, i (i)}
			<div class="border-r border-b border-base-300 px-3 py-2">
				<dt class="text-xs text-base-content/70">{s.label}</dt>
				<dd class="font-mono text-lg font-semibold tabular-nums">
					{#if s.href}
						<a href={s.href} class="link link-hover">{number(s.value)}</a>
					{:else}
						{number(s.value)}
					{/if}
				</dd>
			</div>
		{/each}
	</dl>

	<FleetFilters
		filters={data.filters}
		schoolId={data.schoolId}
		schools={data.schools}
		options={data.options}
		onapply={go}
	/>

	<!-- selection / bulk bar -->
	{#if data.permissions.command && selectionCount > 0}
		<div
			class="sticky top-12 z-10 flex flex-wrap items-center gap-2 rounded-box border border-base-300 bg-base-200 px-3 py-2"
			role="region"
			aria-label={m.devices_bulk_region()}
		>
			<span class="text-sm font-medium">
				{#if allMatching}
					{m.devices_selected_all_matching({ count: data.total })}
				{:else}
					{m.devices_selected_on_page({ count: selected.size })}
				{/if}
			</span>
			{#if allOnPage && !allMatching && data.total > pageIds.length}
				<button
					type="button"
					class="btn btn-ghost underline btn-xs"
					onclick={() => (allMatching = true)}
				>
					{m.devices_select_all_matching({ count: data.total })}
				</button>
			{/if}
			<button type="button" class="btn btn-ghost btn-xs" onclick={clearSelection}
				>{m.devices_clear_selection()}</button
			>
			<div class="flex flex-wrap items-center gap-1 sm:ms-auto">
				{#if resolving}<span
						class="loading loading-xs loading-spinner"
						aria-label={m.common_loading()}
					></span>{/if}
				{#each bulkActions as a (a.kind)}
					<button
						type="button"
						class="btn btn-sm"
						disabled={resolving}
						onclick={() => openBulk(a.kind)}
					>
						<a.icon class="size-4" aria-hidden="true" />
						<span class="max-lg:sr-only">{a.label()}</span>
					</button>
				{/each}
				<button type="button" class="btn btn-sm" disabled={resolving} onclick={() => openBulk()}>
					<Ellipsis class="size-4" aria-hidden="true" />
					{m.devices_bulk_more()}
				</button>
			</div>
		</div>
	{/if}

	{#if data.total === 0}
		<div
			class="flex flex-col items-center gap-2 rounded-box border border-dashed border-base-300 px-4 py-10 text-center"
		>
			{#if narrowing > 0}
				<SearchX class="size-8 text-base-content/50" aria-hidden="true" />
				<p class="font-medium">{m.devices_no_match_title()}</p>
				<p class="max-w-md text-sm text-base-content/70">{m.devices_no_match_body()}</p>
				<a
					class="btn btn-sm"
					href={devicesHref({
						...data.filters,
						q: '',
						room: null,
						group: null,
						status: null,
						etap: null,
						agent: null,
						updates: false,
						page: 1
					})}
				>
					{m.common_clear_filters()}
				</a>
			{:else}
				<CircleSlash class="size-8 text-base-content/50" aria-hidden="true" />
				<p class="font-medium">{m.devices_empty_title()}</p>
				<p class="max-w-md text-sm text-base-content/70">{m.devices_empty_body()}</p>
				{#if data.permissions.enroll}
					<a class="btn btn-primary btn-sm" href={resolve('/enrollment')}>
						<CirclePlus class="size-4" aria-hidden="true" />
						{m.devices_add_boards()}
					</a>
				{/if}
			{/if}
		</div>
	{:else}
		<!-- desktop: dense table -->
		<div class="hidden max-w-full overflow-x-auto rounded-box border border-base-300 md:block">
			<table class="table table-sm">
				<thead>
					<tr>
						{#if data.permissions.command}
							<th class="w-8">
								<input
									type="checkbox"
									class="checkbox checkbox-sm"
									aria-label={m.devices_select_page()}
									checked={allOnPage}
									indeterminate={someOnPage}
									onchange={(e) => togglePage((e.currentTarget as HTMLInputElement).checked)}
								/>
							</th>
						{/if}
						{#each columns as c (c.label)}
							<th class={c.class} aria-sort={ariaSort(c.key)}>
								{#if c.key}
									{@const key = c.key}
									<button
										type="button"
										class="inline-flex items-center gap-1 hover:text-base-content"
										onclick={() => go(toggleSort(data.filters, key))}
									>
										{c.label()}
										{#if data.filters.sort === key}
											{#if data.filters.dir === 'asc'}<ArrowUp
													class="size-3"
													aria-hidden="true"
												/>{:else}<ArrowDown class="size-3" aria-hidden="true" />{/if}
										{/if}
									</button>
								{:else}
									{c.label()}
								{/if}
							</th>
						{/each}
					</tr>
				</thead>
				<tbody>
					{#each rows as d (d.id)}
						<tr
							class={[
								'hover:bg-base-200',
								selected.has(d.id) || (allMatching && !d.revokedAt) ? 'bg-base-200' : ''
							]}
						>
							{#if data.permissions.command}
								<td>
									<input
										type="checkbox"
										class="checkbox checkbox-sm"
										aria-label={m.devices_select_one({ name: d.name })}
										disabled={!!d.revokedAt}
										checked={allMatching ? !d.revokedAt : selected.has(d.id)}
										onchange={(e) => toggleOne(d.id, (e.currentTarget as HTMLInputElement).checked)}
									/>
								</td>
							{/if}
							<td>
								{#if d.revokedAt}
									<span class="badge gap-1 badge-ghost badge-sm"
										><CircleSlash
											class="size-3"
											aria-hidden="true"
										/>{m.devices_status_revoked()}</span
									>
								{:else}
									<DeviceStatus deviceId={d.id} status={d.status} />
								{/if}
							</td>
							<td class="min-w-48">
								<a href={deviceHref(d.id)} class="link font-medium link-hover">{d.name}</a>
								{#if d.openAlerts > 0}
									<a
										href={deviceHref(d.id, 'events')}
										class="ms-1 badge gap-0.5 badge-soft font-mono badge-xs tabular-nums badge-warning"
										title={m.devices_open_alerts({ count: d.openAlerts })}
									>
										<TriangleAlert class="size-3" aria-hidden="true" />{d.openAlerts}
										<span class="sr-only">{m.devices_open_alerts({ count: d.openAlerts })}</span>
									</a>
								{/if}
								<div class="text-xs text-base-content/70">
									{d.place}{#if !data.schoolId}<span> — {d.schoolName}</span>{/if}
								</div>
							</td>
							<td class="font-mono tabular-nums">{d.etapVersion ?? '—'}</td>
							<td class="text-right"
								><MetricValue
									value={d.online ? d.metrics?.cpuPct : null}
									label={m.devices_col_cpu()}
								/></td
							>
							<td class="text-right"
								><MetricValue
									value={d.online ? d.metrics?.memPct : null}
									label={m.devices_col_mem()}
								/></td
							>
							<td class="text-right">
								<MetricValue
									value={d.metrics?.diskPct}
									high={d.flags.disk}
									flag={m.devices_flag_disk()}
									label={m.devices_col_disk()}
								/>
							</td>
							<td class="text-right">
								<MetricValue
									value={d.online ? d.metrics?.tempC : null}
									unit="°C"
									high={d.flags.temp}
									flag={m.devices_flag_temp()}
									label={m.devices_col_temp()}
								/>
							</td>
							<td class="max-w-32 truncate">
								{#if d.metrics?.activeUser && live.statusOf(d.id, d.status) === 'online'}
									<span class="font-mono text-xs">{d.metrics.activeUser}</span>
								{:else}
									<span class="text-base-content/50">—</span>
								{/if}
							</td>
							<td class="text-right">
								{#if d.updates > 0}
									<span class="badge badge-soft font-mono badge-sm tabular-nums">{d.updates}</span>
								{:else}
									<span class="font-mono text-base-content/50 tabular-nums">0</span>
								{/if}
							</td>
							<td
								class="whitespace-nowrap text-base-content/80"
								title={d.lastSeenAt ? new Date(d.lastSeenAt).toISOString() : undefined}
							>
								{relativeTime(d.lastSeenAt, now)}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>

		<!-- mobile: list rows -->
		<ul class="list rounded-box border border-base-300 md:hidden">
			{#each rows as d (d.id)}
				<li class="list-row items-center gap-3 px-3 py-2">
					{#if data.permissions.command}
						<input
							type="checkbox"
							class="checkbox checkbox-sm"
							aria-label={m.devices_select_one({ name: d.name })}
							disabled={!!d.revokedAt}
							checked={allMatching ? !d.revokedAt : selected.has(d.id)}
							onchange={(e) => toggleOne(d.id, (e.currentTarget as HTMLInputElement).checked)}
						/>
					{/if}
					<div class="min-w-0">
						<a href={deviceHref(d.id)} class="block link truncate font-medium link-hover"
							>{d.name}</a
						>
						<div class="truncate text-xs text-base-content/70">{d.place}</div>
						<div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs">
							<span
								>CPU <MetricValue
									value={d.online ? d.metrics?.cpuPct : null}
									label={m.devices_col_cpu()}
								/></span
							>
							<span
								>{m.devices_col_disk()}
								<MetricValue
									value={d.metrics?.diskPct}
									high={d.flags.disk}
									flag={m.devices_flag_disk()}
									label={m.devices_col_disk()}
								/></span
							>
							<span
								><MetricValue
									value={d.online ? d.metrics?.tempC : null}
									unit="°C"
									high={d.flags.temp}
									flag={m.devices_flag_temp()}
									label={m.devices_col_temp()}
								/></span
							>
							{#if d.updates > 0}<span class="badge badge-soft badge-xs"
									>{m.devices_updates_count({ count: d.updates })}</span
								>{/if}
						</div>
					</div>
					<div class="flex flex-col items-end gap-0.5 text-xs">
						{#if d.revokedAt}
							<span class="badge badge-ghost badge-xs">{m.devices_status_revoked()}</span>
						{:else}
							<DeviceStatus deviceId={d.id} status={d.status} />
						{/if}
						<span class="text-base-content/70">{relativeTime(d.lastSeenAt, now)}</span>
					</div>
				</li>
			{/each}
		</ul>

		<!-- pagination -->
		<nav
			class="flex flex-wrap items-center justify-between gap-2 text-sm"
			aria-label={m.devices_pagination()}
		>
			<span class="text-base-content/70">
				{m.devices_range({ from: firstRow, to: lastRow, total: data.total })}
			</span>
			{#if pages > 1}
				<div class="join">
					<a
						class={['btn join-item btn-sm', data.filters.page <= 1 && 'btn-disabled']}
						href={devicesHref(
							withFilters(data.filters, { page: Math.max(1, data.filters.page - 1) })
						)}
						aria-label={m.common_previous()}
						aria-disabled={data.filters.page <= 1}
					>
						<ChevronLeft class="size-4" aria-hidden="true" />
					</a>
					{#each pageWindow(data.filters.page, pages) as p, i (i)}
						{#if p === '…'}
							<span class="btn btn-disabled join-item btn-sm" aria-hidden="true">…</span>
						{:else}
							<a
								class={[
									'btn join-item font-mono tabular-nums btn-sm',
									p === data.filters.page && 'btn-active'
								]}
								href={devicesHref(withFilters(data.filters, { page: p }))}
								aria-label={m.common_page_of({ page: p, pages })}
								aria-current={p === data.filters.page ? 'page' : undefined}
							>
								{p}
							</a>
						{/if}
					{/each}
					<a
						class={['btn join-item btn-sm', data.filters.page >= pages && 'btn-disabled']}
						href={devicesHref(
							withFilters(data.filters, { page: Math.min(pages, data.filters.page + 1) })
						)}
						aria-label={m.common_next()}
						aria-disabled={data.filters.page >= pages}
					>
						<ChevronRight class="size-4" aria-hidden="true" />
					</a>
				</div>
			{/if}
		</nav>
	{/if}
</div>

{#if data.permissions.command}
	<CommandDialog bind:this={dialog} {target} count={targetCount} onsent={clearSelection} />
{/if}
