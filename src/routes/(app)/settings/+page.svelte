<script lang="ts">
	import { Cpu, PackageCheck, UserRound, Users } from '@lucide/svelte';
	import type { Component } from 'svelte';
	import { resolve } from '$app/paths';
	import AgentTab from '$lib/components/admin/AgentTab.svelte';
	import ProfileTab from '$lib/components/admin/ProfileTab.svelte';
	import ReleasesTab from '$lib/components/admin/ReleasesTab.svelte';
	import UsersTab from '$lib/components/admin/UsersTab.svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import { m } from '$lib/paraglide/messages';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	type TabDef = { id: typeof data.tab; label: () => string; icon: Component; admin: boolean };
	const tabs: TabDef[] = [
		{ id: 'profile', label: m.settings_tab_profile, icon: UserRound, admin: false },
		{ id: 'users', label: m.settings_tab_users, icon: Users, admin: true },
		{ id: 'agent', label: m.settings_tab_agent, icon: Cpu, admin: true },
		{ id: 'releases', label: m.settings_tab_releases, icon: PackageCheck, admin: true }
	];
	const visible = $derived(tabs.filter((t) => !t.admin || data.admin));
	const current = $derived(tabs.find((t) => t.id === data.tab) ?? tabs[0]);
</script>

<svelte:head><title>{current.label()} · {m.nav_settings()} · {m.app_name()}</title></svelte:head>

<div class="flex flex-col gap-4">
	<PageHeader
		title={m.nav_settings()}
		subtitle={data.admin ? m.settings_subtitle_admin() : m.settings_subtitle()}
	/>

	<div role="tablist" class="tabs tabs-border overflow-x-auto" aria-label={m.nav_settings()}>
		{#each visible as t (t.id)}
			<a
				role="tab"
				href="{resolve('/settings')}?tab={t.id}"
				class={['tab gap-1.5 whitespace-nowrap', t.id === data.tab && 'tab-active']}
				aria-selected={t.id === data.tab}
				aria-controls="settings-panel"
				data-sveltekit-noscroll
			>
				<t.icon class="size-4" aria-hidden="true" />
				{t.label()}
			</a>
		{/each}
	</div>

	<div id="settings-panel" role="tabpanel" aria-label={current.label()}>
		{#if data.tab === 'users' && data.users}
			<UsersTab users={data.users} schools={data.schools} />
		{:else if data.tab === 'agent' && data.agent}
			<AgentTab agent={data.agent} />
		{:else if data.tab === 'releases' && data.releases}
			<ReleasesTab releases={data.releases} />
		{:else}
			<ProfileTab profile={data.profile} />
		{/if}
	</div>
</div>
