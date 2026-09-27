<!-- Inventory tab: which boards have package X, in which version; install/remove across the fleet. -->
<script lang="ts">
	import { resolve } from '$app/paths';
	import { PackageMinus, PackagePlus, PackageSearch, Search, X } from '@lucide/svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import DeviceStatus from '$lib/components/DeviceStatus.svelte';
	import { m } from '$lib/paraglide/messages';
	import type { packageDetail, searchPackages } from '$lib/server/software/queries';
	import PackageActionDialog from './PackageActionDialog.svelte';

	let {
		inventory,
		totalBoards,
		canCommand,
		canManage
	}: {
		inventory: {
			q: string;
			results: Awaited<ReturnType<typeof searchPackages>>;
			detail: Awaited<ReturnType<typeof packageDetail>> | null;
		};
		totalBoards: number;
		canCommand: boolean;
		canManage: boolean;
	} = $props();

	const selected = new SvelteSet<string>();
	let pkgDlg = $state<ReturnType<typeof PackageActionDialog>>();

	const detail = $derived(inventory.detail);
	// Reset the selection whenever another package is opened.
	$effect(() => {
		void detail?.name;
		selected.clear();
	});

	function pct(n: number) {
		return totalBoards ? Math.round((n / totalBoards) * 100) : 0;
	}

	function query(pkg: string) {
		const params: Record<string, string> = { tab: 'inventory', pkg };
		if (inventory.q) params.q = inventory.q;
		return new URLSearchParams(params).toString();
	}

	const allSelected = $derived(
		!!detail && detail.boards.length > 0 && detail.boards.every((b) => selected.has(b.id))
	);
</script>

<div class="flex flex-col gap-3">
	<form method="GET" class="flex flex-wrap items-end gap-2" data-sveltekit-keepfocus role="search">
		<input type="hidden" name="tab" value="inventory" />
		<label class="input w-full max-w-md input-sm">
			<Search class="size-4 opacity-60" aria-hidden="true" />
			<span class="sr-only">{m.software_inventory_search_label()}</span>
			<input
				type="search"
				name="q"
				class="grow font-mono"
				placeholder="libreoffice, firefox-esr, eta-…"
				value={inventory.q}
				maxlength="100"
				autocomplete="off"
			/>
		</label>
		<button type="submit" class="btn btn-sm">{m.common_search()}</button>
		{#if inventory.q}
			<a class="btn btn-ghost btn-sm" href="{resolve('/software')}?tab=inventory">
				<X class="size-4" aria-hidden="true" />
				{m.common_clear_filters()}
			</a>
		{/if}
	</form>

	<div class="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
		<section class="min-w-0" aria-labelledby="inventory-results-title">
			<h2 id="inventory-results-title" class="pb-2 font-semibold">
				{inventory.q
					? m.software_inventory_results_for({ q: inventory.q })
					: m.software_inventory_top()}
				<span class="font-mono text-sm font-normal text-base-content/70 tabular-nums"
					>{inventory.results.length}</span
				>
			</h2>
			{#if inventory.results.length === 0}
				<div role="status" class="rounded-box border border-base-300 p-3 text-sm">
					<p>
						{inventory.q
							? m.software_inventory_no_match({ q: inventory.q })
							: m.software_inventory_no_data()}
					</p>
					{#if inventory.q}
						<a class="link text-sm" href="{resolve('/software')}?tab=inventory"
							>{m.common_clear_filters()}</a
						>
					{/if}
				</div>
			{:else}
				<div
					class="max-h-[70vh] max-w-full overflow-x-auto overflow-y-auto rounded-box border border-base-300"
				>
					<table class="table table-pin-rows table-sm">
						<thead>
							<tr>
								<th>{m.software_col_package()}</th>
								<th class="text-right">{m.software_col_boards()}</th>
								<th class="w-28 max-sm:hidden">{m.software_col_coverage()}</th>
								<th class="text-right">{m.software_col_versions()}</th>
							</tr>
						</thead>
						<tbody>
							{#each inventory.results as r (r.name)}
								{@const active = detail?.name === r.name}
								<tr class={active ? 'bg-base-200' : 'hover:bg-base-200/60'}>
									<td>
										<a
											class="link font-mono text-xs {active ? 'font-semibold' : 'link-hover'}"
											href="{resolve('/software')}?{query(r.name)}"
											aria-current={active ? 'true' : undefined}
											data-sveltekit-noscroll>{r.name}</a
										>
									</td>
									<td class="text-right font-mono tabular-nums">{r.boards}</td>
									<td class="max-sm:hidden">
										<progress
											class="progress w-20"
											value={r.boards}
											max={totalBoards}
											aria-label={m.software_inventory_coverage_label({ pct: pct(r.boards) })}
										></progress>
									</td>
									<td class="text-right font-mono tabular-nums">{r.versions}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		</section>

		<section class="min-w-0" aria-labelledby="inventory-detail-title">
			{#if !detail}
				<h2 id="inventory-detail-title" class="sr-only">{m.software_inventory_detail_title()}</h2>
				<div
					class="flex h-full min-h-40 flex-col items-center justify-center gap-2 rounded-box border border-dashed border-base-300 p-6 text-center text-sm text-base-content/70"
				>
					<PackageSearch class="size-6" aria-hidden="true" />
					<p>{m.software_inventory_pick()}</p>
				</div>
			{:else}
				<div class="flex flex-wrap items-center justify-between gap-2 pb-2">
					<h2 id="inventory-detail-title" class="font-semibold">
						<span class="font-mono">{detail.name}</span>
						<span class="font-mono text-sm font-normal text-base-content/70 tabular-nums">
							· {m.software_inventory_installed_on({
								count: detail.boards.length,
								total: totalBoards
							})}
						</span>
					</h2>
					<div class="flex flex-wrap gap-2">
						{#if canCommand && detail.missingDeviceIds.length}
							<button
								type="button"
								class="btn btn-sm"
								onclick={() =>
									pkgDlg?.open({
										kind: 'apt_install',
										packages: [detail.name],
										deviceIds: detail.missingDeviceIds,
										context: m.software_inventory_install_context({ name: detail.name })
									})}
							>
								<PackagePlus class="size-4" aria-hidden="true" />
								{m.software_inventory_install_missing({ count: detail.missingDeviceIds.length })}
							</button>
						{/if}
						{#if canManage && detail.boards.length}
							<button
								type="button"
								class="btn btn-sm"
								disabled={selected.size === 0}
								onclick={() =>
									pkgDlg?.open({
										kind: 'apt_remove',
										packages: [detail.name],
										deviceIds: [...selected],
										context: m.software_inventory_remove_context({ name: detail.name })
									})}
							>
								<PackageMinus class="size-4" aria-hidden="true" />
								{m.software_inventory_remove_selected({ count: selected.size })}
							</button>
						{/if}
					</div>
				</div>

				<div
					class="mb-3 flex flex-wrap gap-x-4 gap-y-1 border-y border-base-300 py-2 text-sm"
					aria-label={m.software_col_versions()}
				>
					{#each detail.versions as v (v.version)}
						<span class="inline-flex items-center gap-1.5">
							<span class="font-mono text-xs">{v.version}</span>
							<span class="badge badge-ghost font-mono badge-sm tabular-nums">{v.boards}</span>
						</span>
					{/each}
				</div>

				{#if detail.boards.length === 0}
					<p class="rounded-box border border-base-300 p-3 text-sm text-base-content/70">
						{m.software_inventory_none_installed({ name: detail.name })}
					</p>
				{:else}
					<div
						class="max-h-[60vh] max-w-full overflow-x-auto overflow-y-auto rounded-box border border-base-300"
					>
						<table class="table table-pin-rows table-sm">
							<thead>
								<tr>
									{#if canManage}
										<th class="w-8">
											<input
												type="checkbox"
												class="checkbox checkbox-sm"
												aria-label={m.software_select_all()}
												checked={allSelected}
												onchange={(e) => {
													for (const b of detail.boards) {
														if (e.currentTarget.checked) selected.add(b.id);
														else selected.delete(b.id);
													}
												}}
											/>
										</th>
									{/if}
									<th>{m.software_col_board()}</th>
									<th>{m.software_col_location()}</th>
									<th class="max-md:hidden">{m.software_col_status()}</th>
									<th>{m.software_col_version()}</th>
								</tr>
							</thead>
							<tbody>
								{#each detail.boards as b (b.id)}
									<tr class="hover:bg-base-200/60">
										{#if canManage}
											<td>
												<input
													type="checkbox"
													class="checkbox checkbox-sm"
													aria-label={m.software_select_board({ board: b.name })}
													checked={selected.has(b.id)}
													onchange={(e) =>
														e.currentTarget.checked ? selected.add(b.id) : selected.delete(b.id)}
												/>
											</td>
										{/if}
										<td
											><a class="link font-medium link-hover" href={resolve(`/devices/${b.id}`)}
												>{b.name}</a
											></td
										>
										<td class="text-sm">
											{b.schoolName}{#if b.roomName}<span class="text-base-content/60">
													· {b.roomName}</span
												>{/if}
										</td>
										<td class="max-md:hidden"><DeviceStatus deviceId={b.id} status={b.status} /></td
										>
										<td class="font-mono text-xs">{b.version}</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				{/if}
			{/if}
		</section>
	</div>
</div>

{#if canCommand}
	<PackageActionDialog bind:this={pkgDlg} onsent={() => selected.clear()} />
{/if}
