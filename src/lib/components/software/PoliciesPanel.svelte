<!-- Policies tab: package policies with fleet compliance and one-click remediation. -->
<script lang="ts">
	import { resolve } from '$app/paths';
	import {
		CircleCheck,
		Globe,
		PackageMinus,
		PackagePlus,
		Pencil,
		Plus,
		RefreshCw,
		School,
		ShieldCheck,
		Trash2,
		UsersRound
	} from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import DeviceStatus from '$lib/components/DeviceStatus.svelte';
	import { m } from '$lib/paraglide/messages';
	import type { ComplianceSummary, RemediationPlan } from '$lib/server/software/compliance';
	import type { ComplianceBoard, PolicyRow } from '$lib/server/software/queries';
	import { toasts } from '$lib/toast.svelte';
	import PackageActionDialog from './PackageActionDialog.svelte';
	import PolicyFormDialog from './PolicyFormDialog.svelte';

	type Policy = PolicyRow & { editable: boolean; summary: ComplianceSummary | null };

	let {
		view,
		schools,
		canCommand,
		canManage
	}: {
		view: {
			policies: Policy[];
			detail: {
				policyId: string;
				summary: ComplianceSummary;
				plan: RemediationPlan;
				boards: ComplianceBoard[];
			} | null;
			groups: { id: string; name: string; schoolName: string | null }[];
			canCreateGlobal: boolean;
		};
		schools: { id: string; name: string }[];
		canCommand: boolean;
		canManage: boolean;
	} = $props();

	let formDlg = $state<ReturnType<typeof PolicyFormDialog>>();
	let pkgDlg = $state<ReturnType<typeof PackageActionDialog>>();
	let deleteDlg = $state<HTMLDialogElement>();
	let deleting = $state<Policy | null>(null);
	let issue = $state<'all' | 'missing' | 'forbidden' | 'below'>('all');

	const selected = $derived(
		view.detail ? (view.policies.find((p) => p.id === view.detail?.policyId) ?? null) : null
	);
	const visibleBoards = $derived(
		(view.detail?.boards ?? []).filter((b) =>
			issue === 'missing'
				? b.missing.length > 0
				: issue === 'forbidden'
					? b.forbiddenPresent.length > 0
					: issue === 'below'
						? b.belowTarget
						: true
		)
	);

	function pct(s: ComplianceSummary) {
		return s.boards ? Math.round((s.compliant / s.boards) * 100) : 100;
	}
</script>

<div class="flex flex-col gap-4">
	<section class="min-w-0" aria-labelledby="policies-title">
		<div class="flex flex-wrap items-center justify-between gap-2 pb-2">
			<h2 id="policies-title" class="font-semibold">
				{m.software_policies_title()}
				<span class="font-mono text-sm font-normal text-base-content/70 tabular-nums"
					>{view.policies.length}</span
				>
			</h2>
			{#if canManage}
				<button type="button" class="btn btn-primary btn-sm" onclick={() => formDlg?.open()}>
					<Plus class="size-4" aria-hidden="true" />
					{m.software_policy_new()}
				</button>
			{/if}
		</div>

		{#if view.policies.length === 0}
			<div
				class="flex flex-col items-start gap-2 rounded-box border border-dashed border-base-300 p-4 text-sm"
			>
				<p class="font-medium">{m.software_policies_empty_title()}</p>
				<p class="text-base-content/70">{m.software_policies_empty_body()}</p>
			</div>
		{:else}
			<div class="max-w-full overflow-x-auto rounded-box border border-base-300">
				<table class="table table-sm">
					<thead>
						<tr>
							<th>{m.software_col_policy()}</th>
							<th>{m.software_col_scope()}</th>
							<th>{m.software_col_rules()}</th>
							<th class="w-44">{m.software_col_compliance()}</th>
							<th>{m.software_col_findings()}</th>
							<th><span class="sr-only">{m.common_actions()}</span></th>
						</tr>
					</thead>
					<tbody>
						{#each view.policies as p (p.id)}
							{@const active = view.detail?.policyId === p.id}
							<tr class={active ? 'bg-base-200' : 'hover:bg-base-200/60'}>
								<td>
									<a
										class="link font-medium {active ? '' : 'link-hover'}"
										href="{resolve('/software')}?tab=policies&policy={p.id}"
										aria-current={active ? 'true' : undefined}
										data-sveltekit-noscroll>{p.name}</a
									>
									{#if !p.enabled}
										<span class="ms-1 badge badge-ghost badge-sm"
											>{m.software_policy_disabled()}</span
										>
									{/if}
								</td>
								<td class="text-sm whitespace-nowrap">
									<span class="inline-flex items-center gap-1.5">
										{#if p.groupId}
											<UsersRound class="size-3.5" aria-hidden="true" />
											{m.software_scope_group_named({ name: p.groupName ?? '—' })}
										{:else if p.schoolId}
											<School class="size-3.5" aria-hidden="true" />
											{p.schoolName}
										{:else}
											<Globe class="size-3.5" aria-hidden="true" />
											{m.software_scope_global()}
										{/if}
									</span>
								</td>
								<td class="font-mono text-xs whitespace-nowrap">
									<span title={p.required.join(' ')}>+{p.required.length}</span>
									<span class="px-1 text-base-content/40">/</span>
									<span title={p.forbidden.join(' ')}>−{p.forbidden.length}</span>
									{#if p.targetEtapVersion}
										<span class="px-1 text-base-content/40">/</span>
										<span>ETAP ≥ {p.targetEtapVersion}</span>
									{/if}
								</td>
								<td>
									{#if p.summary}
										<div class="flex items-center gap-2">
											<progress
												class="progress w-20"
												value={p.summary.compliant}
												max={Math.max(p.summary.boards, 1)}
												aria-label={m.software_policy_compliance_label({ pct: pct(p.summary) })}
											></progress>
											<span class="font-mono text-xs whitespace-nowrap tabular-nums">
												{p.summary.compliant}/{p.summary.boards}
											</span>
										</div>
									{:else}
										<span class="text-xs text-base-content/60"
											>{m.software_policy_not_evaluated()}</span
										>
									{/if}
								</td>
								<td class="text-xs whitespace-nowrap">
									{#if p.summary && p.summary.compliant === p.summary.boards}
										<span class="inline-flex items-center gap-1 text-base-content/70">
											<CircleCheck class="size-3.5" aria-hidden="true" />
											{m.software_policy_all_compliant()}
										</span>
									{:else if p.summary}
										<span class="flex flex-wrap gap-1">
											{#if p.summary.missingRequired}
												<span class="badge badge-soft badge-sm badge-warning">
													{m.software_finding_missing({ count: p.summary.missingRequired })}
												</span>
											{/if}
											{#if p.summary.forbiddenPresent}
												<span class="badge badge-soft badge-sm badge-error">
													{m.software_finding_forbidden({ count: p.summary.forbiddenPresent })}
												</span>
											{/if}
											{#if p.summary.belowTarget}
												<span class="badge badge-soft badge-sm badge-warning">
													{m.software_finding_below({ count: p.summary.belowTarget })}
												</span>
											{/if}
										</span>
									{/if}
								</td>
								<td>
									{#if p.editable}
										<div class="flex items-center justify-end gap-1">
											<form
												method="POST"
												action="?/togglePolicy"
												use:enhance={() =>
													async ({ result, update }) => {
														if (result.type === 'success')
															toasts.push(
																'info',
																p.enabled
																	? m.software_policy_disabled_toast({ name: p.name })
																	: m.software_policy_enabled_toast({ name: p.name })
															);
														await update();
													}}
											>
												<input type="hidden" name="id" value={p.id} />
												<input type="hidden" name="enabled" value={p.enabled ? 'false' : 'true'} />
												<button type="submit" class="btn btn-ghost btn-xs">
													{p.enabled ? m.software_policy_disable() : m.software_policy_enable()}
												</button>
											</form>
											<button
												type="button"
												class="btn btn-square btn-ghost btn-xs"
												aria-label={m.software_policy_edit_named({ name: p.name })}
												onclick={() => formDlg?.open(p)}
											>
												<Pencil class="size-3.5" aria-hidden="true" />
											</button>
											<button
												type="button"
												class="btn btn-square btn-ghost btn-xs"
												aria-label={m.software_policy_delete_named({ name: p.name })}
												onclick={() => {
													deleting = p;
													deleteDlg?.showModal();
												}}
											>
												<Trash2 class="size-3.5" aria-hidden="true" />
											</button>
										</div>
									{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</section>

	{#if view.detail && selected}
		{@const d = view.detail}
		<section class="min-w-0 border-t border-base-300 pt-3" aria-labelledby="policy-detail-title">
			<div class="flex flex-wrap items-start justify-between gap-2 pb-2">
				<div>
					<h2 id="policy-detail-title" class="flex items-center gap-2 font-semibold">
						<ShieldCheck class="size-4" aria-hidden="true" />
						{m.software_policy_detail_title({ name: selected.name })}
					</h2>
					<p class="font-mono text-xs text-base-content/70 tabular-nums">
						{m.software_policy_detail_summary({
							boards: d.summary.boards,
							compliant: d.summary.compliant,
							pct: pct(d.summary)
						})}
						{#if d.summary.etapUnknown}· {m.software_policy_etap_unknown({
								count: d.summary.etapUnknown
							})}{/if}
					</p>
				</div>
				<div class="flex flex-wrap gap-2">
					{#if canCommand && d.plan.install}
						{@const step = d.plan.install}
						<button
							type="button"
							class="btn btn-sm"
							onclick={() =>
								pkgDlg?.open({
									kind: 'apt_install',
									packages: step.packages,
									deviceIds: step.deviceIds,
									context: m.software_remediate_context({ name: selected.name })
								})}
						>
							<PackagePlus class="size-4" aria-hidden="true" />
							{m.software_remediate_install({ count: step.deviceIds.length })}
						</button>
					{/if}
					{#if canManage && d.plan.remove}
						{@const step = d.plan.remove}
						<button
							type="button"
							class="btn btn-sm"
							onclick={() =>
								pkgDlg?.open({
									kind: 'apt_remove',
									packages: step.packages,
									deviceIds: step.deviceIds,
									context: m.software_remediate_context({ name: selected.name })
								})}
						>
							<PackageMinus class="size-4" aria-hidden="true" />
							{m.software_remediate_remove({ count: step.deviceIds.length })}
						</button>
					{/if}
					{#if canCommand && d.plan.upgrade}
						{@const step = d.plan.upgrade}
						<button
							type="button"
							class="btn btn-sm"
							onclick={() =>
								pkgDlg?.open({
									kind: 'apt_upgrade',
									packages: [],
									deviceIds: step.deviceIds,
									context: m.software_remediate_context({ name: selected.name })
								})}
						>
							<RefreshCw class="size-4" aria-hidden="true" />
							{m.software_remediate_upgrade({ count: step.deviceIds.length })}
						</button>
					{/if}
				</div>
			</div>

			{#if d.boards.length === 0}
				<div role="status" class="alert alert-soft alert-success">
					<CircleCheck class="size-5" aria-hidden="true" />
					<span class="text-sm">{m.software_policy_detail_clean()}</span>
				</div>
			{:else}
				<form class="filter pb-2" aria-label={m.software_policy_issue_filter()}>
					<input
						class="btn filter-reset btn-square btn-sm"
						type="radio"
						name="policy-issue"
						aria-label={m.common_all()}
						checked={issue === 'all'}
						onchange={() => (issue = 'all')}
					/>
					<input
						class="btn btn-sm"
						type="radio"
						name="policy-issue"
						aria-label={m.software_issue_missing({ count: d.summary.missingRequired })}
						checked={issue === 'missing'}
						onchange={() => (issue = 'missing')}
					/>
					<input
						class="btn btn-sm"
						type="radio"
						name="policy-issue"
						aria-label={m.software_issue_forbidden({ count: d.summary.forbiddenPresent })}
						checked={issue === 'forbidden'}
						onchange={() => (issue = 'forbidden')}
					/>
					<input
						class="btn btn-sm"
						type="radio"
						name="policy-issue"
						aria-label={m.software_issue_below({ count: d.summary.belowTarget })}
						checked={issue === 'below'}
						onchange={() => (issue = 'below')}
					/>
				</form>

				<div class="max-w-full overflow-x-auto rounded-box border border-base-300">
					<table class="table table-sm">
						<thead>
							<tr>
								<th>{m.software_col_board()}</th>
								<th>{m.software_col_location()}</th>
								<th class="max-md:hidden">{m.software_col_status()}</th>
								<th>{m.software_col_etap()}</th>
								<th>{m.software_col_missing()}</th>
								<th>{m.software_col_forbidden_found()}</th>
							</tr>
						</thead>
						<tbody>
							{#each visibleBoards as b (b.id)}
								<tr class="hover:bg-base-200/60">
									<td
										><a class="link font-medium link-hover" href={resolve(`/devices/${b.id}`)}
											>{b.name}</a
										></td
									>
									<td class="text-sm">
										{b.schoolName}{#if b.roomName}<span class="text-base-content/60">
												· {b.roomName}</span
											>{/if}
									</td>
									<td class="max-md:hidden"><DeviceStatus deviceId={b.id} status={b.status} /></td>
									<td class="font-mono text-xs whitespace-nowrap">
										{b.etapVersion ?? '—'}
										{#if b.belowTarget}
											<span class="ms-1 badge badge-soft badge-xs badge-warning"
												>{m.software_versions_below()}</span
											>
										{:else if b.etapUnknown}
											<span class="ms-1 badge badge-ghost badge-xs"
												>{m.software_versions_unknown()}</span
											>
										{/if}
									</td>
									<td class="font-mono text-xs">{b.missing.join(', ') || '—'}</td>
									<td class="font-mono text-xs">{b.forbiddenPresent.join(', ') || '—'}</td>
								</tr>
							{:else}
								<tr
									><td colspan="6" class="text-sm text-base-content/70"
										>{m.software_policy_issue_none()}</td
									></tr
								>
							{/each}
						</tbody>
					</table>
				</div>
			{/if}
		</section>
	{:else if view.policies.length}
		<p class="text-sm text-base-content/70">{m.software_policy_pick()}</p>
	{/if}
</div>

{#if canManage}
	<PolicyFormDialog
		bind:this={formDlg}
		{schools}
		groups={view.groups}
		canCreateGlobal={view.canCreateGlobal}
	/>

	<dialog
		bind:this={deleteDlg}
		class="modal modal-bottom sm:modal-middle"
		aria-labelledby="policy-delete-title"
	>
		<form
			method="POST"
			action="?/deletePolicy"
			class="modal-box flex flex-col gap-3"
			use:enhance={() =>
				async ({ result, update }) => {
					deleteDlg?.close();
					if (result.type === 'success')
						toasts.push('success', m.software_policy_deleted({ name: deleting?.name ?? '' }));
					await update();
				}}
		>
			<h2 id="policy-delete-title" class="text-lg font-semibold">
				{m.software_policy_delete_title()}
			</h2>
			<p class="text-sm">{m.software_policy_delete_body({ name: deleting?.name ?? '' })}</p>
			<input type="hidden" name="id" value={deleting?.id ?? ''} />
			<div class="modal-action mt-0">
				<button type="button" class="btn btn-sm" onclick={() => deleteDlg?.close()}
					>{m.common_cancel()}</button
				>
				<button type="submit" class="btn btn-error btn-sm">
					<Trash2 class="size-4" aria-hidden="true" />
					{m.common_delete()}
				</button>
			</div>
		</form>
		<form method="dialog" class="modal-backdrop"><button>{m.common_close()}</button></form>
	</dialog>
{/if}
{#if canCommand}
	<PackageActionDialog bind:this={pkgDlg} />
{/if}
