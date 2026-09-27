<!--
  Multi-select boards for one of two actions:
  - mode "members": set the members of a device group (?/setGroupMembers)
  - mode "assign":  move boards into a classroom, or unassign them (?/assignBoards)
-->
<script lang="ts">
	import { m } from '$lib/paraglide/messages';
	import ActionDialog from './ActionDialog.svelte';
	import BoardPicker from './BoardPicker.svelte';
	import { blockLabel, floorLabel, type BoardRow, type GroupRow, type RoomRow } from './model';

	let {
		mode,
		boards,
		rooms,
		group = null
	}: {
		mode: 'members' | 'assign';
		boards: BoardRow[];
		rooms: RoomRow[];
		group?: GroupRow | null;
	} = $props();

	const uid = $props.id();
	let dialog = $state<ReturnType<typeof ActionDialog>>();
	let selected = $state<string[]>([]);
	let roomId = $state('');

	export function open(initial: string[] = [], targetRoomId: string | null = null) {
		selected = initial;
		roomId = targetRoomId ?? rooms[0]?.id ?? '';
		dialog?.open();
	}

	const targetName = $derived(
		rooms.find((r) => r.id === roomId)?.name ?? m.schools_unassigned_title()
	);
</script>

<ActionDialog
	bind:this={dialog}
	wide
	action={mode === 'members' ? '?/setGroupMembers' : '?/assignBoards'}
	title={mode === 'members'
		? m.schools_members_title({ name: group?.name ?? '' })
		: m.schools_assign_title()}
	description={mode === 'members' ? m.schools_members_desc() : m.schools_assign_desc()}
	submitLabel={mode === 'members'
		? m.schools_members_submit({ n: selected.length })
		: m.schools_assign_submit({ n: selected.length, room: targetName })}
	disabled={mode === 'assign' && selected.length === 0}
	successMessage={mode === 'members' ? m.schools_toast_members() : m.schools_toast_assigned()}
>
	{#if mode === 'members'}
		<input type="hidden" name="groupId" value={group?.id ?? ''} />
	{:else}
		<fieldset class="fieldset">
			<label class="label text-xs text-base-content" for="{uid}-room"
				>{m.schools_assign_target()}</label
			>
			<select id="{uid}-room" name="roomId" class="select w-full select-sm" bind:value={roomId}>
				{#each rooms as r (r.id)}
					<option value={r.id}>{r.name} — {blockLabel(r.block)} · {floorLabel(r.floor)}</option>
				{/each}
				<option value="">{m.schools_assign_unassign()}</option>
			</select>
		</fieldset>
	{/if}
	<BoardPicker {boards} {rooms} bind:selected legend={m.schools_picker_legend()} />
</ActionDialog>
