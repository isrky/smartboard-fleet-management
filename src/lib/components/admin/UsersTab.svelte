<script lang="ts">
	import {
		EllipsisVertical,
		KeyRound,
		Lock,
		Search,
		ShieldCheck,
		Trash2,
		UserPen,
		UserPlus
	} from '@lucide/svelte';
	import { dateTime, number, relativeTime } from '$lib/format';
	import { roleLabel } from '$lib/labels';
	import { m } from '$lib/paraglide/messages';
	import PermissionMatrix from './PermissionMatrix.svelte';
	import UserActionDialog from './UserActionDialog.svelte';
	import UserDialog from './UserDialog.svelte';
	import { roleOrder, type Role, type SchoolOption, type UserRow, type UsersData } from './types';

	let { users, schools }: { users: UsersData; schools: SchoolOption[] } = $props();

	const uid = $props.id();
	let userDialog = $state<ReturnType<typeof UserDialog>>();
	let actionDialog = $state<ReturnType<typeof UserActionDialog>>();
	let query = $state('');
	let roleFilter = $state<Role | ''>('');

	const counts = $derived(
		Object.fromEntries(
			roleOrder.map((r) => [r, users.list.filter((u) => u.role === r).length])
		) as Record<Role, number>
	);
	const withoutSchool = $derived(
		users.list.filter((u) => u.role !== 'superadmin' && u.schools.length === 0).length
	);
	const signedIn = $derived(users.list.filter((u) => u.activeSessions > 0).length);
	const rows = $derived.by(() => {
		const q = query.trim().toLocaleLowerCase('tr');
		return users.list.filter(
			(u) =>
				(!roleFilter || u.role === roleFilter) &&
				(!q ||
					u.name.toLocaleLowerCase('tr').includes(q) ||
					u.email.toLowerCase().includes(q) ||
					u.schools.some((s) => s.name.toLocaleLowerCase('tr').includes(q)))
		);
	});

	function run(e: MouseEvent, fn: () => void) {
		(e.currentTarget as HTMLElement).closest<HTMLElement>('[popover]')?.hidePopover();
		fn();
	}

	const menuId = (u: UserRow) => `${uid}-menu-${u.id}`;
</script>

<div class="flex flex-col gap-4">
	<div class="stats w-full stats-vertical rounded-box border border-base-300 sm:stats-horizontal">
		<div class="stat py-2">
			<div class="stat-title">{m.settings_users_stat_total()}</div>
			<div class="stat-value font-mono text-2xl tabular-nums">{number(users.list.length)}</div>
		</div>
		<div class="stat py-2">
			<div class="stat-title">{roleLabel.superadmin()}</div>
			<div class="stat-value font-mono text-2xl tabular-nums">{number(counts.superadmin)}</div>
			{#if counts.superadmin === 1}<div class="stat-desc">
					{m.settings_users_stat_single_admin()}
				</div>{/if}
		</div>
		<div class="stat py-2">
			<div class="stat-title">{m.settings_users_stat_signed_in()}</div>
			<div class="stat-value font-mono text-2xl tabular-nums">{number(signedIn)}</div>
		</div>
		<div class="stat py-2">
			<div class="stat-title">{m.settings_users_stat_no_school()}</div>
			<div
				class={['stat-value font-mono text-2xl tabular-nums', withoutSchool > 0 && 'text-warning']}
			>
				{number(withoutSchool)}
			</div>
			{#if withoutSchool > 0}<div class="stat-desc">
					{m.settings_users_stat_no_school_hint()}
				</div>{/if}
		</div>
	</div>

	<section class="rounded-box border border-base-300" aria-labelledby="{uid}-list">
		<div class="flex flex-wrap items-center gap-2 border-b border-base-300 px-4 py-2">
			<h2 id="{uid}-list" class="mr-auto font-semibold">{m.settings_users_title()}</h2>
			<label class="input w-full input-sm sm:w-64">
				<Search class="size-4 opacity-60" aria-hidden="true" />
				<input
					type="search"
					placeholder={m.settings_users_search()}
					aria-label={m.settings_users_search()}
					bind:value={query}
				/>
			</label>
			<div class="filter" role="radiogroup" aria-label={m.settings_field_role()}>
				<input
					class="btn filter-reset btn-sm"
					type="radio"
					name="{uid}-role"
					value=""
					aria-label={m.common_all()}
					bind:group={roleFilter}
				/>
				{#each roleOrder as r (r)}
					<input
						class="btn btn-sm"
						type="radio"
						name="{uid}-role"
						value={r}
						aria-label={roleLabel[r]()}
						bind:group={roleFilter}
					/>
				{/each}
			</div>
			<button class="btn btn-primary btn-sm" onclick={() => userDialog?.open()}>
				<UserPlus class="size-4" aria-hidden="true" />
				{m.settings_user_create()}
			</button>
		</div>

		{#if rows.length === 0}
			<div class="flex flex-wrap items-center gap-2 px-4 py-6 text-sm text-base-content/70">
				{m.settings_users_empty()}
				<button class="btn btn-xs" onclick={() => ((query = ''), (roleFilter = ''))}
					>{m.common_clear_filters()}</button
				>
			</div>
		{:else}
			<div class="max-w-full overflow-x-auto">
				<table class="table table-sm">
					<thead>
						<tr>
							<th>{m.settings_col_user()}</th>
							<th>{m.settings_field_role()}</th>
							<th>{m.settings_field_schools()}</th>
							<th>{m.settings_col_activity()}</th>
							<th>{m.settings_col_created()}</th>
							<th><span class="sr-only">{m.common_actions()}</span></th>
						</tr>
					</thead>
					<tbody>
						{#each rows as u (u.id)}
							<tr class="hover:bg-base-200">
								<td>
									<div class="font-medium">
										{u.name}
										{#if u.id === users.selfId}<span class="badge badge-ghost badge-xs"
												>{m.settings_users_you()}</span
											>{/if}
									</div>
									<div class="font-mono text-xs text-base-content/70">{u.email}</div>
								</td>
								<td class="whitespace-nowrap">
									<span class="badge badge-ghost badge-sm">
										{#if u.role === 'superadmin'}<ShieldCheck
												class="size-3"
												aria-hidden="true"
											/>{/if}
										{roleLabel[u.role]()}
									</span>
								</td>
								<td class="max-w-72">
									{#if u.role === 'superadmin'}
										<span class="text-sm text-base-content/70">{m.settings_all_schools()}</span>
									{:else if u.schools.length === 0}
										<span class="text-sm text-warning">{m.settings_no_schools()}</span>
									{:else}
										<div class="flex flex-wrap gap-1">
											{#each u.schools.slice(0, 3) as s (s.id)}
												<span class="badge badge-ghost badge-sm">{s.name}</span>
											{/each}
											{#if u.schools.length > 3}
												<span
													class="badge badge-ghost font-mono badge-sm"
													title={u.schools.map((s) => s.name).join(', ')}
												>
													+{u.schools.length - 3}
												</span>
											{/if}
										</div>
									{/if}
								</td>
								<td class="whitespace-nowrap">
									{#if u.activeSessions > 0}
										<span class="inline-flex items-center gap-1.5 text-sm">
											<span class="status status-success" aria-hidden="true"></span>
											{m.settings_users_sessions({ n: u.activeSessions })}
										</span>
										<div class="text-xs text-base-content/70">{relativeTime(u.lastSeenAt)}</div>
									{:else}
										<span class="text-sm text-base-content/70">{m.settings_users_signed_out()}</span
										>
									{/if}
								</td>
								<td class="font-mono text-xs whitespace-nowrap tabular-nums"
									>{dateTime(u.createdAt)}</td
								>
								<td class="text-right">
									<button
										class="btn btn-ghost btn-xs"
										popovertarget={menuId(u)}
										style="anchor-name:--{menuId(u)}"
										aria-label={m.settings_users_actions_for({ name: u.name })}
									>
										<EllipsisVertical class="size-4" aria-hidden="true" />
									</button>
									<ul
										class="menu dropdown dropdown-end w-56 menu-sm rounded-box border border-base-300 bg-base-100 p-1 shadow-sm"
										popover
										id={menuId(u)}
										style="position-anchor:--{menuId(u)}"
									>
										<li>
											<button onclick={(e) => run(e, () => userDialog?.open(u))}>
												<UserPen class="size-4" aria-hidden="true" />{m.settings_user_edit()}
											</button>
										</li>
										<li>
											<button onclick={(e) => run(e, () => actionDialog?.open('reset', u))}>
												<KeyRound class="size-4" aria-hidden="true" />{m.settings_user_reset()}
											</button>
										</li>
										{#if u.id !== users.selfId}
											<li>
												<button onclick={(e) => run(e, () => actionDialog?.open('lock', u))}>
													<Lock class="size-4" aria-hidden="true" />{m.settings_user_lock()}
												</button>
											</li>
											<li>
												<button
													class="text-error"
													onclick={(e) => run(e, () => actionDialog?.open('delete', u))}
												>
													<Trash2 class="size-4" aria-hidden="true" />{m.settings_user_delete()}
												</button>
											</li>
										{/if}
									</ul>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</section>

	<section class="rounded-box border border-base-300" aria-labelledby="{uid}-matrix">
		<div class="border-b border-base-300 px-4 py-2">
			<h2 id="{uid}-matrix" class="font-semibold">{m.settings_matrix_title()}</h2>
			<p class="text-xs text-base-content/70">{m.settings_matrix_subtitle()}</p>
		</div>
		<PermissionMatrix matrix={users.matrix} actions={users.actions} {counts} />
	</section>
</div>

<UserDialog bind:this={userDialog} {schools} selfId={users.selfId} />
<UserActionDialog bind:this={actionDialog} />
