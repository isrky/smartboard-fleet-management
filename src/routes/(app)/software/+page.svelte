<script lang="ts">
	import { resolve } from '$app/paths';
	import { ArrowUpCircle, Boxes, Layers, ShieldCheck } from '@lucide/svelte';
	import type { Component } from 'svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import InventoryPanel from '$lib/components/software/InventoryPanel.svelte';
	import PoliciesPanel from '$lib/components/software/PoliciesPanel.svelte';
	import UpdatesPanel from '$lib/components/software/UpdatesPanel.svelte';
	import VersionsPanel from '$lib/components/software/VersionsPanel.svelte';
	import { number } from '$lib/format';
	import { m } from '$lib/paraglide/messages';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	type Tab = typeof data.tab;
	const tabs: { id: Tab; label: () => string; icon: Component }[] = [
		{ id: 'updates', label: m.software_tab_updates, icon: ArrowUpCircle },
		{ id: 'versions', label: m.software_tab_versions, icon: Layers },
		{ id: 'inventory', label: m.software_tab_inventory, icon: Boxes },
		{ id: 'policies', label: m.software_tab_policies, icon: ShieldCheck }
	];

	const schoolName = $derived(
		data.schools.find((s) => s.id === data.selectedSchoolId)?.name ?? null
	);
	const s = $derived(data.strip);
</script>

<svelte:head><title>{m.nav_software()} · {m.app_name()}</title></svelte:head>

<div class="flex flex-col gap-4">
	<PageHeader
		title={m.nav_software()}
		subtitle={schoolName
			? m.software_subtitle_school({ school: schoolName })
			: m.software_subtitle()}
	/>

	<div class="stats w-full stats-vertical rounded-box border border-base-300 sm:stats-horizontal">
		<div class="stat px-4 py-2">
			<div class="stat-title">{m.software_strip_boards()}</div>
			<div class="stat-value font-mono text-2xl tabular-nums">{number(s.total)}</div>
			<div class="stat-desc">{m.software_strip_boards_desc()}</div>
		</div>
		<div class="stat px-4 py-2">
			<div class="stat-title">{m.software_strip_pending()}</div>
			<div class="stat-value font-mono text-2xl tabular-nums">{number(s.pending)}</div>
			<div class="stat-desc">{m.software_strip_pending_desc({ count: s.upgradablePackages })}</div>
		</div>
		<div class="stat px-4 py-2">
			<div class="stat-title">{m.software_strip_below()}</div>
			<div
				class="stat-value font-mono text-2xl tabular-nums"
				class:text-warning={s.belowTarget > 0}
			>
				{number(s.belowTarget)}
			</div>
			<div class="stat-desc">{m.software_strip_below_desc()}</div>
		</div>
		<div class="stat px-4 py-2">
			<div class="stat-title">{m.software_strip_noncompliant()}</div>
			<div class="stat-value font-mono text-2xl tabular-nums" class:text-error={s.nonCompliant > 0}>
				{number(s.nonCompliant)}
			</div>
			<div class="stat-desc">{m.software_strip_noncompliant_desc({ count: s.policies })}</div>
		</div>
	</div>

	<div role="tablist" class="tabs tabs-border" aria-label={m.nav_software()}>
		{#each tabs as t (t.id)}
			<a
				role="tab"
				class="tab gap-1.5"
				class:tab-active={data.tab === t.id}
				aria-selected={data.tab === t.id}
				href="{resolve('/software')}?tab={t.id}"
				data-sveltekit-noscroll
			>
				<t.icon class="size-4" aria-hidden="true" />
				{t.label()}
			</a>
		{/each}
	</div>

	<div role="tabpanel">
		{#if data.updates}
			<UpdatesPanel updates={data.updates} canCommand={data.permissions.command} />
		{:else if data.versions}
			<VersionsPanel versions={data.versions} canCommand={data.permissions.command} />
		{:else if data.inventory}
			<InventoryPanel
				inventory={data.inventory}
				totalBoards={s.total}
				canCommand={data.permissions.command}
				canManage={data.permissions.manageSoftware}
			/>
		{:else if data.policyView}
			<PoliciesPanel
				view={data.policyView}
				schools={data.schools}
				canCommand={data.permissions.command}
				canManage={data.permissions.manageSoftware}
			/>
		{/if}
	</div>
</div>
