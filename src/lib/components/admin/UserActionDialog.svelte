<!--
  Reset password / lock / delete for one user, each with its exact consequence spelled out.
  dlg.open('reset' | 'lock' | 'delete', user)
-->
<script lang="ts">
	import { Dices, KeyRound, Lock, Trash2 } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { m } from '$lib/paraglide/messages';
	import CopyField from './CopyField.svelte';
	import { generatePassword, settingsError } from './errors';
	import { submitWithToast } from './submit';
	import type { UserRow } from './types';

	type Mode = 'reset' | 'lock' | 'delete';

	const uid = $props.id();
	let dialog = $state<HTMLDialogElement>();
	let mode = $state<Mode>('reset');
	let target = $state<UserRow | null>(null);
	let password = $state('');
	let busy = $state(false);
	let confirmText = $state('');
	/** After a successful reset we keep the dialog open to show the new password once. */
	let resetDone = $state<string | null>(null);

	export function open(next: Mode, user: UserRow) {
		mode = next;
		target = user;
		password = generatePassword();
		confirmText = '';
		resetDone = null;
		dialog?.showModal();
	}

	const title = $derived(
		mode === 'reset'
			? m.settings_user_reset_title()
			: mode === 'lock'
				? m.settings_user_lock_title()
				: m.settings_user_delete_title()
	);
	const action = $derived(
		mode === 'reset' ? '?/resetPassword' : mode === 'lock' ? '?/lockUser' : '?/deleteUser'
	);
</script>

<dialog bind:this={dialog} class="modal modal-bottom sm:modal-middle" aria-labelledby="{uid}-title">
	<div class="modal-box flex flex-col gap-3">
		<div>
			<h2 id="{uid}-title" class="text-lg font-semibold">{title}</h2>
			<p class="text-sm">
				<span class="font-medium">{target?.name}</span>
				<span class="font-mono text-xs text-base-content/70">{target?.email}</span>
			</p>
		</div>

		{#if resetDone}
			<p class="text-sm">{m.settings_user_reset_done()}</p>
			<CopyField value={resetDone} label={m.settings_field_new_password()} />
			<div class="modal-action mt-0">
				<button type="button" class="btn btn-sm" onclick={() => dialog?.close()}
					>{m.common_close()}</button
				>
			</div>
		{:else}
			<form
				method="POST"
				{action}
				class="flex flex-col gap-3"
				use:enhance={submitWithToast({
					success: () =>
						mode === 'reset'
							? m.settings_user_reset_toast()
							: mode === 'lock'
								? m.settings_user_locked_toast()
								: m.settings_user_deleted_toast(),
					error: settingsError,
					pending: (b) => (busy = b),
					reset: false,
					onSuccess: () => {
						if (mode === 'reset') resetDone = password;
						else dialog?.close();
					}
				})}
			>
				<input type="hidden" name="userId" value={target?.id ?? ''} />

				{#if mode === 'reset'}
					<p class="text-sm">{m.settings_user_reset_body()}</p>
					<fieldset class="fieldset">
						<label class="label" for="{uid}-pw">{m.settings_field_new_password()}</label>
						<div class="join w-full">
							<input
								id="{uid}-pw"
								name="password"
								class="input join-item w-full font-mono input-sm"
								required
								minlength="8"
								maxlength="128"
								autocomplete="off"
								bind:value={password}
							/>
							<button
								type="button"
								class="btn join-item btn-sm"
								onclick={() => (password = generatePassword())}
							>
								<Dices class="size-4" aria-hidden="true" />
								{m.settings_generate()}
							</button>
						</div>
					</fieldset>
				{:else if mode === 'lock'}
					<p class="text-sm">{m.settings_user_lock_body()}</p>
				{:else}
					<p class="text-sm">{m.settings_user_delete_body()}</p>
					<fieldset class="fieldset">
						<label class="label whitespace-normal" for="{uid}-confirm"
							>{m.settings_user_delete_confirm({ email: target?.email ?? '' })}</label
						>
						<input
							id="{uid}-confirm"
							class="input w-full font-mono input-sm"
							autocomplete="off"
							bind:value={confirmText}
						/>
					</fieldset>
				{/if}

				<div class="modal-action mt-0">
					<button type="button" class="btn btn-sm" onclick={() => dialog?.close()}
						>{m.common_cancel()}</button
					>
					<button
						class={['btn btn-sm', mode === 'reset' ? 'btn-primary' : 'btn-error']}
						disabled={busy || (mode === 'delete' && confirmText.trim() !== target?.email)}
					>
						{#if busy}
							<span class="loading loading-xs loading-spinner"></span>
						{:else if mode === 'reset'}
							<KeyRound class="size-4" aria-hidden="true" />
						{:else if mode === 'lock'}
							<Lock class="size-4" aria-hidden="true" />
						{:else}
							<Trash2 class="size-4" aria-hidden="true" />
						{/if}
						{mode === 'reset'
							? m.settings_user_reset()
							: mode === 'lock'
								? m.settings_user_lock()
								: m.settings_user_delete()}
					</button>
				</div>
			</form>
		{/if}
	</div>
	<form method="dialog" class="modal-backdrop"><button>{m.common_close()}</button></form>
</dialog>
