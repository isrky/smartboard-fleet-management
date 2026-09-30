<script lang="ts">
	import {
		CircleCheck,
		DoorOpen,
		Landmark,
		NotebookPen,
		ShieldOff,
		Tags,
		TriangleAlert
	} from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '@sveltejs/kit';
	import { dateTime, relativeTime } from '$lib/format';
	import { m } from '$lib/paraglide/messages';
	import { toasts } from '$lib/toast.svelte';
	import { placeLabel } from './nav';

	let {
		device,
		rooms,
		groupOptions,
		memberOf,
		eta
	}: {
		device: { name: string; roomId: string | null; notes: string | null; revokedAt: Date | null };
		rooms: { id: string; name: string; block: string | null; floor: number | null }[];
		groupOptions: { id: string; name: string; schoolId: string | null }[];
		memberOf: string[];
		eta: {
			registered: boolean;
			schoolCode: string;
			schoolName: string;
			cityName: string;
			townName: string;
			unitName: string;
			mac: string;
			checkedAt: number;
			schoolMatches: boolean;
			inRoom: boolean;
			applicable: boolean;
		} | null;
	} = $props();

	const uid = $props.id();
	let confirmText = $state('');
	let revokeDialog = $state<HTMLDialogElement>();
	let busy = $state<string | null>(null);

	const failureText: Record<string, () => string> = {
		invalid_room: m.devices_admin_err_room,
		invalid_group: m.devices_admin_err_group,
		too_long: m.devices_admin_err_notes,
		confirm_mismatch: m.devices_admin_err_confirm,
		already_revoked: m.devices_admin_err_revoked,
		eta_unavailable: m.devices_admin_err_eta
	};

	function submit(name: string, ok: () => string): SubmitFunction {
		return () => {
			busy = name;
			return async ({ result, update }) => {
				busy = null;
				if (result.type === 'success') {
					toasts.push('success', ok());
					revokeDialog?.close();
				} else if (result.type === 'failure') {
					const code = String(result.data?.message ?? '');
					toasts.push('error', failureText[code]?.() ?? m.devices_admin_err_generic());
				} else if (result.type === 'error') {
					toasts.push('error', m.devices_admin_err_generic());
				}
				await update({ reset: false });
			};
		};
	}
</script>

<div class="grid gap-4 lg:grid-cols-2">
	<section class="rounded-box border border-base-300 lg:col-span-2" aria-labelledby="{uid}-eta">
		<div class="flex flex-col gap-2 px-3 py-3">
			<h2 id="{uid}-eta" class="inline-flex items-center gap-1.5 text-sm font-semibold">
				<Landmark class="size-4" aria-hidden="true" />{m.devices_eta_title()}
			</h2>
			{#if !eta}
				<p class="text-sm text-base-content/70">{m.devices_eta_none()}</p>
			{:else if !eta.registered}
				<p class="text-sm text-base-content/70">
					{m.devices_eta_unregistered({ mac: eta.mac })}
					<span class="text-base-content/50"
						>· {m.devices_eta_checked()} {relativeTime(new Date(eta.checkedAt))}</span
					>
				</p>
			{:else}
				<dl class="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
					<dt class="text-base-content/70">{m.devices_eta_school()}</dt>
					<dd>
						{eta.schoolName}
						<span class="font-mono text-base-content/60">({eta.schoolCode})</span>
						{#if eta.townName || eta.cityName}
							<span class="text-base-content/60"
								>· {[eta.townName, eta.cityName].filter(Boolean).join(' / ')}</span
							>
						{/if}
					</dd>
					<dt class="text-base-content/70">{m.devices_eta_classroom()}</dt>
					<dd class="font-medium">{eta.unitName || '—'}</dd>
					<dt class="text-base-content/70">{m.devices_eta_checked()}</dt>
					<dd>{relativeTime(new Date(eta.checkedAt))}</dd>
				</dl>
				{#if !eta.schoolMatches}
					<div role="alert" class="alert alert-soft text-sm alert-warning">
						<TriangleAlert class="size-4" aria-hidden="true" />
						{m.devices_eta_school_mismatch({ code: eta.schoolCode })}
					</div>
				{:else if eta.inRoom}
					<p class="inline-flex items-center gap-1.5 text-sm text-success">
						<CircleCheck class="size-4" aria-hidden="true" />{m.devices_eta_matches()}
					</p>
				{:else if eta.applicable}
					<form
						method="POST"
						action="?/applyEta"
						class="flex flex-wrap items-center gap-3"
						use:enhance={submit('applyEta', m.devices_eta_applied)}
					>
						<button class="btn btn-sm" disabled={busy === 'applyEta'}>
							<DoorOpen class="size-4" aria-hidden="true" />{m.devices_eta_apply({
								room: eta.unitName
							})}
						</button>
						<p class="text-xs text-base-content/60">{m.devices_eta_apply_hint()}</p>
					</form>
				{/if}
			{/if}
		</div>
	</section>

	<form
		method="POST"
		action="?/move"
		class="rounded-box border border-base-300"
		use:enhance={submit('move', m.devices_admin_moved)}
	>
		<fieldset class="fieldset px-3 pb-3">
			<legend class="fieldset-legend inline-flex items-center gap-1.5 text-sm"
				><DoorOpen class="size-4" aria-hidden="true" />{m.devices_admin_move()}</legend
			>
			<label class="label" for="{uid}-room">{m.devices_admin_room()}</label>
			<select
				id="{uid}-room"
				name="roomId"
				class="select w-full select-sm"
				value={device.roomId ?? ''}
			>
				<option value="">{m.devices_no_room()}</option>
				{#each rooms as r (r.id)}
					<option value={r.id}>{placeLabel(r.block, r.floor, r.name)}</option>
				{/each}
			</select>
			<p class="label">{m.devices_admin_move_hint()}</p>
			<div><button class="btn btn-sm" disabled={busy === 'move'}>{m.common_save()}</button></div>
		</fieldset>
	</form>

	<form
		method="POST"
		action="?/groups"
		class="rounded-box border border-base-300"
		use:enhance={submit('groups', m.devices_admin_groups_saved)}
	>
		<fieldset class="fieldset px-3 pb-3">
			<legend class="fieldset-legend inline-flex items-center gap-1.5 text-sm"
				><Tags class="size-4" aria-hidden="true" />{m.devices_admin_groups()}</legend
			>
			{#if groupOptions.length === 0}
				<p class="text-sm text-base-content/70">{m.devices_admin_no_groups()}</p>
			{:else}
				<div class="grid gap-1 sm:grid-cols-2">
					{#each groupOptions as g (g.id)}
						<label class="label text-sm text-base-content">
							<input
								type="checkbox"
								class="checkbox checkbox-sm"
								name="groupId"
								value={g.id}
								checked={memberOf.includes(g.id)}
							/>
							{g.name}
							{#if !g.schoolId}<span class="badge badge-ghost badge-xs"
									>{m.devices_admin_group_global()}</span
								>{/if}
						</label>
					{/each}
				</div>
				<p class="label">{m.devices_admin_groups_hint()}</p>
				<div>
					<button class="btn btn-sm" disabled={busy === 'groups'}>{m.common_save()}</button>
				</div>
			{/if}
		</fieldset>
	</form>

	<form
		method="POST"
		action="?/notes"
		class="rounded-box border border-base-300 lg:col-span-2"
		use:enhance={submit('notes', m.devices_admin_notes_saved)}
	>
		<fieldset class="fieldset px-3 pb-3">
			<legend class="fieldset-legend inline-flex items-center gap-1.5 text-sm"
				><NotebookPen class="size-4" aria-hidden="true" />{m.devices_notes()}</legend
			>
			<label class="label" for="{uid}-notes">{m.devices_admin_notes_label()}</label>
			<textarea
				id="{uid}-notes"
				name="notes"
				class="textarea w-full textarea-sm"
				rows="4"
				maxlength="4000"
				placeholder={m.devices_admin_notes_placeholder()}>{device.notes ?? ''}</textarea
			>
			<div><button class="btn btn-sm" disabled={busy === 'notes'}>{m.common_save()}</button></div>
		</fieldset>
	</form>

	<section class="rounded-box border border-error/40 lg:col-span-2" aria-labelledby="{uid}-revoke">
		<div class="flex flex-wrap items-center gap-3 px-3 py-3">
			<ShieldOff class="size-5 text-error" aria-hidden="true" />
			<div class="min-w-0 flex-1">
				<h2 id="{uid}-revoke" class="text-sm font-semibold">{m.devices_admin_revoke()}</h2>
				{#if device.revokedAt}
					<p class="text-sm text-base-content/70">
						{m.devices_admin_revoked_at({ when: dateTime(device.revokedAt) })}
					</p>
				{:else}
					<p class="text-sm text-base-content/70">{m.devices_admin_revoke_body()}</p>
				{/if}
			</div>
			{#if !device.revokedAt}
				<button
					type="button"
					class="btn btn-outline btn-error btn-sm"
					onclick={() => {
						confirmText = '';
						revokeDialog?.showModal();
					}}
				>
					{m.devices_admin_revoke_open()}
				</button>
			{/if}
		</div>
	</section>
</div>

<dialog
	bind:this={revokeDialog}
	class="modal modal-bottom sm:modal-middle"
	aria-labelledby="{uid}-rv-title"
>
	<form
		method="POST"
		action="?/revoke"
		class="modal-box flex flex-col gap-3"
		use:enhance={submit('revoke', m.devices_admin_revoked)}
	>
		<h3 id="{uid}-rv-title" class="text-lg font-semibold">
			{m.devices_admin_revoke_title({ name: device.name })}
		</h3>
		<ul class="flex flex-col gap-1 border-l-2 border-error/40 ps-3 text-sm">
			<li>{m.devices_admin_revoke_effect_1()}</li>
			<li>{m.devices_admin_revoke_effect_2()}</li>
			<li>{m.devices_admin_revoke_effect_3()}</li>
		</ul>
		<fieldset class="fieldset">
			<label class="label" for="{uid}-confirm"
				>{m.devices_admin_revoke_type({ name: device.name })}</label
			>
			<input
				id="{uid}-confirm"
				name="confirm"
				class="input w-full font-mono input-sm"
				autocomplete="off"
				bind:value={confirmText}
			/>
		</fieldset>
		<div class="modal-action mt-0">
			<button type="button" class="btn btn-sm" onclick={() => revokeDialog?.close()}
				>{m.common_cancel()}</button
			>
			<button
				class="btn btn-error btn-sm"
				disabled={confirmText.trim() !== device.name || busy === 'revoke'}
			>
				<ShieldOff class="size-4" aria-hidden="true" />{m.devices_admin_revoke_confirm()}
			</button>
		</div>
	</form>
	<form method="dialog" class="modal-backdrop"><button>{m.common_close()}</button></form>
</dialog>
