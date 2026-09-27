<!-- Versions tab: ETAP and agent versions per school, boards below the policy target ETAP version. -->
<script lang="ts">
	import { resolve } from '$app/paths';
	import { CircleCheck, RefreshCw } from '@lucide/svelte';
	import CommandDialog from '$lib/components/CommandDialog.svelte';
	import DeviceStatus from '$lib/components/DeviceStatus.svelte';
	import { m } from '$lib/paraglide/messages';
	import type { VersionRow, VersionState } from '$lib/server/software/queries';
	import VersionTable from './VersionTable.svelte';

	type Row = VersionRow & { state: VersionState };

	let {
		versions,
		canCommand
	}: {
		versions: {
			etap: Row[];
			agent: Row[];
			newestAgent: string | null;
			targets: Record<string, string | null>;
			belowTarget: {
				id: string;
				name: string;
				hostname: string;
				status: 'online' | 'offline';
				schoolName: string;
				roomName: string | null;
				etapVersion: string | null;
				target: string;
			}[];
		};
		canCommand: boolean;
	} = $props();

	let cmd = $state<ReturnType<typeof CommandDialog>>();
	const ids = $derived(versions.belowTarget.map((b) => b.id));
</script>

<div class="flex flex-col gap-4">
	<div class="grid gap-4 xl:grid-cols-2">
		<VersionTable
			id="versions-etap-title"
			title={m.software_versions_etap_title()}
			rows={versions.etap}
			targets={versions.targets}
		/>
		<VersionTable
			id="versions-agent-title"
			title={versions.newestAgent
				? m.software_versions_agent_title_newest({ version: versions.newestAgent })
				: m.software_versions_agent_title()}
			rows={versions.agent}
		/>
	</div>

	<section class="min-w-0" aria-labelledby="versions-below-title">
		<div class="flex flex-wrap items-center justify-between gap-2 pb-2">
			<h2 id="versions-below-title" class="font-semibold">
				{m.software_versions_below_title()}
				<span class="font-mono text-sm font-normal text-base-content/70 tabular-nums"
					>{versions.belowTarget.length}</span
				>
			</h2>
			{#if canCommand && ids.length}
				<button
					type="button"
					class="btn btn-primary btn-sm"
					onclick={() => cmd?.open('apt_upgrade')}
				>
					<RefreshCw class="size-4" aria-hidden="true" />
					{m.software_versions_upgrade_below({ count: ids.length })}
				</button>
			{/if}
		</div>
		{#if versions.belowTarget.length === 0}
			<div role="status" class="alert alert-soft">
				<CircleCheck class="size-5" aria-hidden="true" />
				<span class="text-sm">{m.software_versions_below_empty()}</span>
			</div>
		{:else}
			<div class="max-w-full overflow-x-auto rounded-box border border-base-300">
				<table class="table table-sm">
					<thead>
						<tr>
							<th>{m.software_col_board()}</th>
							<th>{m.software_col_location()}</th>
							<th class="max-sm:hidden">{m.software_col_status()}</th>
							<th>{m.software_col_etap()}</th>
							<th>{m.software_col_target()}</th>
						</tr>
					</thead>
					<tbody>
						{#each versions.belowTarget as b (b.id)}
							<tr class="hover:bg-base-200/60">
								<td>
									<a class="link font-medium link-hover" href={resolve(`/devices/${b.id}`)}
										>{b.name}</a
									>
									<div class="font-mono text-xs text-base-content/60">{b.hostname}</div>
								</td>
								<td class="text-sm"
									>{b.schoolName}{#if b.roomName}<span class="text-base-content/60">
											· {b.roomName}</span
										>{/if}</td
								>
								<td class="max-sm:hidden"><DeviceStatus deviceId={b.id} status={b.status} /></td>
								<td class="font-mono">{b.etapVersion}</td>
								<td class="font-mono">{b.target}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			<p class="pt-2 text-xs text-base-content/70">{m.software_versions_upgrade_hint()}</p>
		{/if}
	</section>
</div>

{#if canCommand}
	<CommandDialog bind:this={cmd} target={{ deviceIds: ids }} count={ids.length} />
{/if}
