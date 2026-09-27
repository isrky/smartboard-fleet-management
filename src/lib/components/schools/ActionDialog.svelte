<!--
  Modal form bound to a SvelteKit form action (progressively enhanced).
  Validation errors from `fail(400, { errors })` are handed to the body snippet;
  a top-level `message` code is shown as an alert. Closes and toasts on success.
-->
<script lang="ts">
	import type { SubmitFunction } from '@sveltejs/kit';
	import type { Snippet } from 'svelte';
	import { enhance } from '$app/forms';
	import { m } from '$lib/paraglide/messages';
	import { toasts } from '$lib/toast.svelte';
	import { failureText, type ActionFailure } from './model';

	let {
		title,
		description,
		action,
		submitLabel,
		danger = false,
		disabled = false,
		wide = false,
		successMessage,
		onsuccess,
		children
	}: {
		title: string;
		description?: string;
		action: string;
		submitLabel: string;
		danger?: boolean;
		disabled?: boolean;
		wide?: boolean;
		successMessage?: string;
		onsuccess?: () => void;
		children: Snippet<[{ errors: Record<string, string>; uid: string }]>;
	} = $props();

	const uid = $props.id();
	let dialog = $state<HTMLDialogElement>();
	let errors = $state<Record<string, string>>({});
	let message = $state<string | null>(null);
	let pending = $state(false);
	/** Bumped on every open so the body re-renders with fresh default values. */
	let generation = $state(0);

	export function open() {
		errors = {};
		message = null;
		generation++;
		dialog?.showModal();
	}

	export function close() {
		dialog?.close();
	}

	const submit: SubmitFunction = () => {
		pending = true;
		return async ({ result, update }) => {
			pending = false;
			if (result.type === 'success') {
				dialog?.close();
				if (successMessage) toasts.push('success', successMessage);
				await update({ reset: false });
				onsuccess?.();
			} else if (result.type === 'failure') {
				const data = (result.data ?? {}) as ActionFailure;
				errors = data.errors ?? {};
				message =
					data.message || Object.keys(errors).length === 0 ? failureText(data.message) : null;
			} else if (result.type === 'error') {
				message = result.status === 403 ? m.common_forbidden() : m.schools_err_generic();
			} else {
				await update();
			}
		};
	};
</script>

<dialog bind:this={dialog} class="modal modal-bottom sm:modal-middle" aria-labelledby="{uid}-title">
	<form
		method="POST"
		{action}
		use:enhance={submit}
		class={['modal-box flex flex-col gap-3', wide && 'sm:max-w-2xl']}
	>
		<div>
			<h2 id="{uid}-title" class="text-lg font-semibold">{title}</h2>
			{#if description}<p class="text-sm text-base-content/70">{description}</p>{/if}
		</div>

		{#key generation}
			{@render children({ errors, uid })}
		{/key}

		{#if message}
			<div role="alert" class="alert alert-soft text-sm alert-error">{message}</div>
		{/if}

		<div class="modal-action mt-0">
			<button type="button" class="btn btn-sm" onclick={close}>{m.common_cancel()}</button>
			<button
				type="submit"
				class={['btn btn-sm', danger ? 'btn-error' : 'btn-primary']}
				disabled={pending || disabled}
			>
				{#if pending}<span class="loading loading-xs loading-spinner" aria-hidden="true"
					></span>{/if}
				{submitLabel}
			</button>
		</div>
	</form>
	<form method="dialog" class="modal-backdrop"><button>{m.common_close()}</button></form>
</dialog>
