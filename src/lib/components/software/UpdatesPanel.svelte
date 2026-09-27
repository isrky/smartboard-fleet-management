<!-- Updates tab: boards with pending apt upgrades grouped by school, and the fleet's top upgradable packages. -->
<script lang="ts">
	import { resolve } from '$app/paths';
	import { ArrowRight, CircleCheck, RefreshCw } from '@lucide/svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import CommandDialog from '$lib/components/CommandDialog.svelte';
	import DeviceStatus from '$lib/components/DeviceStatus.svelte';
	import { m } from '$lib/paraglide/messages';
	import type { pendingUpdates } from '$lib/server/software/queries';
	import PackageActionDialog from './PackageActionDialog.svelte';

	let {
		updates,
		canCommand
	}: { updates: Awaited<ReturnType<typeof pendingUpdates>>; canCommand: boolean } = $props();

	const selected = new SvelteSet<string>();
	let target = $state<string[]>([]);
	let cmd = $state<ReturnType<typeof CommandDialog>>();
	let pkgDlg = $state<ReturnType<typeof PackageActionDialog>>();

	const allBoards = $derived(updates.schools.flatMap((s) => s.boards));
	const totalPending = $derived(allBoards.reduce((n, b) => n + b.pending, 0));
	const allSelected = $derived(allBoards.length > 0 && allBoards.every((b) => selected.has(b.id)));

	function toggleAll(on: boolean) {
		for (const b of allBoards) {
			if (on) selected.add(b.id);
			else selected.delete(b.id);
		}
	}

	function toggleSchool(ids: string[], on: boolean) {
		for (const id of ids) {
			if (on) selected.add(id);
			else selected.delete(id);
		}
	}

	function upgrade(ids: string[]) {
		target = ids;
		cmd?.open('apt_upgrade');
	}
</script>

<div class="grid gap-4 2xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
	<section class="min-w-0" aria-labelledby="updates-boards-title">
		<div class="flex flex-wrap items-center justify-between gap-2 pb-2">
			<h2 id="updates-boards-title" class="font-semibold">
				{m.software_updates_boards_title()}
				<span class="font-mono text-sm font-normal text-base-content/70 tabular-nums">
					{m.software_updates_boards_count({ boards: allBoards.length, updates: totalPending })}
				</span>
			</h2>
			{#if canCommand && allBoards.length}
				<div class="flex items-center gap-2">
					<span class="text-sm text-base-content/70" aria-live="polite">
						{m.software_selected_count({ count: selected.size })}
					</span>
					<button
						type="button"
						class="btn btn-primary btn-sm"
						disabled={selected.size === 0}
						onclick={() => upgrade([...selected])}
					>
						<RefreshCw class="size-4" aria-hidden="true" />
						{m.software_updates_update_selected()}
					</button>
				</div>
			{/if}
		</div>

		{#if allBoards.length === 0}
			<div role="status" class="alert alert-soft alert-success">
				<CircleCheck class="size-5" aria-hidden="true" />
				<div>
					<p class="font-medium">{m.software_updates_empty_title()}</p>
					<p class="text-sm">{m.software_updates_empty_body()}</p>
				</div>
			</div>
		{:else}
			<div class="max-w-full overflow-x-auto rounded-box border border-base-300">
				<table class="table table-sm">
					<thead>
						<tr>
							{#if canCommand}
								<th class="w-8">
									<input
										type="checkbox"
										class="checkbox checkbox-sm"
										aria-label={m.software_select_all()}
										checked={allSelected}
										onchange={(e) => toggleAll(e.currentTarget.checked)}
									/>
								</th>
							{/if}
							<th>{m.software_col_board()}</th>
							<th class="max-sm:hidden">{m.software_col_status()}</th>
							<th class="text-right">{m.software_col_pending()}</th>
							<th>{m.software_col_packages()}</th>
						</tr>
					</thead>
					{#each updates.schools as group (group.schoolId)}
						{@const ids = group.boards.map((b) => b.id)}
						{@const schoolPending = group.boards.reduce((n, b) => n + b.pending, 0)}
						<tbody>
							<tr class="bg-base-200">
								{#if canCommand}
									<td>
										<input
											type="checkbox"
											class="checkbox checkbox-sm"
											aria-label={m.software_select_school({ school: group.schoolName })}
											checked={ids.every((id) => selected.has(id))}
											onchange={(e) => toggleSchool(ids, e.currentTarget.checked)}
										/>
									</td>
								{/if}
								<th colspan="4" scope="rowgroup">
									<div class="flex flex-wrap items-center justify-between gap-2">
										<span>
											{group.schoolName}
											<span class="font-mono font-normal text-base-content/70 tabular-nums">
												· {m.software_updates_boards_count({
													boards: group.boards.length,
													updates: schoolPending
												})}
											</span>
										</span>
										{#if canCommand}
											<button type="button" class="btn btn-xs" onclick={() => upgrade(ids)}>
												<RefreshCw class="size-3.5" aria-hidden="true" />
												{m.software_updates_update_school({ count: group.boards.length })}
											</button>
										{/if}
									</div>
								</th>
							</tr>
							{#each group.boards as b (b.id)}
								<tr class="hover:bg-base-200/60">
									{#if canCommand}
										<td>
											<input
												type="checkbox"
												class="checkbox checkbox-sm"
												aria-label={m.software_select_board({ board: b.name })}
												checked={selected.has(b.id)}
												onchange={(e) => toggleSchool([b.id], e.currentTarget.checked)}
											/>
										</td>
									{/if}
									<td>
										<a class="link font-medium link-hover" href={resolve(`/devices/${b.id}`)}
											>{b.name}</a
										>
										<div class="font-mono text-xs text-base-content/60">{b.hostname}</div>
									</td>
									<td class="max-sm:hidden"><DeviceStatus deviceId={b.id} status={b.status} /></td>
									<td class="text-right font-mono tabular-nums">{b.pending}</td>
									<td class="max-w-72">
										<span class="font-mono text-xs break-words">
											{b.packages.slice(0, 4).join(', ')}{#if b.packages.length > 4}
												<span class="text-base-content/60"> +{b.packages.length - 4}</span>{/if}
										</span>
										{#if b.packages.length < b.pending}
											<span class="block text-xs text-base-content/60">
												{m.software_updates_not_itemized({ count: b.pending - b.packages.length })}
											</span>
										{/if}
									</td>
								</tr>
							{/each}
						</tbody>
					{/each}
				</table>
			</div>
		{/if}
	</section>

	<section class="min-w-0" aria-labelledby="updates-packages-title">
		<h2 id="updates-packages-title" class="pb-2 font-semibold">{m.software_updates_top_title()}</h2>
		{#if updates.topPackages.length === 0}
			<p class="rounded-box border border-base-300 p-3 text-sm text-base-content/70">
				{m.software_updates_top_empty()}
			</p>
		{:else}
			<div class="max-w-full overflow-x-auto rounded-box border border-base-300">
				<table class="table table-sm">
					<thead>
						<tr>
							<th>{m.software_col_package()}</th>
							<th class="text-right">{m.software_col_boards()}</th>
							<th>{m.software_col_version_change()}</th>
							{#if canCommand}<th><span class="sr-only">{m.common_actions()}</span></th>{/if}
						</tr>
					</thead>
					<tbody>
						{#each updates.topPackages as p (p.name + p.current + p.candidate)}
							<tr>
								<td class="font-mono text-xs">{p.name}</td>
								<td class="text-right font-mono tabular-nums">{p.boards}</td>
								<td class="font-mono text-xs">
									<span class="inline-flex flex-wrap items-center gap-1">
										<span class="text-base-content/70">{p.current}</span>
										<ArrowRight class="size-3" aria-label={m.software_to()} />
										<span>{p.candidate}</span>
									</span>
								</td>
								{#if canCommand}
									<td class="text-right">
										<button
											type="button"
											class="btn btn-xs"
											onclick={() =>
												pkgDlg?.open({
													kind: 'apt_upgrade',
													packages: [p.name],
													deviceIds: p.deviceIds,
													context: m.software_updates_package_context({
														name: p.name,
														candidate: p.candidate
													})
												})}
										>
											{m.software_updates_upgrade_package()}
										</button>
									</td>
								{/if}
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</section>
</div>

{#if canCommand}
	<CommandDialog
		bind:this={cmd}
		target={{ deviceIds: target }}
		count={target.length}
		onsent={() => selected.clear()}
	/>
	<PackageActionDialog bind:this={pkgDlg} />
{/if}
