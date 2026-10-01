<!--
  "Run on…": pick a school or group, then hand over to the shared CommandDialog with run_script.
  The chosen script id is passed along as a preset so CommandDialog runs *this* script, not the
  first one in the library.
-->
<script lang="ts">
	import { Info, Play } from '@lucide/svelte';
	import { tick } from 'svelte';
	import CommandDialog from '$lib/components/CommandDialog.svelte';
	import type { JobTarget } from '$lib/server/db/schema/fleet';
	import type { TargetOptions } from '$lib/server/software/queries';
	import { m } from '$lib/paraglide/messages';

	let { targets, defaultSchoolId }: { targets: TargetOptions; defaultSchoolId: string | null } =
		$props();

	const uid = $props.id();
	let dialog = $state<HTMLDialogElement>();
	let cmd = $state<ReturnType<typeof CommandDialog>>();
	let scriptLabel = $state('');
	let scriptId = $state('');
	let kind = $state<'school' | 'group'>('school');
	let schoolId = $state('');
	let groupId = $state('');
	let target = $state<JobTarget>({});
	let targetCount = $state(0);

	const count = $derived(
		kind === 'school'
			? (targets.schools.find((s) => s.id === schoolId)?.boards ?? 0)
			: (targets.groups.find((g) => g.id === groupId)?.boards ?? 0)
	);

	export function open(script: { id: string; name: string; version: number }) {
		scriptLabel = `${script.name} (v${script.version})`;
		scriptId = script.id;
		kind = 'school';
		schoolId = defaultSchoolId ?? targets.schools[0]?.id ?? '';
		groupId = targets.groups[0]?.id ?? '';
		dialog?.showModal();
	}

	async function next(e: SubmitEvent) {
		e.preventDefault();
		target = kind === 'school' ? { schoolIds: [schoolId] } : { groupIds: [groupId] };
		targetCount = count;
		dialog?.close();
		await tick();
		cmd?.open('run_script', { scriptId });
	}
</script>

<dialog bind:this={dialog} class="modal modal-bottom sm:modal-middle" aria-labelledby="{uid}-title">
	<form class="modal-box flex flex-col gap-3" onsubmit={next}>
		<div>
			<h2 id="{uid}-title" class="text-lg font-semibold">{m.scripts_run_title()}</h2>
			<p class="font-mono text-sm text-base-content/70">{scriptLabel}</p>
		</div>

		<fieldset class="fieldset">
			<legend class="fieldset-legend">{m.scripts_run_target()}</legend>
			<div class="join" role="radiogroup" aria-label={m.scripts_run_target()}>
				<input
					class="btn join-item btn-sm"
					type="radio"
					name="{uid}-kind"
					value="school"
					aria-label={m.scripts_run_school()}
					bind:group={kind}
				/>
				<input
					class="btn join-item btn-sm"
					type="radio"
					name="{uid}-kind"
					value="group"
					aria-label={m.scripts_run_group()}
					bind:group={kind}
					disabled={targets.groups.length === 0}
				/>
			</div>
			{#if kind === 'school'}
				<label class="label" for="{uid}-school">{m.scripts_run_school()}</label>
				<select id="{uid}-school" class="select w-full select-sm" required bind:value={schoolId}>
					{#each targets.schools as s (s.id)}
						<option value={s.id}>{s.name} · {s.boards}</option>
					{/each}
				</select>
			{:else}
				<label class="label" for="{uid}-group">{m.scripts_run_group()}</label>
				<select id="{uid}-group" class="select w-full select-sm" required bind:value={groupId}>
					{#each targets.groups as g (g.id)}
						<option value={g.id}
							>{g.name}{g.schoolName ? ` · ${g.schoolName}` : ''} · {g.boards}</option
						>
					{/each}
				</select>
			{/if}
			<p class="label font-mono tabular-nums">{m.scripts_run_count({ count })}</p>
		</fieldset>

		<div role="note" class="alert alert-soft text-sm alert-info">
			<Info class="size-4" aria-hidden="true" />
			<span>{m.scripts_run_confirm_note({ script: scriptLabel })}</span>
		</div>

		<div class="modal-action mt-0">
			<button type="button" class="btn btn-sm" onclick={() => dialog?.close()}
				>{m.common_cancel()}</button
			>
			<button type="submit" class="btn btn-primary btn-sm" disabled={count === 0}>
				<Play class="size-4" aria-hidden="true" />
				{m.scripts_run_continue()}
			</button>
		</div>
	</form>
	<form method="dialog" class="modal-backdrop"><button>{m.common_close()}</button></form>
</dialog>

<CommandDialog bind:this={cmd} {target} count={targetCount} />
