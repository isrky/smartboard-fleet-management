<!--
  Create a user, or edit an existing user's role and schools.
  <UserDialog bind:this={dlg} schools={...} selfId={...} />  dlg.open() / dlg.open(user)
-->
<script lang="ts">
	import { Dices, Save, UserPlus } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { roleLabel } from '$lib/labels';
	import { m } from '$lib/paraglide/messages';
	import { generatePassword, settingsError } from './errors';
	import { submitWithToast } from './submit';
	import { roleOrder, type Role, type SchoolOption, type UserRow } from './types';

	let { schools, selfId }: { schools: SchoolOption[]; selfId: string } = $props();

	const uid = $props.id();
	let dialog = $state<HTMLDialogElement>();
	let editing = $state<UserRow | null>(null);
	let role = $state<Role>('technician');
	let selected = $state<string[]>([]);
	let password = $state('');
	let busy = $state(false);
	let filter = $state('');

	const isSelf = $derived(editing?.id === selfId);
	const visibleSchools = $derived(
		filter
			? schools.filter((s) =>
					s.name.toLocaleLowerCase('tr').includes(filter.toLocaleLowerCase('tr'))
				)
			: schools
	);

	export function open(user?: UserRow) {
		editing = user ?? null;
		role = user?.role ?? 'technician';
		selected = user?.schools.map((s) => s.id) ?? [];
		password = user ? '' : generatePassword();
		filter = '';
		dialog?.showModal();
	}
</script>

<dialog bind:this={dialog} class="modal modal-bottom sm:modal-middle" aria-labelledby="{uid}-title">
	<form
		method="POST"
		action={editing ? '?/updateUser' : '?/createUser'}
		class="modal-box flex max-h-[90dvh] flex-col gap-2"
		use:enhance={submitWithToast({
			success: () => (editing ? m.settings_user_updated() : m.settings_user_created()),
			error: settingsError,
			pending: (b) => (busy = b),
			onSuccess: () => dialog?.close()
		})}
	>
		<h2 id="{uid}-title" class="text-lg font-semibold">
			{editing
				? m.settings_user_edit_title({ name: editing.name })
				: m.settings_user_create_title()}
		</h2>

		{#if editing}
			<input type="hidden" name="userId" value={editing.id} />
			<p class="font-mono text-xs text-base-content/70">{editing.email}</p>
		{:else}
			<fieldset class="fieldset">
				<label class="label" for="{uid}-name">{m.settings_field_name()}</label>
				<input
					id="{uid}-name"
					name="name"
					class="validator input w-full input-sm"
					required
					minlength="2"
					maxlength="100"
					autocomplete="off"
				/>
				<label class="label" for="{uid}-email">{m.settings_field_email()}</label>
				<input
					id="{uid}-email"
					name="email"
					type="email"
					class="validator input w-full input-sm"
					required
					maxlength="254"
					autocomplete="off"
					placeholder="ad.soyad@meb.gov.tr"
				/>
				<p class="validator-hint hidden">{m.settings_error_email()}</p>
			</fieldset>
		{/if}

		<fieldset class="fieldset">
			<label class="label" for="{uid}-role">{m.settings_field_role()}</label>
			<select
				id="{uid}-role"
				name="role"
				class="select w-full select-sm"
				bind:value={role}
				disabled={isSelf}
			>
				{#each roleOrder as r (r)}
					<option value={r}>{roleLabel[r]()}</option>
				{/each}
			</select>
			{#if isSelf}
				<input type="hidden" name="role" value={role} />
				<p class="label whitespace-normal">{m.settings_user_self_role_hint()}</p>
			{/if}
		</fieldset>

		{#if role === 'superadmin'}
			<p class="rounded-box border border-base-300 p-2 text-sm">
				{m.settings_user_superadmin_schools()}
			</p>
		{:else}
			<fieldset class="fieldset min-h-0">
				<legend class="fieldset-legend">
					{m.settings_field_schools()}
					<span class="badge badge-ghost font-mono badge-sm tabular-nums">{selected.length}</span>
				</legend>
				{#if schools.length > 8}
					<input
						class="input w-full input-sm"
						type="search"
						placeholder={m.settings_user_school_search()}
						aria-label={m.settings_user_school_search()}
						bind:value={filter}
					/>
				{/if}
				<div class="max-h-48 overflow-y-auto rounded-box border border-base-300 p-2">
					{#each visibleSchools as s (s.id)}
						<label class="label w-full py-0.5 text-base-content">
							<input
								type="checkbox"
								class="checkbox checkbox-sm"
								name="schoolIds"
								value={s.id}
								bind:group={selected}
							/>
							{s.name}
						</label>
					{:else}
						<p class="text-sm text-base-content/70">{m.settings_user_no_school_match()}</p>
					{/each}
					<!-- keep selections that are filtered out of view -->
					{#each selected.filter((id) => !visibleSchools.some((s) => s.id === id)) as id (id)}
						<input type="hidden" name="schoolIds" value={id} />
					{/each}
				</div>
				<p class="label whitespace-normal">{m.settings_user_schools_hint()}</p>
			</fieldset>
		{/if}

		{#if !editing}
			<fieldset class="fieldset">
				<label class="label" for="{uid}-pw">{m.settings_field_initial_password()}</label>
				<div class="join w-full">
					<input
						id="{uid}-pw"
						name="password"
						class="input join-item w-full font-mono input-sm"
						required
						minlength="8"
						maxlength="128"
						autocomplete="off"
						bind:value={password}
					/>
					<button
						type="button"
						class="btn join-item btn-sm"
						onclick={() => (password = generatePassword())}
					>
						<Dices class="size-4" aria-hidden="true" />
						{m.settings_generate()}
					</button>
				</div>
				<p class="label whitespace-normal">{m.settings_user_password_hint()}</p>
			</fieldset>
		{/if}

		<div class="modal-action mt-0">
			<button type="button" class="btn btn-sm" onclick={() => dialog?.close()}
				>{m.common_cancel()}</button
			>
			<button
				class="btn btn-primary btn-sm"
				disabled={busy || (role !== 'superadmin' && selected.length === 0)}
			>
				{#if busy}
					<span class="loading loading-xs loading-spinner"></span>
				{:else if editing}
					<Save class="size-4" aria-hidden="true" />
				{:else}
					<UserPlus class="size-4" aria-hidden="true" />
				{/if}
				{editing ? m.common_save() : m.settings_user_create()}
			</button>
		</div>
	</form>
	<form method="dialog" class="modal-backdrop"><button>{m.common_close()}</button></form>
</dialog>
