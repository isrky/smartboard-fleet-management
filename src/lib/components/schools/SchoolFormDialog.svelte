<!-- Create or edit a school's identity, location and contact details. -->
<script lang="ts">
	import { m } from '$lib/paraglide/messages';
	import ActionDialog from './ActionDialog.svelte';
	import TextField from './TextField.svelte';
	import type { SchoolFields } from './model';

	let {
		action,
		school = null,
		id = null
	}: {
		/** e.g. "?/create" or "/schools?/update" */
		action: string;
		/** null = create mode */
		school?: SchoolFields | null;
		id?: string | null;
	} = $props();

	let dialog = $state<ReturnType<typeof ActionDialog>>();
	export function open() {
		dialog?.open();
	}

	const editing = $derived(school !== null);
</script>

<ActionDialog
	bind:this={dialog}
	{action}
	wide
	title={editing
		? m.schools_form_edit_title({ name: school?.name ?? '' })
		: m.schools_form_create_title()}
	description={editing ? undefined : m.schools_form_create_desc()}
	submitLabel={editing ? m.common_save() : m.schools_form_create_submit()}
	successMessage={editing ? m.schools_toast_updated() : m.schools_toast_created()}
>
	{#snippet children({ errors, uid })}
		{#if id}<input type="hidden" name="id" value={id} />{/if}
		<fieldset class="fieldset">
			<legend class="fieldset-legend">{m.schools_form_identity()}</legend>
			<div class="grid gap-2 sm:grid-cols-[1fr_10rem]">
				<TextField
					id="{uid}-name"
					name="name"
					label={m.schools_field_name()}
					value={school?.name}
					error={errors.name}
					required
					minlength={2}
					maxlength={120}
					placeholder={m.schools_field_name_placeholder()}
				/>
				<TextField
					id="{uid}-code"
					name="code"
					label={m.schools_field_code()}
					value={school?.code}
					error={errors.code}
					hint={m.schools_field_code_hint()}
					optional
					optionalText={m.schools_optional()}
					mono
					inputmode="numeric"
					pattern="[0-9]{'{6,8}'}"
					maxlength={8}
					placeholder="751234"
				/>
			</div>
		</fieldset>

		<fieldset class="fieldset">
			<legend class="fieldset-legend">{m.schools_form_location()}</legend>
			<div class="grid gap-2 sm:grid-cols-2">
				<TextField
					id="{uid}-city"
					name="city"
					label={m.schools_field_city()}
					value={school?.city}
					error={errors.city}
					optional
					optionalText={m.schools_optional()}
					maxlength={60}
					placeholder="Ankara"
				/>
				<TextField
					id="{uid}-district"
					name="district"
					label={m.schools_field_district()}
					value={school?.district}
					error={errors.district}
					optional
					optionalText={m.schools_optional()}
					maxlength={60}
					placeholder="Çankaya"
				/>
			</div>
			<label class="label justify-between text-xs" for="{uid}-address">
				<span class="text-base-content">{m.schools_field_address()}</span>
				<span>{m.schools_optional()}</span>
			</label>
			<textarea
				id="{uid}-address"
				name="address"
				rows="2"
				maxlength="300"
				class={['textarea w-full textarea-sm', errors.address && 'textarea-error']}
				>{school?.address ?? ''}</textarea
			>
		</fieldset>

		<fieldset class="fieldset">
			<legend class="fieldset-legend">{m.schools_form_contact()}</legend>
			<div class="grid gap-2 sm:grid-cols-2">
				<TextField
					id="{uid}-contact"
					name="contactName"
					label={m.schools_field_contact_name()}
					value={school?.contactName}
					error={errors.contactName}
					optional
					optionalText={m.schools_optional()}
					maxlength={120}
					placeholder={m.schools_field_contact_name_placeholder()}
					autocomplete="name"
				/>
				<TextField
					id="{uid}-phone"
					name="contactPhone"
					label={m.schools_field_contact_phone()}
					value={school?.contactPhone}
					error={errors.contactPhone}
					optional
					optionalText={m.schools_optional()}
					mono
					type="tel"
					maxlength={20}
					placeholder="0312 555 00 00"
					autocomplete="tel"
				/>
			</div>
		</fieldset>
	{/snippet}
</ActionDialog>
