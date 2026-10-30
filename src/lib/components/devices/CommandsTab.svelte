<script lang="ts">
	import { Ban, ChevronDown, ChevronRight, History, Layers } from '@lucide/svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import { enhance } from '$app/forms';
	import { invalidate } from '$app/navigation';
	import CommandStatusBadge from '$lib/components/CommandStatusBadge.svelte';
	import { dateTime, relativeTime } from '$lib/format';
	import { commandKindLabel, label } from '$lib/labels';
	import { m } from '$lib/paraglide/messages';
	import { live } from '$lib/realtime.svelte';
	import { toasts } from '$lib/toast.svelte';
	import { fetchCommand, screenshotSrc, type CommandDetail } from './types';

	type Row = {
		id: string;
		kind: string;
		status: string;
		progress: number | null;
		progressMessage: string | null;
		jobId: string | null;
		createdAt: Date;
		sentAt: Date | null;
		finishedAt: Date | null;
		deadline: Date;
		createdBy: string | null;
		exitCode: number | null;
		error: string | null;
		hasResult: boolean;
	};

	let {
		deviceId,
		commands,
		canCommand
	}: { deviceId: string; commands: Row[]; canCommand: boolean } = $props();

	const uid = $props.id();
	const patches = new SvelteMap<string, { status: string; progress: number | null }>();
	const details = new SvelteMap<string, CommandDetail | 'loading' | 'error'>();
	let open = $state<string | null>(null);
	let refreshTimer: ReturnType<typeof setTimeout> | undefined;

	const rows = $derived(commands.map((c) => ({ ...c, ...(patches.get(c.id) ?? {}) })));
	const kindLabels = commandKindLabel as Record<string, () => string>;

	$effect(() =>
		live.on((e) => {
			if (e.type !== 'command.update' || e.deviceId !== deviceId) return;
			patches.set(e.commandId, { status: e.status, progress: e.progress });
			if (details.has(e.commandId)) details.delete(e.commandId);
			if (open === e.commandId) loadDetail(e.commandId);
			const known = commands.some((c) => c.id === e.commandId);
			const final = ['succeeded', 'failed', 'expired', 'cancelled'].includes(e.status);
			if (!known || final) {
				// New command or a result arrived: refresh the page data once things settle.
				clearTimeout(refreshTimer);
				refreshTimer = setTimeout(
					() => invalidate((url) => url.pathname === `/devices/${deviceId}`),
					800
				);
			}
		})
	);

	async function loadDetail(id: string) {
		details.set(id, 'loading');
		try {
			details.set(id, await fetchCommand(deviceId, id));
		} catch {
			details.set(id, 'error');
		}
	}

	function toggle(id: string) {
		open = open === id ? null : id;
		if (open && !details.has(id)) loadDetail(id);
	}
</script>

{#if rows.length === 0}
	<div
		class="flex flex-col items-center gap-1 rounded-box border border-dashed border-base-300 px-3 py-10 text-center text-sm text-base-content/70"
	>
		<History class="size-6" aria-hidden="true" />
		{m.devices_cmd_empty()}
	</div>
{:else}
	<div class="max-w-full overflow-x-auto rounded-box border border-base-300">
		<table class="table table-sm">
			<thead>
				<tr>
					<th class="w-8"><span class="sr-only">{m.devices_cmd_details()}</span></th>
					<th>{m.devices_cmd_kind()}</th>
					<th>{m.devices_cmd_status()}</th>
					<th>{m.devices_cmd_by()}</th>
					<th>{m.devices_cmd_created()}</th>
					<th>{m.devices_cmd_finished()}</th>
					<th><span class="sr-only">{m.common_actions()}</span></th>
				</tr>
			</thead>
			<tbody>
				{#each rows as c (c.id)}
					<tr class="hover:bg-base-200">
						<td>
							<button
								type="button"
								class="btn btn-square btn-ghost btn-xs"
								aria-expanded={open === c.id}
								aria-controls="{uid}-{c.id}"
								aria-label={m.devices_cmd_toggle({ kind: label(kindLabels, c.kind) })}
								onclick={() => toggle(c.id)}
							>
								{#if open === c.id}<ChevronDown
										class="size-4"
										aria-hidden="true"
									/>{:else}<ChevronRight class="size-4" aria-hidden="true" />{/if}
							</button>
						</td>
						<td class="whitespace-nowrap">
							{label(kindLabels, c.kind)}
							{#if c.jobId}
								<span class="ms-1 badge gap-0.5 badge-ghost badge-xs" title={c.jobId}>
									<Layers class="size-3" aria-hidden="true" />{m.devices_cmd_bulk()}
								</span>
							{/if}
						</td>
						<td>
							<CommandStatusBadge status={c.status} progress={c.progress} />
							{#if c.status === 'failed' && c.error}
								<div class="max-w-56 truncate text-xs text-error" title={c.error}>{c.error}</div>
							{/if}
						</td>
						<td class="whitespace-nowrap">{c.createdBy ?? m.devices_cmd_system()}</td>
						<td
							class="font-mono text-xs whitespace-nowrap tabular-nums"
							title={dateTime(c.createdAt)}>{relativeTime(c.createdAt)}</td
						>
						<td class="font-mono text-xs whitespace-nowrap tabular-nums"
							>{c.finishedAt ? dateTime(c.finishedAt) : '—'}</td
						>
						<td class="text-right">
							{#if canCommand && (c.status === 'queued' || c.status === 'sent')}
								<form
									method="POST"
									action="?/cancel"
									use:enhance={() =>
										async ({ result, update }) => {
											if (result.type === 'success') {
												patches.set(c.id, { status: 'cancelled', progress: null });
												toasts.push('success', m.devices_cmd_cancelled());
											} else toasts.push('error', m.devices_cmd_cancel_failed());
											await update({ reset: false });
										}}
								>
									<input type="hidden" name="commandId" value={c.id} />
									<button class="btn btn-ghost btn-xs">
										<Ban class="size-3.5" aria-hidden="true" />{m.devices_cmd_cancel()}
									</button>
								</form>
							{/if}
						</td>
					</tr>
					{#if open === c.id}
						{@const d = details.get(c.id)}
						<tr id="{uid}-{c.id}">
							<td></td>
							<td colspan="6" class="bg-base-200">
								<dl class="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1 text-xs">
									<dt class="text-base-content/70">{m.devices_cmd_sent()}</dt>
									<dd class="font-mono">{dateTime(c.sentAt)}</dd>
									<dt class="text-base-content/70">{m.devices_cmd_deadline()}</dt>
									<dd class="font-mono">{dateTime(c.deadline)}</dd>
									{#if c.progressMessage}
										<dt class="text-base-content/70">{m.devices_cmd_progress()}</dt>
										<dd>{c.progressMessage}</dd>
									{/if}
									{#if c.exitCode != null}
										<dt class="text-base-content/70">{m.devices_cmd_exit()}</dt>
										<dd class="font-mono">{c.exitCode}</dd>
									{/if}
								</dl>
								{#if d === 'loading' || d === undefined}
									<span class="loading mt-2 loading-sm loading-dots" aria-label={m.common_loading()}
									></span>
								{:else if d === 'error'}
									<p class="mt-2 text-xs text-error">{m.devices_cmd_detail_failed()}</p>
								{:else if !d.result}
									<p class="mt-2 text-xs text-base-content/70">{m.devices_cmd_no_result()}</p>
								{:else}
									{#if d.result.error}
										<p class="mt-2 text-xs">
											<span class="font-semibold text-error">{m.devices_cmd_error()}:</span>
											{d.result.error}
										</p>
									{/if}
									{@const src = screenshotSrc(d)}
									{#if src}
										<img
											{src}
											alt={m.devices_screenshot()}
											class="mt-2 aspect-video max-h-72 w-auto border border-base-300 object-contain"
											loading="lazy"
										/>
									{/if}
									{#if d.result.output}
										<pre
											class="mt-2 max-h-80 overflow-auto rounded-box border border-base-300 bg-base-100 p-2 font-mono text-xs whitespace-pre-wrap">{d
												.result.output}</pre>
									{:else}
										<p class="mt-2 text-xs text-base-content/70">{m.devices_cmd_no_output()}</p>
									{/if}
									{#if d.result.output && /kept back|not upgraded/i.test(d.result.output)}
										<p class="mt-2 text-xs text-warning">{m.devices_cmd_kept_back()}</p>
									{/if}
								{/if}
							</td>
						</tr>
					{/if}
				{/each}
			</tbody>
		</table>
	</div>
	<p class="mt-1 text-xs text-base-content/70">{m.devices_cmd_limit()}</p>
{/if}
