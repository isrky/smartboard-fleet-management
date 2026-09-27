<!-- Notification channels: e-mail / Telegram / webhook with "send test". -->
<script lang="ts">
	import {
		Mail,
		MessageCircle,
		Pencil,
		Plus,
		Send,
		Trash2,
		TriangleAlert,
		Webhook
	} from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { m } from '$lib/paraglide/messages';
	import { toasts } from '$lib/toast.svelte';
	import ChannelDialog from './ChannelDialog.svelte';
	import ConfirmDelete from './ConfirmDelete.svelte';
	import { channelKindLabel } from './labels';
	import type { ChannelView } from './types';

	let {
		channels,
		canManage,
		capabilities
	}: {
		channels: ChannelView[];
		canManage: boolean;
		capabilities: { smtp: boolean; telegram: boolean };
	} = $props();

	let dialog = $state<ChannelDialog>();
	let confirm = $state<ConfirmDelete>();
	let testing = $state<string | null>(null);

	const missing = $derived(
		canManage
			? [
					!capabilities.smtp && channels.some((c) => c.kind === 'email') ? 'SMTP_URL' : null,
					!capabilities.telegram && channels.some((c) => c.kind === 'telegram')
						? 'TELEGRAM_BOT_TOKEN'
						: null
				].filter((x): x is string => !!x)
			: []
	);

	function testError(code: unknown) {
		if (code === 'smtp_missing') return m.alerts_channel_smtp_missing();
		if (code === 'telegram_missing') return m.alerts_channel_telegram_missing();
		return String(code ?? '?');
	}

	function target(c: ChannelView) {
		if (!c.config) return '—';
		if (c.kind === 'email') return c.config.to.join(', ');
		if (c.kind === 'telegram') return c.config.chatId;
		return c.config.url;
	}
</script>

<div class="flex flex-wrap items-center justify-between gap-2 py-3">
	<p class="max-w-3xl text-sm text-base-content/70">{m.alerts_channels_intro()}</p>
	{#if canManage}
		<button class="btn btn-primary btn-sm" onclick={() => dialog?.open()}>
			<Plus class="size-4" aria-hidden="true" />
			{m.alerts_channel_new()}
		</button>
	{/if}
</div>

{#if missing.length}
	<div role="alert" class="mb-3 alert alert-soft text-sm alert-warning">
		<TriangleAlert class="size-4" aria-hidden="true" />
		<span>{m.alerts_channels_env_missing({ vars: missing.join(', ') })}</span>
	</div>
{/if}

{#if channels.length === 0}
	<div
		class="border border-dashed border-base-300 px-4 py-10 text-center text-sm text-base-content/70"
	>
		{m.alerts_channels_empty()}
	</div>
{:else}
	<div class="max-w-full overflow-x-auto border border-base-300">
		<table class="table table-sm">
			<thead>
				<tr>
					<th>{m.alerts_channel_name()}</th>
					<th>{m.alerts_channel_kind()}</th>
					<th>{m.alerts_col_target()}</th>
					<th>{m.alerts_col_used_by()}</th>
					<th>{m.alerts_col_enabled()}</th>
					{#if canManage}<th class="text-end"><span class="sr-only">{m.common_actions()}</span></th
						>{/if}
				</tr>
			</thead>
			<tbody>
				{#each channels as c (c.id)}
					<tr class={['hover:bg-base-200', !c.enabled && 'text-base-content/60']}>
						<td class="font-medium whitespace-nowrap">{c.name}</td>
						<td class="whitespace-nowrap">
							<span class="inline-flex items-center gap-1.5">
								{#if c.kind === 'email'}
									<Mail class="size-3.5" aria-hidden="true" />
								{:else if c.kind === 'telegram'}
									<MessageCircle class="size-3.5" aria-hidden="true" />
								{:else}
									<Webhook class="size-3.5" aria-hidden="true" />
								{/if}
								{channelKindLabel[c.kind]()}
							</span>
						</td>
						<td class="max-w-72 truncate font-mono text-xs" title={target(c)}>{target(c)}</td>
						<td class="max-w-64">
							{#if c.usedBy.length}
								<span class="text-xs">{c.usedBy.join(', ')}</span>
							{:else}
								<span class="text-xs text-base-content/60">{m.alerts_channel_unused()}</span>
							{/if}
						</td>
						<td class="whitespace-nowrap">
							<span class="inline-flex items-center gap-1.5 text-xs">
								<span
									class={['status', c.enabled ? 'status-success' : 'status-neutral']}
									aria-hidden="true"
								></span>
								{c.enabled ? m.alerts_on() : m.alerts_off()}
							</span>
						</td>
						{#if canManage}
							<td class="text-end whitespace-nowrap">
								<form
									method="POST"
									action="?/testChannel"
									class="inline"
									use:enhance={() => {
										testing = c.id;
										return async ({ result }) => {
											testing = null;
											if (result.type === 'success' && result.data?.ok) {
												toasts.push('success', m.alerts_test_ok({ name: c.name }));
											} else if (result.type === 'success') {
												toasts.push(
													'error',
													m.alerts_test_failed({
														name: c.name,
														error: testError(result.data?.error)
													}),
													9000
												);
											} else toasts.push('error', m.alerts_error_generic());
										};
									}}
								>
									<input type="hidden" name="id" value={c.id} />
									<button class="btn btn-ghost btn-xs" disabled={testing === c.id}>
										{#if testing === c.id}
											<span class="loading loading-xs loading-spinner"></span>
										{:else}
											<Send class="size-3.5" aria-hidden="true" />
										{/if}
										{m.alerts_test_send()}
									</button>
								</form>
								<button class="btn btn-ghost btn-xs" onclick={() => dialog?.open(c)}>
									<Pencil class="size-3.5" aria-hidden="true" />
									{m.common_edit()}
								</button>
								<button
									class="btn btn-square btn-ghost btn-xs"
									aria-label={m.alerts_channel_delete({ name: c.name })}
									onclick={() =>
										confirm?.open(
											c.id,
											m.alerts_channel_delete({ name: c.name }),
											c.usedBy.length
												? m.alerts_channel_delete_used({ rules: c.usedBy.join(', ') })
												: m.alerts_channel_delete_body()
										)}
								>
									<Trash2 class="size-3.5" aria-hidden="true" />
								</button>
							</td>
						{/if}
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
{/if}

{#if canManage}
	<ChannelDialog bind:this={dialog} {capabilities} />
	<ConfirmDelete bind:this={confirm} action="?/deleteChannel" done={m.alerts_channel_deleted()} />
{/if}
