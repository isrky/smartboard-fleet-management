<!-- Read-only role × permission matrix, generated from the server's RBAC rules. -->
<script lang="ts">
	import { Check, Minus } from '@lucide/svelte';
	import { roleLabel } from '$lib/labels';
	import { m } from '$lib/paraglide/messages';
	import { roleOrder, type MatrixAction, type Role } from './types';

	let {
		matrix,
		actions,
		counts
	}: {
		matrix: Record<Role, Record<MatrixAction, boolean>>;
		actions: MatrixAction[];
		counts: Record<Role, number>;
	} = $props();

	const actionLabel: Record<MatrixAction, () => string> = {
		view: m.settings_perm_view,
		command: m.settings_perm_command,
		remote: m.settings_perm_remote,
		terminal: m.settings_perm_terminal,
		enroll: m.settings_perm_enroll,
		manage_school: m.settings_perm_manage_school,
		manage_software: m.settings_perm_manage_software,
		manage_scripts: m.settings_perm_manage_scripts,
		manage_alerts: m.settings_perm_manage_alerts,
		manage_users: m.settings_perm_manage_users,
		audit: m.settings_perm_audit
	};

	const roleDesc: Record<Role, () => string> = {
		superadmin: m.settings_role_desc_superadmin,
		school_admin: m.settings_role_desc_school_admin,
		technician: m.settings_role_desc_technician,
		viewer: m.settings_role_desc_viewer
	};
</script>

<div class="max-w-full overflow-x-auto">
	<table class="table table-sm">
		<thead>
			<tr>
				<th>{m.settings_matrix_permission()}</th>
				{#each roleOrder as r (r)}
					<th class="text-center align-bottom">
						<div class="text-base-content">{roleLabel[r]()}</div>
						<div class="font-mono text-xs font-normal tabular-nums">
							{m.settings_matrix_users({ n: counts[r] })}
						</div>
					</th>
				{/each}
			</tr>
		</thead>
		<tbody>
			{#each actions as a (a)}
				<tr class="hover:bg-base-200">
					<th class="font-normal">{actionLabel[a]()}</th>
					{#each roleOrder as r (r)}
						<td class="text-center">
							{#if matrix[r][a]}
								<Check class="inline size-4 text-success" aria-hidden="true" />
								<span class="sr-only">{m.common_yes()}</span>
							{:else}
								<Minus class="inline size-4 text-base-content/40" aria-hidden="true" />
								<span class="sr-only">{m.common_no()}</span>
							{/if}
						</td>
					{/each}
				</tr>
			{/each}
		</tbody>
		<tfoot>
			<tr>
				<th class="font-normal">{m.settings_matrix_scope()}</th>
				{#each roleOrder as r (r)}
					<td class="max-w-48 align-top text-xs font-normal whitespace-normal text-base-content/80"
						>{roleDesc[r]()}</td
					>
				{/each}
			</tr>
		</tfoot>
	</table>
</div>
