<script lang="ts">
	import { ArrowUpCircle, PackageCheck, Search } from '@lucide/svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { number } from '$lib/format';
	import { m } from '$lib/paraglide/messages';
	import { toasts } from '$lib/toast.svelte';

	let {
		deviceId,
		deviceName,
		packages,
		upgradable,
		canCommand
	}: {
		deviceId: string;
		deviceName: string;
		packages: { name: string; version: string }[];
		upgradable: { name: string; current: string; candidate: string }[];
		canCommand: boolean;
	} = $props();

	const uid = $props.id();
	let query = $state('');
	const filtered = $derived.by(() => {
		const q = query.trim().toLowerCase();
		return q
			? packages.filter((p) => p.name.includes(q) || p.version.toLowerCase().includes(q))
			: packages;
	});
	const shown = $derived(filtered.slice(0, 500));

	const selected = new SvelteSet<string>();
	const allSelected = $derived(
		upgradable.length > 0 && upgradable.every((u) => selected.has(u.name))
	);

	let dialog = $state<HTMLDialogElement>();
	let pending = $state<string[]>([]);
	let sending = $state(false);

	function confirm(pkgs: string[]) {
		pending = pkgs;
		dialog?.showModal();
	}

	async function send() {
		sending = true;
		try {
			const res = await fetch('/api/commands', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					kind: 'apt_upgrade',
					args: { packages: pending },
					target: { deviceIds: [deviceId] },
					name: m.cmd_kind_apt_upgrade()
				})
			});
			if (!res.ok) {
				toasts.push('error', m.cmd_error_toast({ error: await res.text() }));
				return;
			}
			toasts.push('success', m.devices_sw_update_sent());
			selected.clear();
			dialog?.close();
		} finally {
			sending = false;
		}
	}
</script>

<div class="grid gap-4 xl:grid-cols-2">
	<section class="min-w-0 rounded-box border border-base-300" aria-labelledby="{uid}-upg">
		<header
			class="flex flex-wrap items-center justify-between gap-2 border-b border-base-300 px-3 py-2"
		>
			<h2 id="{uid}-upg" class="text-sm font-semibold">
				{m.devices_sw_upgradable()}
				<span class="badge badge-ghost font-mono badge-sm tabular-nums">{upgradable.length}</span>
			</h2>
			{#if canCommand && upgradable.length > 0}
				<div class="flex gap-1.5">
					<button
						type="button"
						class="btn btn-sm"
						disabled={selected.size === 0}
						onclick={() => confirm([...selected])}
					>
						{m.devices_sw_update_selected({ count: selected.size })}
					</button>
					<button type="button" class="btn btn-primary btn-sm" onclick={() => confirm([])}>
						<ArrowUpCircle class="size-4" aria-hidden="true" />
						{m.devices_sw_update_all()}
					</button>
				</div>
			{/if}
		</header>
		{#if upgradable.length === 0}
			<div
				class="flex flex-col items-center gap-1 px-3 py-8 text-center text-sm text-base-content/70"
			>
				<PackageCheck class="size-6" aria-hidden="true" />
				{m.devices_sw_up_to_date()}
			</div>
		{:else}
			<div class="max-h-[32rem] max-w-full overflow-x-auto overflow-y-auto">
				<table class="table table-pin-rows table-sm">
					<thead>
						<tr>
							{#if canCommand}
								<th class="w-8">
									<input
										type="checkbox"
										class="checkbox checkbox-sm"
										aria-label={m.devices_sw_select_all()}
										checked={allSelected}
										indeterminate={!allSelected && selected.size > 0}
										onchange={(e) => {
											const on = (e.currentTarget as HTMLInputElement).checked;
											for (const u of upgradable) {
												if (on) selected.add(u.name);
												else selected.delete(u.name);
											}
										}}
									/>
								</th>
							{/if}
							<th>{m.devices_sw_package()}</th>
							<th>{m.devices_sw_current()}</th>
							<th>{m.devices_sw_candidate()}</th>
						</tr>
					</thead>
					<tbody>
						{#each upgradable as u (u.name)}
							<tr class="hover:bg-base-200">
								{#if canCommand}
									<td>
										<input
											type="checkbox"
											class="checkbox checkbox-sm"
											aria-label={u.name}
											checked={selected.has(u.name)}
											onchange={(e) => {
												if ((e.currentTarget as HTMLInputElement).checked) selected.add(u.name);
												else selected.delete(u.name);
											}}
										/>
									</td>
								{/if}
								<td class="font-mono text-xs">{u.name}</td>
								<td class="font-mono text-xs text-base-content/70">{u.current}</td>
								<td class="font-mono text-xs">{u.candidate}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</section>

	<section class="min-w-0 rounded-box border border-base-300" aria-labelledby="{uid}-inst">
		<header
			class="flex flex-wrap items-center justify-between gap-2 border-b border-base-300 px-3 py-2"
		>
			<h2 id="{uid}-inst" class="text-sm font-semibold">
				{m.devices_sw_installed()}
				<span class="badge badge-ghost font-mono badge-sm tabular-nums"
					>{number(packages.length)}</span
				>
			</h2>
			<label class="input w-full input-sm sm:w-60">
				<Search class="size-4 opacity-60" aria-hidden="true" />
				<span class="sr-only">{m.devices_sw_search()}</span>
				<input type="search" class="grow" placeholder={m.devices_sw_search()} bind:value={query} />
			</label>
		</header>
		{#if packages.length === 0}
			<p class="px-3 py-8 text-center text-sm text-base-content/70">
				{m.devices_sw_no_inventory()}
			</p>
		{:else if filtered.length === 0}
			<p class="px-3 py-8 text-center text-sm text-base-content/70">
				{m.devices_sw_no_match({ query })}
			</p>
		{:else}
			<div class="max-h-[32rem] max-w-full overflow-x-auto overflow-y-auto">
				<table class="table table-pin-rows table-sm">
					<thead>
						<tr><th>{m.devices_sw_package()}</th><th>{m.devices_sw_version()}</th></tr>
					</thead>
					<tbody>
						{#each shown as p (p.name)}
							<tr
								><td class="font-mono text-xs">{p.name}</td><td
									class="font-mono text-xs text-base-content/80">{p.version}</td
								></tr
							>
						{/each}
					</tbody>
				</table>
			</div>
			{#if filtered.length > shown.length}
				<p class="border-t border-base-300 px-3 py-1.5 text-xs text-base-content/70">
					{m.devices_sw_truncated({ shown: shown.length, total: filtered.length })}
				</p>
			{/if}
		{/if}
	</section>
</div>

<dialog bind:this={dialog} class="modal modal-bottom sm:modal-middle" aria-labelledby="{uid}-dlg">
	<div class="modal-box">
		<h3 id="{uid}-dlg" class="text-lg font-semibold">{m.devices_sw_confirm_title()}</h3>
		<p class="py-2 text-sm">
			{#if pending.length === 0}
				{m.devices_sw_confirm_all({ name: deviceName, count: upgradable.length })}
			{:else}
				{m.devices_sw_confirm_some({ name: deviceName, count: pending.length })}
			{/if}
		</p>
		{#if pending.length > 0}
			<p class="max-h-32 overflow-auto font-mono text-xs text-base-content/80">
				{pending.join(' ')}
			</p>
		{/if}
		<p class="mt-2 text-xs text-base-content/70">{m.cmd_dialog_offline_note()}</p>
		<div class="modal-action">
			<form method="dialog"><button class="btn btn-sm">{m.common_cancel()}</button></form>
			<button type="button" class="btn btn-primary btn-sm" disabled={sending} onclick={send}>
				{#if sending}<span class="loading loading-xs loading-spinner" aria-hidden="true"
					></span>{/if}
				{m.devices_sw_confirm_send()}
			</button>
		</div>
	</div>
	<form method="dialog" class="modal-backdrop"><button>{m.common_close()}</button></form>
</dialog>
