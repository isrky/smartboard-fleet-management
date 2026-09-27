<!--
  Confirms and sends an apt command whose package list is already known
  (policy remediation, inventory install/remove, per-package upgrade).
  Posts to POST /api/commands like CommandDialog, but with the packages prefilled.
  Usage: <PackageActionDialog bind:this={dlg} />  then  dlg.open({ kind, packages, deviceIds, context })
-->
<script lang="ts">
	import { PackageMinus, PackagePlus, RefreshCw, Send, TriangleAlert } from '@lucide/svelte';
	import { commandKindLabel } from '$lib/labels';
	import { m } from '$lib/paraglide/messages';
	import { toasts } from '$lib/toast.svelte';

	type Kind = 'apt_install' | 'apt_remove' | 'apt_upgrade';
	type Request = {
		kind: Kind;
		/** Empty for apt_upgrade = full upgrade. */
		packages: string[];
		deviceIds: string[];
		/** Where the request comes from, shown in the dialog and used as the job name. */
		context: string;
	};

	let { onsent }: { onsent?: (result: { jobId: string | null; count: number }) => void } = $props();

	const uid = $props.id();
	let dialog = $state<HTMLDialogElement>();
	let req = $state<Request | null>(null);
	let confirmed = $state(false);
	let sending = $state(false);

	const needsConfirm = $derived(!!req && (req.kind === 'apt_remove' || req.deviceIds.length > 1));

	export function open(request: Request) {
		req = request;
		confirmed = false;
		dialog?.showModal();
	}

	async function send() {
		if (!req || (needsConfirm && !confirmed)) return;
		sending = true;
		try {
			const res = await fetch('/api/commands', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					kind: req.kind,
					args: { packages: req.packages },
					target: { deviceIds: req.deviceIds },
					name: `${commandKindLabel[req.kind]()} · ${req.context}`.slice(0, 200)
				})
			});
			if (!res.ok) {
				const text = await res.text();
				let message = text;
				try {
					message = JSON.parse(text).message ?? text;
				} catch {
					// plain text error
				}
				toasts.push('error', m.cmd_error_toast({ error: message }));
				return;
			}
			const result = await res.json();
			toasts.push('success', m.cmd_sent_toast({ count: result.count }));
			dialog?.close();
			onsent?.(result);
		} finally {
			sending = false;
		}
	}
</script>

<dialog bind:this={dialog} class="modal modal-bottom sm:modal-middle" aria-labelledby="{uid}-title">
	<div class="modal-box flex flex-col gap-3">
		{#if req}
			<div class="flex items-start gap-2">
				{#if req.kind === 'apt_install'}
					<PackagePlus class="mt-0.5 size-5 shrink-0" aria-hidden="true" />
				{:else if req.kind === 'apt_remove'}
					<PackageMinus class="mt-0.5 size-5 shrink-0" aria-hidden="true" />
				{:else}
					<RefreshCw class="mt-0.5 size-5 shrink-0" aria-hidden="true" />
				{/if}
				<div class="min-w-0">
					<h2 id="{uid}-title" class="text-lg font-semibold">{commandKindLabel[req.kind]()}</h2>
					<p class="text-sm text-base-content/70">{req.context}</p>
				</div>
			</div>

			<dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 border-y border-base-300 py-2 text-sm">
				<dt class="text-base-content/70">{m.software_action_boards()}</dt>
				<dd class="font-mono tabular-nums">{req.deviceIds.length}</dd>
				<dt class="text-base-content/70">{m.software_action_packages()}</dt>
				<dd class="flex flex-wrap gap-1">
					{#each req.packages as p (p)}
						<span class="badge badge-ghost font-mono badge-sm">{p}</span>
					{:else}
						<span>{m.software_action_full_upgrade()}</span>
					{/each}
				</dd>
			</dl>

			<p class="text-xs text-base-content/70">{m.cmd_dialog_offline_note()}</p>

			{#if needsConfirm}
				<div role="alert" class="alert alert-soft alert-warning">
					<TriangleAlert class="size-4" aria-hidden="true" />
					<label class="flex items-center gap-2 text-sm">
						<input type="checkbox" class="checkbox checkbox-sm" bind:checked={confirmed} />
						{req.kind === 'apt_remove'
							? m.software_action_confirm_remove({ count: req.deviceIds.length })
							: m.software_action_confirm_many({ count: req.deviceIds.length })}
					</label>
				</div>
			{/if}
		{/if}

		<div class="modal-action mt-0">
			<button type="button" class="btn btn-sm" onclick={() => dialog?.close()}
				>{m.cmd_dialog_cancel()}</button
			>
			<button
				type="button"
				class="btn btn-primary btn-sm"
				disabled={sending || (needsConfirm && !confirmed)}
				onclick={send}
			>
				{#if sending}
					<span class="loading loading-xs loading-spinner"></span>
				{:else}
					<Send class="size-4" aria-hidden="true" />
				{/if}
				{m.cmd_dialog_send()}
			</button>
		</div>
	</div>
	<form method="dialog" class="modal-backdrop"><button>{m.common_close()}</button></form>
</dialog>
