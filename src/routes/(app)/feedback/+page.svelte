<script lang="ts">
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import { Bot, MessageSquare, Send, Trash2 } from '@lucide/svelte';
	import { m } from '$lib/paraglide/messages';
	import { dateTime } from '$lib/format';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import { toasts } from '$lib/toast.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	let kind = $state<'bug' | 'idea' | 'other'>('bug');
	let message = $state('');
	let sending = $state(false);

	const kinds = $derived([
		{ value: 'bug' as const, label: m.feedback_kind_bug() },
		{ value: 'idea' as const, label: m.feedback_kind_idea() },
		{ value: 'other' as const, label: m.feedback_kind_other() }
	]);

	const canSend = $derived(message.trim().length >= 10 && message.length <= 4000 && !sending);

	function kindLabel(kind: string) {
		return kind === 'bug'
			? m.feedback_kind_bug()
			: kind === 'idea'
				? m.feedback_kind_idea()
				: m.feedback_kind_other();
	}

	function telegramErrorText(code: unknown) {
		switch (code) {
			case 'invalid_token':
				return m.feedback_telegram_invalid();
			case 'invalid_chat':
				return m.feedback_telegram_chat_invalid();
			case 'token_required':
				return m.feedback_telegram_token_required();
			case 'forbidden':
				return m.feedback_telegram_forbidden();
			default:
				return m.feedback_error_generic();
		}
	}
</script>

<svelte:head><title>{m.feedback_title()} · {m.app_name()}</title></svelte:head>

<div class="flex flex-col gap-4">
	<PageHeader title={m.feedback_title()} subtitle={m.feedback_subtitle()} />

	{#if data.telegram}
		<section class="rounded-box border border-base-300" aria-labelledby="fb-telegram">
			<h2
				id="fb-telegram"
				class="flex items-center gap-2 border-b border-base-300 px-3 py-2 text-sm font-semibold"
			>
				<Bot class="size-4" aria-hidden="true" />{m.feedback_telegram_title()}
			</h2>
			<div class="flex flex-col gap-3 p-3">
				{#if data.telegram.source}
					<div class="flex flex-wrap items-center gap-2 text-sm">
						<span class="badge badge-sm badge-success">{m.feedback_telegram_connected()}</span>
						{#if data.telegram.bot}
							<span class="font-mono">@{data.telegram.bot}</span>
						{/if}
						<span class="font-mono text-base-content/70">{data.telegram.chatId}</span>
						<span class="badge badge-ghost badge-xs">
							{data.telegram.source === 'settings'
								? m.feedback_telegram_source_settings()
								: m.feedback_telegram_source_env()}
						</span>
					</div>
				{:else}
					<p class="text-sm text-base-content/70">{m.feedback_telegram_hint()}</p>
				{/if}

				{#if form && 'telegramError' in form}
					<div role="alert" class="alert alert-soft alert-error">
						<span>
							{telegramErrorText(form.telegramError)}{'telegramDetail' in form &&
							form.telegramDetail
								? ` (${form.telegramDetail})`
								: ''}
						</span>
					</div>
				{:else if form && 'telegramSaved' in form}
					<div role="status" class="alert alert-soft alert-success">
						<span>{m.feedback_telegram_saved()}</span>
					</div>
				{:else if form && 'telegramCleared' in form}
					<div role="status" class="alert alert-soft alert-info">
						<span>{m.feedback_telegram_cleared()}</span>
					</div>
				{/if}

				<form method="POST" action="?/saveTelegram" class="flex flex-wrap items-end gap-2">
					<label class="flex min-w-48 flex-1 flex-col gap-1 text-sm">
						<span class="text-xs text-base-content/70">{m.feedback_telegram_token()}</span>
						<input
							name="token"
							type="password"
							autocomplete="off"
							class="input w-full font-mono input-sm"
							placeholder={m.feedback_telegram_token_placeholder()}
						/>
					</label>
					<label class="flex min-w-40 flex-1 flex-col gap-1 text-sm">
						<span class="text-xs text-base-content/70">{m.feedback_telegram_chat()}</span>
						<input
							name="chatId"
							class="input w-full font-mono input-sm"
							value={data.telegram.chatId ?? ''}
							placeholder="-1001234567890"
						/>
					</label>
					<button type="submit" class="btn btn-primary btn-sm">{m.feedback_telegram_save()}</button>
					{#if data.telegram.source === 'settings'}
						<button
							type="submit"
							formaction="?/clearTelegram"
							class="btn btn-ghost text-error btn-sm"
						>
							{m.feedback_telegram_clear()}
						</button>
					{/if}
				</form>
			</div>
		</section>
	{/if}

	{#if !data.status.ready}
		<div role="alert" class="alert alert-soft alert-warning">
			<span>{m.feedback_telegram_missing()}</span>
		</div>
	{/if}

	{#if form?.ok}
		<div role="status" class="alert alert-soft alert-success">
			<span>{form.delivered ? m.feedback_sent() : m.feedback_sent_stored()}</span>
		</div>
	{:else if form && 'error' in form}
		<div role="alert" class="alert alert-soft alert-error">
			<span
				>{form.error === 'invalid_message'
					? m.feedback_error_message()
					: m.feedback_error_generic()}</span
			>
		</div>
	{/if}

	<form
		method="POST"
		action="?/submit"
		class="rounded-box border border-base-300"
		use:enhance={() => {
			sending = true;
			return async ({ result, update }) => {
				sending = false;
				if (result.type === 'success') {
					message = '';
					const delivered = (result.data as { delivered?: boolean } | undefined)?.delivered;
					toasts.push(
						delivered ? 'success' : 'info',
						delivered ? m.feedback_sent() : m.feedback_sent_stored()
					);
				}
				await update();
			};
		}}
	>
		<h2 class="flex items-center gap-2 border-b border-base-300 px-3 py-2 text-sm font-semibold">
			<MessageSquare class="size-4" aria-hidden="true" />{m.feedback_form_title()}
		</h2>
		<div class="flex flex-col gap-3 p-3">
			<fieldset class="flex flex-wrap gap-2">
				<legend class="mb-1 text-xs text-base-content/70">{m.feedback_kind()}</legend>
				{#each kinds as k (k.value)}
					<label class="btn btn-sm">
						<input
							type="radio"
							name="kind"
							class="radio radio-xs"
							value={k.value}
							bind:group={kind}
						/>
						{k.label}
					</label>
				{/each}
			</fieldset>

			<label class="flex flex-col gap-1 text-sm">
				<span class="text-xs text-base-content/70">{m.feedback_message()}</span>
				<textarea
					name="message"
					class="textarea w-full"
					rows="6"
					maxlength="4000"
					bind:value={message}
					placeholder={m.feedback_message_placeholder()}></textarea>
				<span class="self-end font-mono text-xs text-base-content/60">{message.length}/4000</span>
			</label>

			<input type="hidden" name="page" value={page.url.pathname} />

			<div class="flex items-center justify-between gap-2">
				<p class="text-xs text-base-content/60">{m.feedback_note()}</p>
				<button type="submit" class="btn btn-primary btn-sm" disabled={!canSend}>
					<Send class="size-4" aria-hidden="true" />
					{m.feedback_send()}
				</button>
			</div>
		</div>
	</form>

	<section class="rounded-box border border-base-300" aria-labelledby="fb-recent">
		<h2 id="fb-recent" class="border-b border-base-300 px-3 py-2 text-sm font-semibold">
			{m.feedback_recent()}
		</h2>
		{#if data.entries.length === 0}
			<p class="px-3 py-4 text-sm text-base-content/70">{m.feedback_empty()}</p>
		{:else}
			<ul class="divide-y divide-base-300">
				{#each data.entries as e (e.id)}
					<li class="flex items-start gap-2 px-3 py-2">
						<div class="flex min-w-0 flex-1 flex-col gap-1">
							<div class="flex flex-wrap items-center gap-2 text-xs text-base-content/70">
								<span class="badge badge-ghost badge-xs">{kindLabel(e.kind)}</span>
								<span>{dateTime(e.ts)}</span>
								{#if data.entries.length && e.userName}
									<span>· {e.userName}</span>
								{/if}
								{#if e.schoolName}<span>· {e.schoolName}</span>{/if}
								{#if e.page}<span class="font-mono">· {e.page}</span>{/if}
								{#if !e.delivered}
									<span class="badge badge-xs badge-warning" title={e.error ?? ''}
										>{m.feedback_undelivered()}</span
									>
								{/if}
							</div>
							<p class="text-sm whitespace-pre-wrap">{e.message}</p>
						</div>
						<form
							method="POST"
							action="?/delete"
							class="shrink-0"
							use:enhance={() =>
								async ({ result, update }) => {
									toasts.push(
										result.type === 'success' ? 'success' : 'error',
										result.type === 'success' ? m.feedback_deleted() : m.feedback_delete_failed()
									);
									await update();
								}}
						>
							<input type="hidden" name="id" value={e.id} />
							<button
								type="submit"
								class="btn btn-ghost text-error btn-xs"
								aria-label={m.feedback_delete()}
								title={m.feedback_delete()}
								onclick={(event) => {
									if (!confirm(m.feedback_delete_confirm())) event.preventDefault();
								}}
							>
								<Trash2 class="size-4" aria-hidden="true" />
							</button>
						</form>
					</li>
				{/each}
			</ul>
		{/if}
	</section>
</div>
