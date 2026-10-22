<!--
  Active or resolved alerts. Rows can be selected for bulk acknowledge/delete; destructive
  deletion is only offered when the caller has the alert-admin permission.
-->
<script lang="ts">
	import { CheckCheck, Eye, CircleCheck, Presentation, Trash2 } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import SeverityBadge from '$lib/components/SeverityBadge.svelte';
	import DeviceStatus from '$lib/components/DeviceStatus.svelte';
	import { dateTime, duration, relativeTime } from '$lib/format';
	import { m } from '$lib/paraglide/messages';
	import { toasts } from '$lib/toast.svelte';
	import type { AlertRowView } from './types';

	let {
		rows,
		mode,
		canAcknowledge = false,
		canDelete = false,
		selected = $bindable([]),
		ondelete
	}: {
		rows: AlertRowView[];
		mode: 'active' | 'history';
		canAcknowledge?: boolean;
		canDelete?: boolean;
		selected?: string[];
		ondelete?: (row: AlertRowView) => void;
	} = $props();

	// Deleting an alert is allowed for every row; bulk acknowledge stays limited to open ones.
	const selectableIds = $derived(
		mode === 'history'
			? canDelete
				? rows.map((r) => r.id)
				: []
			: canDelete
				? rows.map((r) => r.id)
				: rows.filter((r) => r.status === 'open').map((r) => r.id)
	);
	const showSelection = $derived(mode === 'history' ? canDelete : canAcknowledge || canDelete);
	const showActions = $derived(mode === 'history' ? canDelete : canAcknowledge || canDelete);
	const allSelected = $derived(
		selectableIds.length > 0 && selectableIds.every((id) => selected.includes(id))
	);
	const someSelected = $derived(selected.length > 0 && !allSelected);

	function toggleAll(e: Event) {
		selected = (e.currentTarget as HTMLInputElement).checked ? [...selectableIds] : [];
	}

	function toggle(id: string, on: boolean) {
		selected = on ? [...new Set([...selected, id])] : selected.filter((x) => x !== id);
	}

	function place(r: AlertRowView) {
		return [r.block, r.roomName].filter(Boolean).join(' · ');
	}

	function lasted(r: AlertRowView) {
		if (!r.resolvedAt) return '—';
		return duration(
			Math.max(0, (new Date(r.resolvedAt).getTime() - new Date(r.openedAt).getTime()) / 1000)
		);
	}
</script>

<div class="max-w-full overflow-x-auto border border-base-300">
	<table class="table table-sm">
		<thead>
			<tr>
				{#if showSelection}
					<th class="w-8">
						<input
							type="checkbox"
							class="checkbox checkbox-sm"
							aria-label={m.alerts_select_all()}
							checked={allSelected}
							indeterminate={someSelected}
							disabled={selectableIds.length === 0}
							onchange={toggleAll}
						/>
					</th>
				{/if}
				<th>{m.alerts_col_severity()}</th>
				<th>{m.alerts_col_board()}</th>
				<th>{m.alerts_col_rule()}</th>
				<th class="min-w-48">{m.alerts_col_message()}</th>
				<th>{m.alerts_col_opened()}</th>
				{#if mode === 'active'}
					<th>{m.alerts_col_status()}</th>
					{#if showActions}<th class="text-end"
							><span class="sr-only">{m.common_actions()}</span></th
						>{/if}
				{:else}
					<th>{m.alerts_col_resolved()}</th>
					<th class="text-end">{m.alerts_col_lasted()}</th>
					{#if canDelete}<th class="text-end"><span class="sr-only">{m.common_actions()}</span></th
						>{/if}
				{/if}
			</tr>
		</thead>
		<tbody>
			{#each rows as r (r.id)}
				<tr class={['hover:bg-base-200', selected.includes(r.id) && 'bg-base-200']}>
					{#if showSelection}
						<td>
							{#if selectableIds.includes(r.id)}
								<input
									type="checkbox"
									class="checkbox checkbox-sm"
									aria-label={m.alerts_select_row({ board: r.deviceName })}
									checked={selected.includes(r.id)}
									onchange={(e) => toggle(r.id, e.currentTarget.checked)}
								/>
							{/if}
						</td>
					{/if}
					<td><SeverityBadge severity={r.severity} /></td>
					<td class="min-w-44">
						<a
							href={resolve(`/devices/${r.deviceId}`)}
							class="inline-flex link items-center gap-1.5 font-medium link-hover"
						>
							<Presentation class="size-3.5 shrink-0 text-base-content/60" aria-hidden="true" />
							{r.deviceName}
						</a>
						<div class="text-xs text-base-content/70">
							{#if place(r)}<span>{place(r)}</span> ·
							{/if}<span>{r.schoolName}</span>
						</div>
						{#if mode === 'active'}
							<div class="text-xs">
								<DeviceStatus deviceId={r.deviceId} status={r.deviceStatus} />
							</div>
						{/if}
					</td>
					<td class="whitespace-nowrap">
						<a href={resolve(`/alerts?rule=${r.ruleId}`)} class="link link-hover">{r.ruleName}</a>
					</td>
					<td class="font-mono text-xs">{r.message}</td>
					<td class="whitespace-nowrap" title={dateTime(r.openedAt)}>
						<span class="font-mono text-xs tabular-nums">{relativeTime(r.openedAt)}</span>
					</td>
					{#if mode === 'active'}
						<td class="whitespace-nowrap">
							{#if r.status === 'acknowledged'}
								<span class="inline-flex items-center gap-1 text-sm">
									<Eye class="size-3.5" aria-hidden="true" />
									{m.alerts_status_acknowledged()}
								</span>
								<div class="text-xs text-base-content/70" title={dateTime(r.acknowledgedAt)}>
									{m.alerts_ack_by({
										name: r.acknowledgedBy ?? '—',
										when: relativeTime(r.acknowledgedAt)
									})}
								</div>
							{:else}
								<span class="inline-flex items-center gap-1.5 text-sm">
									<span class="status status-error" aria-hidden="true"></span>
									{m.alerts_status_open()}
								</span>
							{/if}
						</td>
						{#if showActions}
							<td class="text-end whitespace-nowrap">
								<div class="inline-flex items-center gap-1">
									{#if canAcknowledge && r.status === 'open'}
										<form
											method="POST"
											action="?/acknowledge"
											class="inline-flex"
											use:enhance={() =>
												async ({ result, update }) => {
													if (result.type === 'success') {
														toasts.push('success', m.alerts_ack_done({ count: 1 }));
														selected = selected.filter((x) => x !== r.id);
													} else toasts.push('error', m.alerts_error_generic());
													await update({ reset: false });
												}}
										>
											<input type="hidden" name="id" value={r.id} />
											<button
												class="btn btn-ghost btn-xs"
												aria-label={m.alerts_ack_one({ board: r.deviceName })}
											>
												<CheckCheck class="size-3.5" aria-hidden="true" />
												{m.alerts_ack()}
											</button>
										</form>
									{/if}
									{#if canDelete}
										<button
											class="btn btn-ghost text-error btn-xs"
											aria-label={m.alerts_delete_one({ board: r.deviceName })}
											onclick={() => ondelete?.(r)}
										>
											<Trash2 class="size-3.5" aria-hidden="true" />
											{m.alerts_delete()}
										</button>
									{/if}
								</div>
							</td>
						{/if}
					{:else}
						<td class="whitespace-nowrap" title={dateTime(r.resolvedAt)}>
							<span class="inline-flex items-center gap-1 font-mono text-xs tabular-nums">
								<CircleCheck class="size-3.5 text-success" aria-hidden="true" />
								{relativeTime(r.resolvedAt)}
							</span>
						</td>
						<td class="text-end font-mono text-xs tabular-nums">{lasted(r)}</td>
						{#if canDelete}
							<td class="text-end whitespace-nowrap">
								<button
									class="btn btn-ghost text-error btn-xs"
									aria-label={m.alerts_delete_one({ board: r.deviceName })}
									onclick={() => ondelete?.(r)}
								>
									<Trash2 class="size-3.5" aria-hidden="true" />
									{m.alerts_delete()}
								</button>
							</td>
						{/if}
					{/if}
				</tr>
			{/each}
		</tbody>
	</table>
</div>
