<!--
  Confirmation dialog that posts a delete form action.
  <ConfirmDelete bind:this={dlg} action="?/deleteRule" ondone={...} />  →  dlg.open(id, title, body)
-->
<script lang="ts">
	import { Trash2 } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { m } from '$lib/paraglide/messages';
	import { toasts } from '$lib/toast.svelte';

	let { action, done }: { action: string; done: string } = $props();

	let dialog = $state<HTMLDialogElement>();
	let id = $state('');
	let title = $state('');
	let body = $state('');
	let busy = $state(false);

	export function open(targetId: string, t: string, b: string) {
		id = targetId;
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
			{action}
			class="modal-action"
			use:enhance={() => {
				busy = true;
				return async ({ result, update }) => {
					busy = false;
					if (result.type === 'success') {
						toasts.push('success', done);
						dialog?.close();
					} else toasts.push('error', m.alerts_error_generic());
					await update();
				};
			}}
		>
			<input type="hidden" name="id" value={id} />
			<button type="button" class="btn btn-sm" onclick={() => dialog?.close()}
				>{m.common_cancel()}</button
			>
			<button class="btn btn-error btn-sm" disabled={busy}>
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
