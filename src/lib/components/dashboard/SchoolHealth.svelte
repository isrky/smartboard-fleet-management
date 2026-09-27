<script lang="ts">
	import { resolve } from '$app/paths';
	import { Bell, PackageOpen } from '@lucide/svelte';
	import { m } from '$lib/paraglide/messages';
	import type { SchoolHealthRow } from './types';

	let { schools }: { schools: SchoolHealthRow[] } = $props();
</script>

{#if schools.length === 0}
	<p class="px-3 py-6 text-sm text-base-content/70">{m.dashboard_schools_empty()}</p>
{:else}
	<ul class="list">
		{#each schools as s (s.id)}
			<li class="list-row items-center gap-3 rounded-none px-3 py-2 hover:bg-base-200">
				<div class="min-w-0 list-col-grow">
					<a
						href={resolve(`/schools/${s.id}`)}
						class="block link truncate text-sm font-medium link-hover">{s.name}</a
					>
					{#if s.total === 0}
						<div class="text-xs text-base-content/70">{m.dashboard_school_no_boards()}</div>
					{:else}
						<div class="mt-1 flex items-center gap-2">
							<progress
								class="progress h-1.5 w-full max-w-40"
								value={s.online}
								max={s.total}
								aria-label={m.dashboard_school_online({ online: s.online, total: s.total })}
							></progress>
							<span class="font-mono text-xs whitespace-nowrap tabular-nums">
								{m.dashboard_school_online({ online: s.online, total: s.total })}
							</span>
						</div>
					{/if}
				</div>
				<div class="flex flex-col items-end gap-1">
					{#if s.openAlerts > 0}
						<span
							class="badge gap-1 badge-soft font-mono badge-sm whitespace-nowrap tabular-nums badge-warning"
						>
							<Bell class="size-3.5" aria-hidden="true" />
							{m.dashboard_school_alerts({ n: s.openAlerts })}
						</span>
					{/if}
					{#if s.pendingUpdates > 0}
						<span class="badge gap-1 badge-ghost font-mono badge-sm whitespace-nowrap tabular-nums">
							<PackageOpen class="size-3.5" aria-hidden="true" />
							{m.dashboard_school_updates({ n: s.pendingUpdates })}
						</span>
					{/if}
				</div>
			</li>
		{/each}
	</ul>
{/if}
