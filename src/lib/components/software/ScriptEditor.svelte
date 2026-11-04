<!-- Script editor: monospace body with line numbers, metadata, signature facts, save/run/delete. -->
<script lang="ts">
	import { CircleAlert, FileSignature, Play, Save, ShieldCheck, Trash2 } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { dateTime } from '$lib/format';
	import { m } from '$lib/paraglide/messages';
	import { toasts } from '$lib/toast.svelte';
	import CodeEditor from './CodeEditor.svelte';

	type Script = {
		id: string;
		schoolId?: string | null;
		schoolName?: string | null;
		name: string;
		description: string | null;
		interpreter: 'bash' | 'python3';
		timeoutSec: number;
		body: string;
		version: number;
		sha256: string;
		signature: string;
		signed: boolean;
		updatedAt: Date | string;
		updatedByName: string | null;
	};

	let {
		script = null,
		fingerprint,
		canEdit,
		onrun,
		schools = [],
		initialSchoolId = '',
		allowGlobal = false
	}: {
		script?: Script | null;
		fingerprint: string;
		canEdit: boolean;
		onrun?: () => void;
		/** Create form: selectable schools and whether a shared script is allowed. */
		schools?: { id: string; name: string }[];
		initialSchoolId?: string;
		allowGlobal?: boolean;
	} = $props();

	const uid = $props.id();
	const starter = {
		bash: '#!/bin/bash\nset -eu\n\n',
		python3: '#!/usr/bin/env python3\n\n'
	};

	// Local copy of the fields; the page re-mounts this component after each save.
	// svelte-ignore state_referenced_locally
	const initial = {
		name: script?.name ?? '',
		description: script?.description ?? '',
		interpreter: script?.interpreter ?? ('bash' as const),
		timeoutSec: script?.timeoutSec ?? 300,
		body: script?.body ?? starter.bash
	};
	let name = $state(initial.name);
	let description = $state(initial.description);
	let interpreter = $state<'bash' | 'python3'>(initial.interpreter);
	let timeoutSec = $state(initial.timeoutSec);
	let body = $state(initial.body);
	// svelte-ignore state_referenced_locally
	let school = $state(initialSchoolId || script?.schoolId || '');
	let saving = $state(false);
	let errorText = $state<string | null>(null);
	let form = $state<HTMLFormElement>();
	let deleteDlg = $state<HTMLDialogElement>();

	const dirty = $derived(
		name !== initial.name ||
			description !== initial.description ||
			interpreter !== initial.interpreter ||
			timeoutSec !== initial.timeoutSec ||
			body !== initial.body
	);
	const lines = $derived(body.split('\n').length);
	const bytes = $derived(new TextEncoder().encode(body).length);

	function changeInterpreter(next: 'bash' | 'python3') {
		// Swap the shebang of an untouched starter body.
		if (body === starter[interpreter]) body = starter[next];
		interpreter = next;
	}

	function message(code: unknown): string {
		switch (code) {
			case 'name':
				return m.scripts_err_name();
			case 'description':
				return m.scripts_err_description();
			case 'timeout':
				return m.scripts_err_timeout();
			case 'body':
				return m.scripts_err_body();
			case 'body_size':
				return m.scripts_err_body_size();
			case 'school':
				return m.scripts_err_school();
			case 'forbidden':
				return m.scripts_err_forbidden();
			default:
				return m.scripts_err_interpreter();
		}
	}

	function onkeydown(e: KeyboardEvent) {
		if (canEdit && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
			e.preventDefault();
			form?.requestSubmit();
		}
	}
</script>

<svelte:window {onkeydown} />

<form
	bind:this={form}
	method="POST"
	action="?/save"
	class="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]"
	use:enhance={({ action }) => {
		saving = true;
		errorText = null;
		const deleting = action.search.includes('delete');
		return async ({ result, update }) => {
			saving = false;
			if (result.type === 'failure') {
				errorText = message(result.data?.scriptError);
				return;
			}
			if (result.type === 'success' && typeof result.data?.saved === 'number') {
				toasts.push('success', m.scripts_saved({ version: result.data.saved }));
			} else if (result.type === 'redirect') {
				toasts.push(
					'success',
					deleting ? m.scripts_deleted({ name: initial.name }) : m.scripts_created()
				);
			}
			await update({ reset: false });
		};
	}}
>
	<section class="flex min-w-0 flex-col gap-2" aria-labelledby="{uid}-body-label">
		<div class="flex flex-wrap items-center justify-between gap-2">
			<h2 id="{uid}-body-label" class="font-semibold">{m.scripts_body()}</h2>
			<span class="font-mono text-xs text-base-content/70 tabular-nums">
				{interpreter} · {m.scripts_lines_bytes({ lines, bytes })}
				{#if dirty}<span class="ms-1 badge badge-soft badge-sm badge-warning"
						>{m.scripts_unsaved()}</span
					>{/if}
			</span>
		</div>
		<CodeEditor
			id="{uid}-body"
			name="body"
			label={m.scripts_body()}
			bind:value={body}
			readonly={!canEdit}
		/>
		{#if canEdit}
			<p class="text-xs text-base-content/70">
				{m.scripts_editor_hint()}
				<kbd class="kbd kbd-xs">Ctrl</kbd> + <kbd class="kbd kbd-xs">S</kbd>
			</p>
		{/if}
	</section>

	<aside class="flex min-w-0 flex-col gap-3">
		<fieldset class="fieldset" disabled={!canEdit}>
			<legend class="fieldset-legend">{m.scripts_details()}</legend>
			{#if !script && schools.length > 0}
				<label class="label" for="{uid}-school">{m.scripts_school()}</label>
				<select
					id="{uid}-school"
					name="schoolId"
					class="select w-full select-sm"
					bind:value={school}
				>
					{#if allowGlobal}<option value="">{m.scripts_school_global()}</option>{/if}
					{#each schools as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
				</select>
			{:else if script}
				<p class="mb-2 flex items-center gap-2 text-xs text-base-content/70">
					<span>{m.scripts_school()}:</span>
					<span class="badge badge-ghost badge-sm"
						>{script.schoolName ?? m.scripts_school_global()}</span
					>
				</p>
			{/if}
			<label class="label" for="{uid}-name">{m.scripts_name()}</label>
			<input
				id="{uid}-name"
				name="name"
				class="input w-full input-sm"
				required
				maxlength="120"
				placeholder={m.scripts_name_placeholder()}
				bind:value={name}
			/>
			<label class="label" for="{uid}-desc">{m.scripts_description()}</label>
			<textarea
				id="{uid}-desc"
				name="description"
				rows="3"
				maxlength="1000"
				class="textarea w-full textarea-sm"
				placeholder={m.scripts_description_placeholder()}
				bind:value={description}></textarea>
			<div class="grid grid-cols-2 gap-2">
				<div>
					<label class="label" for="{uid}-interp">{m.scripts_interpreter()}</label>
					<select
						id="{uid}-interp"
						name="interpreter"
						class="select w-full font-mono select-sm"
						value={interpreter}
						onchange={(e) => changeInterpreter(e.currentTarget.value as 'bash' | 'python3')}
					>
						<option value="bash">bash</option>
						<option value="python3">python3</option>
					</select>
				</div>
				<div>
					<label class="label" for="{uid}-timeout">{m.scripts_timeout()}</label>
					<input
						id="{uid}-timeout"
						name="timeoutSec"
						type="number"
						min="1"
						max="3600"
						required
						class="input w-full font-mono tabular-nums input-sm"
						bind:value={timeoutSec}
					/>
				</div>
			</div>
		</fieldset>

		<section
			class="rounded-box border border-base-300 p-3 text-sm"
			aria-labelledby="{uid}-sig-title"
		>
			<h3 id="{uid}-sig-title" class="flex items-center gap-1.5 pb-2 font-semibold">
				<FileSignature class="size-4" aria-hidden="true" />
				{m.scripts_signature_title()}
			</h3>
			<dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
				{#if script}
					<dt class="text-base-content/70">{m.scripts_version()}</dt>
					<dd class="font-mono tabular-nums">v{script.version}</dd>
					<dt class="text-base-content/70">SHA-256</dt>
					<dd class="font-mono text-xs break-all">{script.sha256}</dd>
					<dt class="text-base-content/70">{m.scripts_signature_state()}</dt>
					<dd>
						{#if script.signed}
							<span class="inline-flex items-center gap-1">
								<ShieldCheck class="size-3.5" aria-hidden="true" />
								{m.scripts_signed()}
							</span>
						{:else}
							<span class="inline-flex items-center gap-1 text-error">
								<CircleAlert class="size-3.5" aria-hidden="true" />
								{m.scripts_signature_invalid()}
							</span>
						{/if}
					</dd>
					<dt class="text-base-content/70">{m.scripts_updated()}</dt>
					<dd>
						{dateTime(script.updatedAt)}{#if script.updatedByName}<span
								class="text-base-content/70"
							>
								· {script.updatedByName}</span
							>{/if}
					</dd>
				{/if}
				<dt class="text-base-content/70">{m.scripts_key()}</dt>
				<dd class="font-mono text-xs">{fingerprint}</dd>
			</dl>
			<p class="pt-2 text-xs text-base-content/70">
				{script && !script.signed ? m.scripts_resign_hint() : m.scripts_signature_hint()}
			</p>
		</section>

		{#if errorText}
			<div role="alert" class="alert alert-soft text-sm alert-error">{errorText}</div>
		{/if}

		<div class="flex flex-wrap gap-2">
			{#if canEdit}
				<button
					type="submit"
					class="btn btn-primary btn-sm"
					disabled={saving || (!!script && !dirty)}
				>
					{#if saving}<span class="loading loading-xs loading-spinner"></span>{:else}<Save
							class="size-4"
							aria-hidden="true"
						/>{/if}
					{script ? m.scripts_save_version({ version: script.version + 1 }) : m.scripts_create()}
				</button>
			{/if}
			{#if script && onrun}
				<button type="button" class="btn btn-sm" onclick={onrun} disabled={dirty}>
					<Play class="size-4" aria-hidden="true" />
					{m.scripts_run_on()}
				</button>
			{/if}
			{#if script && canEdit}
				<button type="button" class="btn btn-ghost btn-sm" onclick={() => deleteDlg?.showModal()}>
					<Trash2 class="size-4" aria-hidden="true" />
					{m.common_delete()}
				</button>
			{/if}
		</div>
		{#if script && onrun && dirty}
			<p class="text-xs text-base-content/70">{m.scripts_run_save_first()}</p>
		{/if}
	</aside>

	{#if script && canEdit}
		<dialog
			bind:this={deleteDlg}
			class="modal modal-bottom sm:modal-middle"
			aria-labelledby="{uid}-del-title"
		>
			<div class="modal-box flex flex-col gap-3">
				<h2 id="{uid}-del-title" class="text-lg font-semibold">{m.scripts_delete_title()}</h2>
				<p class="text-sm">{m.scripts_delete_body({ name: script.name })}</p>
				<div class="modal-action mt-0">
					<button type="button" class="btn btn-sm" onclick={() => deleteDlg?.close()}
						>{m.common_cancel()}</button
					>
					<button type="submit" class="btn btn-error btn-sm" formaction="?/delete" formnovalidate>
						<Trash2 class="size-4" aria-hidden="true" />
						{m.common_delete()}
					</button>
				</div>
			</div>
		</dialog>
	{/if}
</form>
