<!-- Create/edit a notification channel: e-mail recipients, Telegram chat or webhook URL. -->
<script lang="ts">
	import { CircleAlert, CircleCheck, Save } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { m } from '$lib/paraglide/messages';
	import { toasts } from '$lib/toast.svelte';
	import { channelKindLabel } from './labels';
	import type { ChannelView } from './types';

	let { capabilities }: { capabilities: { smtp: boolean; telegram: boolean } } = $props();

	const uid = $props.id();
	const kinds = ['email', 'telegram', 'webhook'] as const;

	let dialog = $state<HTMLDialogElement>();
	let id = $state<string | null>(null);
	let name = $state('');
	let kind = $state<ChannelView['kind']>('email');
	let to = $state('');
	let chatId = $state('');
	let url = $state('');
	let enabled = $state(true);
	let errors = $state<Record<string, string>>({});
	let busy = $state(false);

	export function open(c?: ChannelView) {
		errors = {};
		id = c?.id ?? null;
		name = c?.name ?? '';
		kind = c?.kind ?? 'email';
		to = c?.config?.to.join('\n') ?? '';
		chatId = c?.config?.chatId ?? '';
		url = c?.config?.url ?? '';
		enabled = c?.enabled ?? true;
		dialog?.showModal();
	}
</script>

{#snippet serverNote(ok: boolean, okText: string, missingText: string)}
	<p class="mt-1 flex items-start gap-1.5 text-xs text-base-content/80">
		{#if ok}
			<CircleCheck class="mt-px size-3.5 shrink-0 text-success" aria-hidden="true" />
		{:else}
			<CircleAlert class="mt-px size-3.5 shrink-0 text-warning" aria-hidden="true" />
		{/if}
		<span>{ok ? okText : missingText}</span>
	</p>
{/snippet}

<dialog bind:this={dialog} class="modal modal-bottom sm:modal-middle" aria-labelledby="{uid}-title">
	<div class="modal-box max-w-lg">
		<h3 id="{uid}-title" class="text-base font-semibold">
			{id ? m.alerts_channel_edit_title() : m.alerts_channel_new_title()}
		</h3>
		<form
			method="POST"
			action="?/saveChannel"
			class="mt-3"
			use:enhance={() => {
				busy = true;
				return async ({ result, update }) => {
					busy = false;
					if (result.type === 'success') {
						toasts.push('success', id ? m.alerts_channel_saved() : m.alerts_channel_created());
						dialog?.close();
						await update();
					} else if (result.type === 'failure') {
						const e = result.data?.errors;
						errors = e && typeof e === 'object' ? (e as Record<string, string>) : {};
						toasts.push('error', m.alerts_form_invalid());
					} else if (result.type === 'error') {
						toasts.push('error', m.alerts_error_generic());
					} else await update();
				};
			}}
		>
			{#if id}<input type="hidden" name="id" value={id} />{/if}
			<fieldset class="fieldset">
				<label class="label" for="{uid}-name">{m.alerts_channel_name()}</label>
				<input
					id="{uid}-name"
					name="name"
					class={['input w-full input-sm', errors.name && 'input-error']}
					required
					maxlength="120"
					placeholder={m.alerts_channel_name_placeholder()}
					bind:value={name}
				/>
			</fieldset>

			<fieldset class="fieldset">
				<legend class="fieldset-legend">{m.alerts_channel_kind()}</legend>
				<div class="join">
					{#each kinds as k (k)}
						<input
							class="btn join-item btn-sm"
							type="radio"
							name="kind"
							value={k}
							aria-label={channelKindLabel[k]()}
							bind:group={kind}
						/>
					{/each}
				</div>
			</fieldset>

			{#if kind === 'email'}
				<fieldset class="fieldset">
					<label class="label" for="{uid}-to">{m.alerts_channel_recipients()}</label>
					<textarea
						id="{uid}-to"
						name="to"
						rows="3"
						class={['textarea w-full font-mono textarea-sm', errors.to && 'textarea-error']}
						placeholder="bt@okul.k12.tr&#10;mudur.yardimcisi@okul.k12.tr"
						required
						bind:value={to}></textarea>
					<p class={['label text-wrap', errors.to && 'text-error']}>
						{errors.to ? m.alerts_channel_recipients_error() : m.alerts_channel_recipients_hint()}
					</p>
					{@render serverNote(
						capabilities.smtp,
						m.alerts_channel_smtp_ok(),
						m.alerts_channel_smtp_missing()
					)}
				</fieldset>
			{:else if kind === 'telegram'}
				<fieldset class="fieldset">
					<label class="label" for="{uid}-chat">{m.alerts_channel_chat_id()}</label>
					<input
						id="{uid}-chat"
						name="chatId"
						class={['input w-full font-mono input-sm', errors.chatId && 'input-error']}
						placeholder="-1001234567890"
						required
						bind:value={chatId}
					/>
					<p class={['label text-wrap', errors.chatId && 'text-error']}>
						{errors.chatId ? m.alerts_channel_chat_id_error() : m.alerts_channel_chat_id_hint()}
					</p>
					{@render serverNote(
						capabilities.telegram,
						m.alerts_channel_telegram_ok(),
						m.alerts_channel_telegram_missing()
					)}
				</fieldset>
			{:else}
				<fieldset class="fieldset">
					<label class="label" for="{uid}-url">{m.alerts_channel_url()}</label>
					<input
						id="{uid}-url"
						name="url"
						type="url"
						class={['input w-full font-mono input-sm', errors.url && 'input-error']}
						placeholder="https://hooks.example.org/tebesir"
						required
						bind:value={url}
					/>
					<p class={['label text-wrap', errors.url && 'text-error']}>
						{errors.url ? m.alerts_channel_url_error() : m.alerts_channel_url_hint()}
					</p>
				</fieldset>
			{/if}

			<fieldset class="fieldset">
				<label class="label cursor-pointer text-base-content">
					<input type="checkbox" class="toggle toggle-sm" name="enabled" bind:checked={enabled} />
					{m.alerts_channel_enabled()}
				</label>
			</fieldset>

			<div class="modal-action">
				<button type="button" class="btn btn-sm" onclick={() => dialog?.close()}
					>{m.common_cancel()}</button
				>
				<button class="btn btn-primary btn-sm" disabled={busy}>
					{#if busy}<span class="loading loading-xs loading-spinner"></span>{:else}<Save
							class="size-4"
							aria-hidden="true"
						/>{/if}
					{m.common_save()}
				</button>
			</div>
		</form>
	</div>
	<form method="dialog" class="modal-backdrop"><button>{m.common_close()}</button></form>
</dialog>
