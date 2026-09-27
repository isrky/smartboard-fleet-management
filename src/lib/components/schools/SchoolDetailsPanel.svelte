<!-- School identity, address and the on-site contact the IT team calls. -->
<script lang="ts">
	import { MapPin, Pencil, Phone, User } from '@lucide/svelte';
	import { dateTime } from '$lib/format';
	import { m } from '$lib/paraglide/messages';
	import type { SchoolFields } from './model';

	let {
		school,
		createdAt,
		canEdit,
		onedit
	}: { school: SchoolFields; createdAt: Date | string; canEdit: boolean; onedit: () => void } =
		$props();

	const place = $derived([school.district, school.city].filter(Boolean).join(' / '));
</script>

<section class="rounded-box border border-base-300" aria-labelledby="details-title">
	<header class="flex items-center gap-2 border-b border-base-300 px-3 py-2">
		<h2 id="details-title" class="text-sm font-semibold">{m.schools_details_title()}</h2>
		{#if canEdit}
			<button class="btn ms-auto btn-xs" onclick={onedit}>
				<Pencil class="size-3.5" aria-hidden="true" />{m.common_edit()}
			</button>
		{/if}
	</header>
	<dl class="grid grid-cols-[6.5rem_1fr] gap-x-2 gap-y-1.5 px-3 py-2 text-sm">
		<dt class="text-base-content/60">{m.schools_field_code()}</dt>
		<dd class="font-mono tabular-nums">{school.code ?? '—'}</dd>

		<dt class="text-base-content/60">{m.schools_col_place()}</dt>
		<dd>{place || '—'}</dd>

		<dt class="flex items-center gap-1 text-base-content/60">
			<MapPin class="size-3.5" aria-hidden="true" />{m.schools_field_address()}
		</dt>
		<dd class="whitespace-pre-line">{school.address ?? '—'}</dd>

		<dt class="flex items-center gap-1 text-base-content/60">
			<User class="size-3.5" aria-hidden="true" />{m.schools_field_contact_name()}
		</dt>
		<dd>{school.contactName ?? '—'}</dd>

		<dt class="flex items-center gap-1 text-base-content/60">
			<Phone class="size-3.5" aria-hidden="true" />{m.schools_field_contact_phone()}
		</dt>
		<dd>
			{#if school.contactPhone}
				<a
					class="link font-mono tabular-nums link-hover"
					href="tel:{school.contactPhone.replace(/[^+0-9]/g, '')}">{school.contactPhone}</a
				>
			{:else}—{/if}
		</dd>

		<dt class="text-base-content/60">{m.schools_details_since()}</dt>
		<dd class="font-mono text-xs tabular-nums">{dateTime(createdAt)}</dd>
	</dl>
	{#if !school.contactName && !school.contactPhone && canEdit}
		<p class="border-t border-base-300 px-3 py-2 text-xs text-base-content/70">
			{m.schools_details_contact_missing()}
		</p>
	{/if}
</section>
