<script lang="ts">
	import { resolve } from '$app/paths';
	import SeverityBadge from '$lib/components/SeverityBadge.svelte';
	import { relativeTime } from '$lib/format';
	import { m } from '$lib/paraglide/messages';
	import type { RecentAlert } from './types';

	let { alerts, showSchool }: { alerts: RecentAlert[]; showSchool: boolean } = $props();
</script>

{#if alerts.length === 0}
	<p class="px-3 py-6 text-sm text-base-content/70">{m.dashboard_alerts_empty()}</p>
{:else}
	<ul class="list">
		{#each alerts as a (a.id)}
			<li class="list-row items-center gap-3 rounded-none px-3 py-2 hover:bg-base-200">
				<SeverityBadge severity={a.severity} />
				<div class="min-w-0 list-col-grow">
					<a
						href={resolve(`/devices/${a.deviceId}`)}
						class="block link truncate text-sm font-medium link-hover"
					>
						{a.roomName ?? a.deviceName}
						<span class="font-normal text-base-content/70">— {a.message}</span>
					</a>
					<div class="truncate text-xs text-base-content/70">
						{a.deviceName}{#if showSchool}&nbsp;· {a.schoolName}{/if}
						{#if a.status === 'acknowledged'}&nbsp;· {m.dashboard_alert_acknowledged()}{/if}
					</div>
				</div>
				<time
					class="font-mono text-xs whitespace-nowrap tabular-nums"
					datetime={new Date(a.openedAt).toISOString()}
				>
					{relativeTime(a.openedAt)}
				</time>
			</li>
		{/each}
	</ul>
{/if}
