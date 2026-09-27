<!-- Create / edit a package policy (form action ?/savePolicy). -->
<script lang="ts">
	import { enhance } from '$app/forms';
	import { m } from '$lib/paraglide/messages';
	import { toasts } from '$lib/toast.svelte';

	type Policy = {
		id: string;
		name: string;
		schoolId: string | null;
		groupId: string | null;
		required: string[];
		forbidden: string[];
		targetEtapVersion: string | null;
		enabled: boolean;
	};

	let {
		schools,
		groups,
		canCreateGlobal
	}: {
		schools: { id: string; name: string }[];
		groups: { id: string; name: string; schoolName: string | null }[];
		canCreateGlobal: boolean;
	} = $props();

	const uid = $props.id();
	let dialog = $state<HTMLDialogElement>();
	let saving = $state(false);
	let errorText = $state<string | null>(null);

	let id = $state<string | null>(null);
	let name = $state('');
	let scopeKind = $state<'global' | 'school' | 'group'>('school');
	let schoolId = $state('');
	let groupId = $state('');
	let required = $state('');
	let forbidden = $state('');
	let target = $state('');
	let enabled = $state(true);

	export function open(policy?: Policy) {
		errorText = null;
		id = policy?.id ?? null;
		name = policy?.name ?? '';
		scopeKind = policy
			? policy.groupId
				? 'group'
				: policy.schoolId
					? 'school'
					: 'global'
			: canCreateGlobal
				? 'global'
				: 'school';
		schoolId = policy?.schoolId ?? schools[0]?.id ?? '';
		groupId = policy?.groupId ?? groups[0]?.id ?? '';
		required = policy?.required.join(' ') ?? '';
		forbidden = policy?.forbidden.join(' ') ?? '';
		target = policy?.targetEtapVersion ?? '';
		enabled = policy?.enabled ?? true;
		dialog?.showModal();
	}

	function message(code: unknown, detail: unknown): string {
		const d = typeof detail === 'string' ? detail : '';
		switch (code) {
			case 'name':
				return m.software_policy_err_name();
			case 'school':
				return m.software_policy_err_school();
			case 'group':
				return m.software_policy_err_group();
			case 'invalid_packages':
				return m.software_policy_err_invalid({ names: d });
			case 'overlap':
				return m.software_policy_err_overlap({ names: d });
			case 'empty_rules':
				return m.software_policy_err_empty();
			case 'target':
				return m.software_policy_err_target();
			default:
				return m.software_policy_err_scope();
		}
	}
</script>

<dialog bind:this={dialog} class="modal modal-bottom sm:modal-middle" aria-labelledby="{uid}-title">
	<form
		method="POST"
		action="?/savePolicy"
		class="modal-box flex max-w-2xl flex-col gap-3"
		use:enhance={() => {
			saving = true;
			errorText = null;
			return async ({ result, update }) => {
				saving = false;
				if (result.type === 'failure') {
					errorText = message(result.data?.policyError, result.data?.detail);
					return;
				}
				if (result.type === 'success') {
					dialog?.close();
					toasts.push('success', m.software_policy_saved({ name }));
				}
				await update({ reset: false });
			};
		}}
	>
		<h2 id="{uid}-title" class="text-lg font-semibold">
			{id ? m.software_policy_edit_title() : m.software_policy_new_title()}
		</h2>
		{#if id}<input type="hidden" name="id" value={id} />{/if}

		<fieldset class="fieldset">
			<label class="label" for="{uid}-name">{m.software_policy_name()}</label>
			<input
				id="{uid}-name"
				name="name"
				class="input w-full input-sm"
				required
				maxlength="120"
				placeholder={m.software_policy_name_placeholder()}
				bind:value={name}
			/>
		</fieldset>

		<fieldset class="fieldset">
			<legend class="fieldset-legend">{m.software_policy_scope()}</legend>
			<div class="join" role="radiogroup" aria-label={m.software_policy_scope()}>
				{#if canCreateGlobal}
					<input
						class="btn join-item btn-sm"
						type="radio"
						name="scope"
						value="global"
						aria-label={m.software_scope_global()}
						bind:group={scopeKind}
					/>
				{/if}
				<input
					class="btn join-item btn-sm"
					type="radio"
					name="scope"
					value="school"
					aria-label={m.software_scope_school()}
					bind:group={scopeKind}
				/>
				<input
					class="btn join-item btn-sm"
					type="radio"
					name="scope"
					value="group"
					aria-label={m.software_scope_group()}
					bind:group={scopeKind}
					disabled={groups.length === 0}
				/>
			</div>
			{#if scopeKind === 'school'}
				<label class="label" for="{uid}-school">{m.software_policy_school()}</label>
				<select
					id="{uid}-school"
					name="schoolId"
					class="select w-full select-sm"
					required
					bind:value={schoolId}
				>
					{#each schools as s (s.id)}
						<option value={s.id}>{s.name}</option>
					{/each}
				</select>
			{:else if scopeKind === 'group'}
				<label class="label" for="{uid}-group">{m.software_policy_group()}</label>
				<select
					id="{uid}-group"
					name="groupId"
					class="select w-full select-sm"
					required
					bind:value={groupId}
				>
					{#each groups as g (g.id)}
						<option value={g.id}>{g.name}{g.schoolName ? ` · ${g.schoolName}` : ''}</option>
					{/each}
				</select>
			{:else}
				<p class="label">{m.software_policy_global_hint()}</p>
			{/if}
		</fieldset>

		<div class="grid gap-3 sm:grid-cols-2">
			<fieldset class="fieldset">
				<label class="label" for="{uid}-req">{m.software_policy_required()}</label>
				<textarea
					id="{uid}-req"
					name="required"
					rows="3"
					class="textarea w-full font-mono textarea-sm"
					placeholder="eta-register firefox-esr"
					bind:value={required}></textarea>
				<p class="label">{m.software_policy_packages_hint()}</p>
			</fieldset>
			<fieldset class="fieldset">
				<label class="label" for="{uid}-forb">{m.software_policy_forbidden()}</label>
				<textarea
					id="{uid}-forb"
					name="forbidden"
					rows="3"
					class="textarea w-full font-mono textarea-sm"
					placeholder="steam teamviewer"
					bind:value={forbidden}></textarea>
				<p class="label">{m.software_policy_packages_hint()}</p>
			</fieldset>
		</div>

		<div class="grid items-end gap-3 sm:grid-cols-2">
			<fieldset class="fieldset">
				<label class="label" for="{uid}-target">{m.software_policy_target()}</label>
				<input
					id="{uid}-target"
					name="targetEtapVersion"
					class="input w-full font-mono input-sm"
					placeholder="23.4"
					maxlength="32"
					pattern="[0-9][0-9A-Za-z.+~\-]*"
					bind:value={target}
				/>
				<p class="label">{m.software_policy_target_hint()}</p>
			</fieldset>
			<fieldset class="fieldset">
				<label class="label cursor-pointer gap-2 text-base-content">
					<input type="checkbox" name="enabled" class="toggle toggle-sm" bind:checked={enabled} />
					{m.software_policy_enabled()}
				</label>
				<p class="label">{m.software_policy_enabled_hint()}</p>
			</fieldset>
		</div>

		{#if errorText}
			<div role="alert" class="alert alert-soft text-sm alert-error">{errorText}</div>
		{/if}

		<div class="modal-action mt-0">
			<button type="button" class="btn btn-sm" onclick={() => dialog?.close()}
				>{m.common_cancel()}</button
			>
			<button type="submit" class="btn btn-primary btn-sm" disabled={saving}>
				{#if saving}<span class="loading loading-xs loading-spinner"></span>{/if}
				{m.common_save()}
			</button>
		</div>
	</form>
	<form method="dialog" class="modal-backdrop"><button>{m.common_close()}</button></form>
</dialog>
