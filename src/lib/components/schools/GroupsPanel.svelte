<!-- Device groups of one school: targets for commands, package policies and power schedules. -->
<script lang="ts">
	import { Ellipsis, Eye, EyeOff, Pencil, Plus, Send, Trash2, Users } from '@lucide/svelte';
	import { m } from '$lib/paraglide/messages';
	import { groupStatusClass, groupColorLabel, type GroupRow } from './model';

	let {
		groups,
		highlighted = $bindable(null),
		canManage,
		canCommand,
		oncreate,
		oncommand,
		onmembers,
		onedit,
		ondelete
	}: {
		groups: GroupRow[];
		highlighted?: string | null;
		canManage: boolean;
		canCommand: boolean;
		oncreate: () => void;
		oncommand: (g: GroupRow) => void;
		onmembers: (g: GroupRow) => void;
		onedit: (g: GroupRow) => void;
		ondelete: (g: GroupRow) => void;
	} = $props();

	const menus = $state<Record<string, HTMLElement>>({});

	function run(g: GroupRow, fn: (g: GroupRow) => void) {
		menus[g.id]?.hidePopover();
		fn(g);
	}
</script>

<section class="rounded-box border border-base-300" aria-labelledby="groups-title">
	<header class="flex items-center gap-2 border-b border-base-300 px-3 py-2">
		<h2 id="groups-title" class="text-sm font-semibold">{m.schools_groups_title()}</h2>
		<span class="font-mono text-xs text-base-content/60 tabular-nums">{groups.length}</span>
		{#if canManage}
			<button class="btn ms-auto btn-xs" onclick={oncreate}>
				<Plus class="size-3.5" aria-hidden="true" />{m.schools_groups_create()}
			</button>
		{/if}
	</header>

	{#if groups.length === 0}
		<p class="px-3 py-3 text-sm text-base-content/70">{m.schools_groups_empty()}</p>
	{:else}
		<ul class="list">
			{#each groups as g (g.id)}
				{@const active = highlighted === g.id}
				<li class={['list-row items-center gap-2 px-3 py-1.5', active && 'bg-base-200']}>
					<span
						class={['status status-md', groupStatusClass[g.color]]}
						title={groupColorLabel[g.color]()}
						aria-hidden="true"
					></span>
					<div class="min-w-0">
						<div class="truncate text-sm font-medium">{g.name}</div>
						<div class="font-mono text-xs text-base-content/60 tabular-nums">
							{m.schools_groups_members_n({ n: g.deviceIds.length })}
						</div>
					</div>
					<div class="flex items-center">
						<button
							class="btn btn-square btn-ghost btn-xs"
							aria-pressed={active}
							aria-label={active
								? m.schools_groups_unhighlight({ name: g.name })
								: m.schools_groups_highlight({ name: g.name })}
							title={active
								? m.schools_groups_unhighlight_short()
								: m.schools_groups_highlight_short()}
							onclick={() => (highlighted = active ? null : g.id)}
						>
							{#if active}<EyeOff class="size-3.5" aria-hidden="true" />{:else}<Eye
									class="size-3.5"
									aria-hidden="true"
								/>{/if}
						</button>
						{#if canCommand}
							<button
								class="btn btn-square btn-ghost btn-xs"
								disabled={g.deviceIds.length === 0}
								aria-label={m.schools_groups_command({ name: g.name })}
								title={m.schools_groups_command_short()}
								onclick={() => oncommand(g)}
							>
								<Send class="size-3.5" aria-hidden="true" />
							</button>
						{/if}
						{#if canManage}
							<button
								class="btn btn-square btn-ghost btn-xs"
								popovertarget="group-menu-{g.id}"
								style="anchor-name:--group-{g.id}"
								aria-label={m.schools_groups_actions({ name: g.name })}
							>
								<Ellipsis class="size-3.5" aria-hidden="true" />
							</button>
							<ul
								bind:this={menus[g.id]}
								class="menu dropdown dropdown-end z-10 w-52 rounded-box border border-base-300 bg-base-100 p-1 text-sm shadow-sm"
								popover
								id="group-menu-{g.id}"
								style="position-anchor:--group-{g.id}"
							>
								<li>
									<button onclick={() => run(g, onmembers)}>
										<Users class="size-4" aria-hidden="true" />{m.schools_groups_members()}
									</button>
								</li>
								<li>
									<button onclick={() => run(g, onedit)}>
										<Pencil class="size-4" aria-hidden="true" />{m.schools_groups_edit()}
									</button>
								</li>
								<li>
									<button class="text-error" onclick={() => run(g, ondelete)}>
										<Trash2 class="size-4" aria-hidden="true" />{m.schools_groups_delete()}
									</button>
								</li>
							</ul>
						{/if}
					</div>
				</li>
			{/each}
		</ul>
	{/if}
	<p class="border-t border-base-300 px-3 py-2 text-xs text-base-content/60">
		{m.schools_groups_hint()}
	</p>
</section>
