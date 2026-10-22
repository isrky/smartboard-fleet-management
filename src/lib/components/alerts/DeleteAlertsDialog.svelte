<!--
  Confirmation dialog that permanently deletes one or more alerts.
  <DeleteAlertsDialog bind:this={dlg} ondone={...} />  →  dlg.open(ids, title, body)
-->
<script lang="ts">
	import { Trash2 } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { m } from '$lib/paraglide/messages';
	import { toasts } from '$lib/toast.svelte';

	let { ondone }: { ondone?: (count: number) => void } = $props();

	let dialog = $state<HTMLDialogElement>();
	let ids = $state<string[]>([]);
	let title = $state('');
	let body = $state('');
	let busy = $state(false);

	export function open(targetIds: string[], t: string, b: string) {
		const unique = [...new Set(targetIds)];
		if (!unique.length) return;
		ids = unique;
		title = t;
		body = b;
		dialog?.showModal();
	}
</script>

<dialog bind:this={dialog} class="modal">
	<div class="modal-box max-w-md">
		<h3 class="text-base font-semibold">{title}</h3>
		<p class="py-3 text-sm text-base-content/80">{body}</p>
		<form
			method="POST"
			action="?/deleteAlerts"
			class="modal-action"
			use:enhance={() => {
				busy = true;
				return async ({ result, update }) => {
					busy = false;
					if (result.type === 'success') {
						const count = Number(result.data?.count ?? ids.length);
						toasts.push('success', m.alerts_deleted({ count }));
						ondone?.(count);
						dialog?.close();
					} else {
						toasts.push('error', m.alerts_error_generic());
					}
					await update({ reset: false });
				};
			}}
		>
			{#each ids as id (id)}<input type="hidden" name="id" value={id} />{/each}
			<button type="button" class="btn btn-sm" onclick={() => dialog?.close()}
				>{m.common_cancel()}</button
			>
			<button class="btn btn-error btn-sm" disabled={busy || ids.length === 0}>
				{#if busy}<span class="loading loading-xs loading-spinner"></span>{:else}<Trash2
						class="size-4"
						aria-hidden="true"
					/>{/if}
				{m.common_delete()}
			</button>
		</form>
	</div>
	<form method="dialog" class="modal-backdrop"><button>{m.common_close()}</button></form>
</dialog>
