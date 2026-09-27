<!-- Alert rules: dense table with inline enable toggle, sentence summary, edit/delete. -->
<script lang="ts">
	import { Lock, Pencil, Plus, Trash2 } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import SeverityBadge from '$lib/components/SeverityBadge.svelte';
	import { number } from '$lib/format';
	import { m } from '$lib/paraglide/messages';
	import { toasts } from '$lib/toast.svelte';
	import ConfirmDelete from './ConfirmDelete.svelte';
	import RuleDialog from './RuleDialog.svelte';
	import { kindLabel, unitLabel } from './labels';
	import { kindMeta } from './rule-kinds';
	import { ruleCondition } from './rule-sentence';
	import type { ChannelView, RuleView, SchoolOption } from './types';

	let {
		rules,
		channels,
		schools,
		canManage,
		canManageGlobal
	}: {
		rules: RuleView[];
		channels: ChannelView[];
		schools: SchoolOption[];
		canManage: boolean;
		canManageGlobal: boolean;
	} = $props();

	let ruleDialog = $state<RuleDialog>();
	let confirm = $state<ConfirmDelete>();

	const channelName = $derived(new Map(channels.map((c) => [c.id, c.name])));

	function thresholdText(r: RuleView) {
		const unit = kindMeta[r.kind].unit;
		if (!unit) return '—';
		const n = number(r.threshold, Number.isInteger(r.threshold) ? 0 : 1);
		return `${n} ${unitLabel[unit]()}`;
	}
</script>

<div class="flex flex-wrap items-center justify-between gap-2 py-3">
	<p class="max-w-3xl text-sm text-base-content/70">{m.alerts_rules_intro()}</p>
	{#if canManage}
		<button class="btn btn-primary btn-sm" onclick={() => ruleDialog?.open()}>
			<Plus class="size-4" aria-hidden="true" />
			{m.alerts_rule_new()}
		</button>
	{/if}
</div>

{#if rules.length === 0}
	<div
		class="border border-dashed border-base-300 px-4 py-10 text-center text-sm text-base-content/70"
	>
		{m.alerts_rules_empty()}
	</div>
{:else}
	<div class="max-w-full overflow-x-auto border border-base-300">
		<table class="table table-sm">
			<thead>
				<tr>
					<th class="w-14">{m.alerts_col_enabled()}</th>
					<th>{m.alerts_col_rule()}</th>
					<th>{m.alerts_col_kind()}</th>
					<th class="text-end">{m.alerts_col_threshold()}</th>
					<th>{m.alerts_col_severity()}</th>
					<th>{m.alerts_col_scope()}</th>
					<th>{m.alerts_col_channels()}</th>
					<th class="text-end">{m.alerts_col_open()}</th>
					<th class="text-end"><span class="sr-only">{m.common_actions()}</span></th>
				</tr>
			</thead>
			<tbody>
				{#each rules as r (r.id)}
					<tr class={['hover:bg-base-200', !r.enabled && 'text-base-content/60']}>
						<td>
							{#if r.manageable}
								<form
									method="POST"
									action="?/toggleRule"
									use:enhance={() =>
										async ({ result, update }) => {
											if (result.type !== 'success') toasts.push('error', m.alerts_error_generic());
											await update();
										}}
								>
									<input type="hidden" name="id" value={r.id} />
									<input type="hidden" name="enabled" value={String(!r.enabled)} />
									<input
										type="checkbox"
										class="toggle toggle-sm"
										checked={r.enabled}
										aria-label={m.alerts_rule_toggle({ name: r.name })}
										onchange={(e) => e.currentTarget.form?.requestSubmit()}
									/>
								</form>
							{:else}
								<span class="text-xs">{r.enabled ? m.alerts_on() : m.alerts_off()}</span>
							{/if}
						</td>
						<td class="min-w-64">
							<div class="font-medium">{r.name}</div>
							<div class="text-xs text-base-content/70">
								{ruleCondition({ ...r, channelNames: [] })}
							</div>
						</td>
						<td class="whitespace-nowrap">{kindLabel[r.kind]()}</td>
						<td class="text-end font-mono text-xs whitespace-nowrap tabular-nums">
							{thresholdText(r)}
							{#if kindMeta[r.kind].usesDuration}
								<div class="text-base-content/60">
									{m.alerts_rule_for_minutes({ n: r.durationMin })}
								</div>
							{/if}
						</td>
						<td><SeverityBadge severity={r.severity} /></td>
						<td class="whitespace-nowrap">{r.schoolName ?? m.alerts_rule_scope_all()}</td>
						<td class="max-w-56">
							{#if r.channelIds.length === 0}
								<span class="text-xs text-base-content/60">{m.alerts_rule_console_only()}</span>
							{:else}
								<div class="flex flex-wrap gap-1">
									{#each r.channelIds as cid (cid)}
										<span class="badge badge-ghost badge-sm">{channelName.get(cid) ?? '—'}</span>
									{/each}
								</div>
							{/if}
						</td>
						<td class="text-end">
							{#if r.openCount > 0}
								<a href={resolve(`/alerts?rule=${r.id}`)} class="link font-mono tabular-nums"
									>{r.openCount}</a
								>
							{:else}
								<span class="font-mono text-base-content/60 tabular-nums">0</span>
							{/if}
						</td>
						<td class="text-end whitespace-nowrap">
							{#if r.manageable}
								<button class="btn btn-ghost btn-xs" onclick={() => ruleDialog?.open(r)}>
									<Pencil class="size-3.5" aria-hidden="true" />
									{m.common_edit()}
								</button>
								<button
									class="btn btn-square btn-ghost btn-xs"
									aria-label={m.alerts_rule_delete({ name: r.name })}
									onclick={() =>
										confirm?.open(
											r.id,
											m.alerts_rule_delete({ name: r.name }),
											m.alerts_rule_delete_body()
										)}
								>
									<Trash2 class="size-3.5" aria-hidden="true" />
								</button>
							{:else if canManage}
								<span class="inline-flex items-center gap-1 text-xs text-base-content/60">
									<Lock class="size-3.5" aria-hidden="true" />
									{m.alerts_rule_org_wide()}
								</span>
							{/if}
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
{/if}

{#if canManage}
	<RuleDialog bind:this={ruleDialog} {schools} {channels} {canManageGlobal} />
	<ConfirmDelete bind:this={confirm} action="?/deleteRule" done={m.alerts_rule_deleted()} />
{/if}
