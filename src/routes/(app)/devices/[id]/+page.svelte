<script lang="ts">
	import {
		Activity,
		CircleSlash,
		History,
		LayoutDashboard,
		MonitorPlay,
		Package,
		Pencil,
		Presentation,
		Settings2,
		SquareTerminal
	} from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { invalidate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import CommandDialog from '$lib/components/CommandDialog.svelte';
	import DeviceStatus from '$lib/components/DeviceStatus.svelte';
	import AdminTab from '$lib/components/devices/AdminTab.svelte';
	import CommandsTab from '$lib/components/devices/CommandsTab.svelte';
	import EventsTab from '$lib/components/devices/EventsTab.svelte';
	import OverviewTab from '$lib/components/devices/OverviewTab.svelte';
	import RemoteDesktop from '$lib/components/devices/RemoteDesktop.svelte';
	import SoftwareTab from '$lib/components/devices/SoftwareTab.svelte';
	import TerminalTab from '$lib/components/devices/TerminalTab.svelte';
	import { deviceHref, placeLabel, type DetailTab } from '$lib/components/devices/nav';
	import { number, relativeTime } from '$lib/format';
	import { m } from '$lib/paraglide/messages';
	import type { CommandKind } from '$lib/protocol';
	import { live } from '$lib/realtime.svelte';
	import { toasts } from '$lib/toast.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const d = $derived(data.device);
	const online = $derived(!d.revokedAt && live.statusOf(d.id, d.status) === 'online');
	const place = $derived(
		placeLabel(data.place.roomBlock, data.place.roomFloor, data.place.roomName)
	);

	// Live bits of the strip.
	let liveUser = $state<{ id: string; user: string | null } | null>(null);
	let liveUpdates = $state<{ id: string; n: number } | null>(null);
	$effect(() => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const off = live.on((e) => {
			if (e.type === 'device.telemetry' && e.deviceId === d.id)
				liveUser = { id: d.id, user: e.activeUser };
			if (e.type === 'device.inventory' && e.deviceId === d.id) {
				liveUpdates = { id: d.id, n: e.upgradableCount };
				// A successful apt run reports a new inventory: refresh the Software tab so the
				// pending list does not keep showing packages that are already updated.
				clearTimeout(timer);
				timer = setTimeout(() => invalidate('app:device'), 800);
			}
		});
		return () => {
			clearTimeout(timer);
			off();
		};
	});
	const activeUser = $derived(
		liveUser?.id === d.id ? liveUser.user : (d.telemetry?.activeUser ?? null)
	);
	const updates = $derived(liveUpdates?.id === d.id ? liveUpdates.n : d.upgradableCount);

	let now = $state(Date.now());
	$effect(() => {
		const t = setInterval(() => (now = Date.now()), 30_000);
		return () => clearInterval(t);
	});

	// ---- tabs -----------------------------------------------------------------------------
	const tabs = $derived(
		(
			[
				{ id: 'overview', label: m.devices_tab_overview(), icon: LayoutDashboard, show: true },
				{ id: 'software', label: m.devices_tab_software(), icon: Package, show: true },
				{ id: 'commands', label: m.devices_tab_commands(), icon: History, show: true },
				{ id: 'events', label: m.devices_tab_events(), icon: Activity, show: true },
				{
					id: 'remote',
					label: m.devices_tab_remote(),
					icon: MonitorPlay,
					show: data.permissions.remote && data.can.remote && d.capabilities.includes('vnc')
				},
				{
					id: 'terminal',
					label: m.devices_tab_terminal(),
					icon: SquareTerminal,
					show: data.permissions.terminal && data.can.terminal && d.capabilities.includes('pty')
				},
				{ id: 'admin', label: m.devices_tab_admin(), icon: Settings2, show: data.can.manage }
			] as { id: DetailTab; label: string; icon: typeof Package; show: boolean }[]
		).filter((t) => t.show)
	);

	// ---- commands -------------------------------------------------------------------------
	let dialog = $state<ReturnType<typeof CommandDialog>>();
	function openCommand(kind: CommandKind) {
		dialog?.open(kind);
	}

	// ---- inline rename --------------------------------------------------------------------
	let editing = $state(false);
	let saving = $state(false);
</script>

<svelte:head><title>{d.name} · {m.nav_devices()} · {m.app_name()}</title></svelte:head>

<div class="flex flex-col gap-3">
	<div class="breadcrumbs py-0 text-sm">
		<ul>
			<li>
				<a href={resolve('/devices')}
					><Presentation class="size-4" aria-hidden="true" />{m.nav_devices()}</a
				>
			</li>
			<li><a href={resolve(`/devices?school=${d.schoolId}`)}>{data.place.schoolName}</a></li>
			{#if data.place.roomName && d.roomId}
				<li><a href={resolve(`/devices?school=${d.schoolId}&room=${d.roomId}`)}>{place}</a></li>
			{/if}
			<li><span aria-current="page">{d.name}</span></li>
		</ul>
	</div>

	<header class="flex flex-wrap items-end justify-between gap-3 border-b border-base-300 pb-3">
		<div class="min-w-0">
			{#if editing}
				<form
					method="POST"
					action="?/rename"
					class="join"
					use:enhance={() => {
						saving = true;
						return async ({ result, update }) => {
							saving = false;
							if (result.type === 'success') {
								editing = false;
								toasts.push('success', m.devices_renamed());
							} else toasts.push('error', m.devices_rename_failed());
							await update({ reset: false });
						};
					}}
				>
					<label class="sr-only" for="rename-input">{m.devices_rename_label()}</label>
					<!-- svelte-ignore a11y_autofocus -->
					<input
						id="rename-input"
						name="name"
						class="input join-item w-64 input-sm"
						value={d.name}
						required
						maxlength="80"
						autofocus
						onkeydown={(e) => e.key === 'Escape' && (editing = false)}
					/>
					<button class="btn join-item btn-primary btn-sm" disabled={saving}
						>{m.common_save()}</button
					>
					<button type="button" class="btn join-item btn-sm" onclick={() => (editing = false)}
						>{m.common_cancel()}</button
					>
				</form>
			{:else}
				<h1 class="flex items-center gap-2 text-xl font-semibold tracking-tight">
					<span class="truncate">{d.name}</span>
					{#if data.can.manage && !d.revokedAt}
						<button
							type="button"
							class="btn btn-square btn-ghost btn-xs"
							aria-label={m.devices_rename_label()}
							onclick={() => (editing = true)}
						>
							<Pencil class="size-3.5" aria-hidden="true" />
						</button>
					{/if}
				</h1>
			{/if}
			<p class="text-sm text-base-content/70">{place} · {data.place.schoolName}</p>
		</div>
		{#if d.revokedAt}
			<span class="badge gap-1 badge-soft badge-error"
				><CircleSlash class="size-3.5" aria-hidden="true" />{m.devices_status_revoked()}</span
			>
		{/if}
	</header>

	<!-- status strip -->
	<dl class="grid grid-cols-2 border-t border-l border-base-300 sm:grid-cols-3 lg:grid-cols-6">
		<div class="border-r border-b border-base-300 px-3 py-2">
			<dt class="text-xs text-base-content/70">{m.devices_col_status()}</dt>
			<dd class="mt-0.5">
				{#if d.revokedAt}{m.devices_status_revoked()}{:else}<DeviceStatus
						deviceId={d.id}
						status={d.status}
						size="md"
					/>{/if}
			</dd>
		</div>
		<div class="border-r border-b border-base-300 px-3 py-2">
			<dt class="text-xs text-base-content/70">{m.devices_col_last_seen()}</dt>
			<dd class="mt-0.5 font-mono text-sm tabular-nums">{relativeTime(d.lastSeenAt, now)}</dd>
		</div>
		<div class="border-r border-b border-base-300 px-3 py-2">
			<dt class="text-xs text-base-content/70">{m.devices_col_teacher()}</dt>
			<dd class="mt-0.5 truncate font-mono text-sm">
				{online && activeUser ? activeUser : m.devices_no_teacher()}
			</dd>
		</div>
		<div class="border-r border-b border-base-300 px-3 py-2">
			<dt class="text-xs text-base-content/70">{m.devices_strip_alerts()}</dt>
			<dd class="mt-0.5 font-mono text-lg font-semibold tabular-nums">
				<a class="link link-hover" href={deviceHref(d.id, 'events')}
					>{number(data.counts.openAlerts)}</a
				>
			</dd>
		</div>
		<div class="border-r border-b border-base-300 px-3 py-2">
			<dt class="text-xs text-base-content/70">{m.devices_strip_pending()}</dt>
			<dd class="mt-0.5 font-mono text-lg font-semibold tabular-nums">
				<a class="link link-hover" href={deviceHref(d.id, 'commands')}
					>{number(data.counts.pendingCommands)}</a
				>
			</dd>
		</div>
		<div class="border-r border-b border-base-300 px-3 py-2">
			<dt class="text-xs text-base-content/70">{m.devices_strip_updates()}</dt>
			<dd class="mt-0.5 font-mono text-lg font-semibold tabular-nums">
				<a class="link link-hover" href={deviceHref(d.id, 'software')}>{number(updates)}</a>
			</dd>
		</div>
	</dl>

	<nav class="max-w-full overflow-x-auto">
		<div role="tablist" class="tabs tabs-border flex-nowrap" aria-label={m.devices_tabs_label()}>
			{#each tabs as t (t.id)}
				<a
					role="tab"
					href={deviceHref(d.id, t.id)}
					class={['tab gap-1.5 whitespace-nowrap', data.tab === t.id && 'tab-active']}
					aria-selected={data.tab === t.id}
					data-sveltekit-noscroll
				>
					<t.icon class="size-4" aria-hidden="true" />{t.label}
				</a>
			{/each}
		</div>
	</nav>

	<div role="tabpanel">
		{#if data.tab === 'overview' && data.metrics}
			<OverviewTab
				device={d}
				metrics={data.metrics}
				range={data.range}
				can={data.can}
				latestScreenshot={data.latestScreenshot}
				oncommand={openCommand}
			/>
		{:else if data.tab === 'software' && data.packages && data.upgradable}
			<SoftwareTab
				deviceId={d.id}
				deviceName={d.name}
				packages={data.packages}
				upgradable={data.upgradable}
				canCommand={data.can.command}
			/>
		{:else if data.tab === 'commands' && data.commands}
			<CommandsTab deviceId={d.id} commands={data.commands} canCommand={data.can.command} />
		{:else if data.tab === 'events' && data.events && data.alerts}
			<EventsTab
				deviceId={d.id}
				events={data.events}
				alerts={data.alerts}
				canAck={data.can.ackAlerts}
			/>
		{:else if data.tab === 'remote'}
			<RemoteDesktop
				deviceId={d.id}
				deviceName={d.name}
				{online}
				hasVnc={d.capabilities.includes('vnc')}
				hasPty={d.capabilities.includes('pty')}
				displayServer={d.displayServer}
				canRemote={data.permissions.remote && data.can.remote}
				canTerminal={data.permissions.terminal && data.can.terminal}
			/>
		{:else if data.tab === 'terminal'}
			<TerminalTab
				deviceId={d.id}
				deviceName={d.name}
				{online}
				hasPty={d.capabilities.includes('pty')}
				canTerminal={data.permissions.terminal && data.can.terminal}
			/>
		{:else if data.tab === 'admin' && data.rooms && data.groupOptions}
			<AdminTab
				device={d}
				rooms={data.rooms}
				groupOptions={data.groupOptions}
				memberOf={data.groups.map((g) => g.id)}
				eta={data.eta ?? null}
			/>
		{:else}
			<div role="alert" class="alert alert-soft">
				<CircleSlash class="size-4" aria-hidden="true" />
				<span>{m.common_forbidden()}</span>
			</div>
		{/if}
	</div>
</div>

{#if data.can.command}
	<CommandDialog bind:this={dialog} target={{ deviceIds: [d.id] }} count={1} />
{/if}
