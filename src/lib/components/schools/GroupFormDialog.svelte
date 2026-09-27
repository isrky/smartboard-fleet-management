<!-- Create a device group (with initial boards) or rename / recolor one. -->
<script lang="ts">
	import { m } from '$lib/paraglide/messages';
	import ActionDialog from './ActionDialog.svelte';
	import BoardPicker from './BoardPicker.svelte';
	import TextField from './TextField.svelte';
	import {
		errorText,
		groupColorLabel,
		groupColors,
		groupStatusClass,
		type BoardRow,
		type GroupRow,
		type RoomRow
	} from './model';

	let {
		group = null,
		boards,
		rooms
	}: { group?: GroupRow | null; boards: BoardRow[]; rooms: RoomRow[] } = $props();

	let dialog = $state<ReturnType<typeof ActionDialog>>();
	let selected = $state<string[]>([]);

	export function open(initial: string[] = []) {
		selected = initial;
		dialog?.open();
	}
</script>

<ActionDialog
	bind:this={dialog}
	action={group ? '?/updateGroup' : '?/createGroup'}
	wide={!group}
	title={group ? m.schools_group_form_edit({ name: group.name }) : m.schools_group_form_create()}
	description={m.schools_group_form_desc()}
	submitLabel={group ? m.common_save() : m.schools_group_form_create_submit()}
	successMessage={group ? m.schools_toast_group_updated() : m.schools_toast_group_created()}
>
	{#snippet children({ errors, uid })}
		{#if group}<input type="hidden" name="groupId" value={group.id} />{/if}
		<TextField
			id="{uid}-name"
			name="name"
			label={m.schools_group_field_name()}
			value={group?.name}
			error={errors.name}
			required
			maxlength={60}
			placeholder={m.schools_group_field_name_placeholder()}
		/>
		<fieldset class="fieldset">
			<legend class="fieldset-legend">{m.schools_group_field_color()}</legend>
			<div class="flex flex-wrap gap-1">
				{#each groupColors as c (c)}
					<label
						class="btn gap-1.5 btn-ghost btn-xs has-checked:btn-active has-focus-visible:outline-2 has-focus-visible:outline-primary"
					>
						<input
							type="radio"
							name="color"
							value={c}
							class="sr-only"
							checked={(group?.color ?? 'neutral') === c}
						/>
						<span class={['status status-md', groupStatusClass[c]]} aria-hidden="true"></span>
						{groupColorLabel[c]()}
					</label>
				{/each}
			</div>
			{#if errors.color}<p class="text-xs text-error">{errorText(errors.color)}</p>{/if}
		</fieldset>
		{#if !group}
			<BoardPicker {boards} {rooms} bind:selected legend={m.schools_group_field_members()} />
		{/if}
	{/snippet}
</ActionDialog>
