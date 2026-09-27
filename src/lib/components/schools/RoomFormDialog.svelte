<!-- Create or edit a classroom: name, building block and floor. -->
<script lang="ts">
	import { m } from '$lib/paraglide/messages';
	import ActionDialog from './ActionDialog.svelte';
	import TextField from './TextField.svelte';
	import type { RoomRow } from './model';

	let {
		room = null,
		blocks,
		defaults = null
	}: {
		/** null = create */
		room?: RoomRow | null;
		/** Existing block names, offered as suggestions. */
		blocks: string[];
		/** Prefill for create (e.g. "add a room to A Blok · 2. kat"). */
		defaults?: { block: string | null; floor: number | null } | null;
	} = $props();

	let dialog = $state<ReturnType<typeof ActionDialog>>();
	export function open() {
		dialog?.open();
	}
</script>

<ActionDialog
	bind:this={dialog}
	action={room ? '?/updateRoom' : '?/createRoom'}
	title={room ? m.schools_room_form_edit({ room: room.name }) : m.schools_room_form_create()}
	description={m.schools_room_form_desc()}
	submitLabel={room ? m.common_save() : m.schools_room_form_create_submit()}
	successMessage={room ? m.schools_toast_room_updated() : m.schools_toast_room_created()}
>
	{#snippet children({ errors, uid })}
		{#if room}<input type="hidden" name="roomId" value={room.id} />{/if}
		<fieldset class="fieldset">
			<legend class="sr-only">{m.schools_room_form_legend()}</legend>
			<TextField
				id="{uid}-name"
				name="name"
				label={m.schools_room_field_name()}
				value={room?.name}
				error={errors.name}
				required
				maxlength={60}
				placeholder={m.schools_room_field_name_placeholder()}
			/>
			<div class="grid grid-cols-[1fr_7rem] gap-2">
				<TextField
					id="{uid}-block"
					name="block"
					label={m.schools_room_field_block()}
					value={room ? room.block : (defaults?.block ?? '')}
					error={errors.block}
					optional
					optionalText={m.schools_optional()}
					maxlength={30}
					list="{uid}-blocks"
					placeholder="A Blok"
				/>
				<TextField
					id="{uid}-floor"
					name="floor"
					label={m.schools_room_field_floor()}
					value={room ? room.floor : (defaults?.floor ?? '')}
					error={errors.floor}
					mono
					type="number"
					min={-5}
					max={40}
					step={1}
					hint={m.schools_room_field_floor_hint()}
				/>
			</div>
			<datalist id="{uid}-blocks">
				{#each blocks as b (b)}<option value={b}></option>{/each}
			</datalist>
		</fieldset>
	{/snippet}
</ActionDialog>
