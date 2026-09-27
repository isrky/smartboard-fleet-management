<!--
  Create/edit an alert rule. The threshold/duration fields adapt to the rule kind and a
  plain-language sentence previews what the rule will do.
-->
<script lang="ts">
	import { Info, Mail, MessageCircle, Save, Webhook } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { severityLabel } from '$lib/labels';
	import { m } from '$lib/paraglide/messages';
	import { toasts } from '$lib/toast.svelte';
	import { channelKindLabel, kindLabel, unitLabel } from './labels';
	import { alertKindList, kindMeta, type AlertKind } from './rule-kinds';
	import { ruleSentence } from './rule-sentence';
	import type { ChannelView, RuleView, SchoolOption } from './types';

	let {
		schools,
		channels,
		canManageGlobal
	}: {
		/** Schools the user may create rules for. */
		schools: SchoolOption[];
		channels: ChannelView[];
		canManageGlobal: boolean;
	} = $props();

	const uid = $props.id();
	const severityList = ['info', 'warning', 'critical'] as const;

	let dialog = $state<HTMLDialogElement>();
	let id = $state<string | null>(null);
	let name = $state('');
	let kind = $state<AlertKind>('offline');
	let threshold = $state(30);
	let durationMin = $state(5);
	let severity = $state<string>('warning');
	let schoolId = $state('');
	let channelIds = $state<string[]>([]);
	let enabled = $state(true);
	let errors = $state<Record<string, string>>({});
	let busy = $state(false);

	const meta = $derived(kindMeta[kind]);
	const schoolName = $derived(schools.find((s) => s.id === schoolId)?.name ?? null);
	const sentence = $derived(
		ruleSentence({
			kind,
			threshold: Number(threshold) || 0,
			durationMin: Number(durationMin) || 0,
			severity,
			schoolName,
			channelNames: channels.filter((c) => channelIds.includes(c.id)).map((c) => c.name)
		})
	);

	export function open(rule?: RuleView) {
		errors = {};
		id = rule?.id ?? null;
		name = rule?.name ?? '';
		kind = rule?.kind ?? 'offline';
		threshold = rule?.threshold ?? kindMeta[kind].defaultThreshold;
		durationMin = rule?.durationMin ?? kindMeta[kind].defaultDuration;
		severity = rule?.severity ?? 'warning';
		schoolId = rule ? (rule.schoolId ?? '') : canManageGlobal ? '' : (schools[0]?.id ?? '');
		channelIds = rule ? [...rule.channelIds] : [];
		enabled = rule?.enabled ?? true;
		dialog?.showModal();
	}

	function onKindChange() {
		threshold = kindMeta[kind].defaultThreshold;
		durationMin = kindMeta[kind].defaultDuration;
	}

	function thresholdLabel(k: AlertKind) {
		switch (kindMeta[k].unit) {
			case 'minutes':
				return m.alerts_rule_threshold_minutes();
			case 'percent':
				return m.alerts_rule_threshold_percent();
			case 'celsius':
				return m.alerts_rule_threshold_celsius();
			default:
				return m.alerts_rule_threshold_count();
		}
	}

	function thresholdHint(k: AlertKind) {
		switch (k) {
			case 'offline':
				return m.alerts_rule_hint_offline();
			case 'updates_pending':
				return m.alerts_rule_hint_updates();
			case 'disk_high':
				return m.alerts_rule_hint_disk();
			default:
				return m.alerts_rule_hint_average();
		}
	}
</script>

<dialog bind:this={dialog} class="modal modal-bottom sm:modal-middle" aria-labelledby="{uid}-title">
	<div class="modal-box max-w-2xl">
		<h3 id="{uid}-title" class="text-base font-semibold">
			{id ? m.alerts_rule_edit_title() : m.alerts_rule_new_title()}
		</h3>

		<form
			method="POST"
			action="?/saveRule"
			class="mt-3 grid gap-x-4 sm:grid-cols-2"
			use:enhance={() => {
				busy = true;
				return async ({ result, update }) => {
					busy = false;
					if (result.type === 'success') {
						toasts.push('success', id ? m.alerts_rule_saved() : m.alerts_rule_created());
						dialog?.close();
						await update();
					} else if (result.type === 'failure') {
						const e = result.data?.errors;
						errors = e && typeof e === 'object' ? (e as Record<string, string>) : {};
						toasts.push('error', m.alerts_form_invalid());
					} else if (result.type === 'error') {
						toasts.push('error', m.alerts_error_generic());
					} else await update();
				};
			}}
		>
			{#if id}<input type="hidden" name="id" value={id} />{/if}

			<fieldset class="fieldset sm:col-span-2">
				<label class="label" for="{uid}-name">{m.alerts_rule_name()}</label>
				<input
					id="{uid}-name"
					name="name"
					class={['input w-full input-sm', errors.name && 'input-error']}
					required
					maxlength="120"
					placeholder={m.alerts_rule_name_placeholder()}
					bind:value={name}
				/>
			</fieldset>

			<fieldset class="fieldset">
				<label class="label" for="{uid}-kind">{m.alerts_rule_kind()}</label>
				<select
					id="{uid}-kind"
					name="kind"
					class="select w-full select-sm"
					bind:value={kind}
					onchange={onKindChange}
				>
					{#each alertKindList as k (k)}
						<option value={k}>{kindLabel[k]()}</option>
					{/each}
				</select>
			</fieldset>

			<fieldset class="fieldset">
				<label class="label" for="{uid}-school">{m.alerts_rule_scope()}</label>
				<select
					id="{uid}-school"
					name="schoolId"
					class={['select w-full select-sm', errors.schoolId && 'select-error']}
					bind:value={schoolId}
				>
					{#if canManageGlobal}<option value="">{m.alerts_rule_scope_all()}</option>{/if}
					{#each schools as s (s.id)}
						<option value={s.id}>{s.name}</option>
					{/each}
				</select>
				{#if !canManageGlobal}<p class="label text-wrap">
						{m.alerts_rule_scope_school_only()}
					</p>{/if}
			</fieldset>

			{#if meta.unit}
				<fieldset class="fieldset">
					<label class="label" for="{uid}-threshold">{thresholdLabel(kind)}</label>
					<label class={['input w-full input-sm', errors.threshold && 'input-error']}>
						<input
							id="{uid}-threshold"
							name="threshold"
							type="number"
							class="font-mono tabular-nums"
							required
							min={meta.min}
							max={meta.max}
							step={meta.unit === 'celsius' || meta.unit === 'percent' ? '0.5' : '1'}
							bind:value={threshold}
						/>
						<span class="text-xs text-base-content/70">{unitLabel[meta.unit]()}</span>
					</label>
					<p class={['label text-wrap', errors.threshold && 'text-error']}>
						{errors.threshold
							? m.alerts_rule_range({ min: meta.min, max: meta.max })
							: thresholdHint(kind)}
					</p>
				</fieldset>
			{:else}
				<div role="note" class="mt-2 alert alert-soft text-sm alert-info sm:col-span-2">
					<Info class="size-4" aria-hidden="true" />
					<span>
						{m.alerts_rule_forbidden_note()}
						<a href={resolve('/software')} class="link">{m.alerts_rule_forbidden_link()}</a>
					</span>
				</div>
			{/if}

			{#if meta.usesDuration}
				<fieldset class="fieldset">
					<label class="label" for="{uid}-duration">{m.alerts_rule_duration()}</label>
					<label class={['input w-full input-sm', errors.durationMin && 'input-error']}>
						<input
							id="{uid}-duration"
							name="durationMin"
							type="number"
							class="font-mono tabular-nums"
							required
							min="1"
							max="1440"
							bind:value={durationMin}
						/>
						<span class="text-xs text-base-content/70">{m.alerts_unit_minutes()}</span>
					</label>
					<p class="label text-wrap">{m.alerts_rule_duration_hint()}</p>
				</fieldset>
			{/if}

			<fieldset class="fieldset sm:col-span-2">
				<legend class="fieldset-legend">{m.alerts_rule_severity()}</legend>
				<div class="join">
					{#each severityList as s (s)}
						<input
							class="btn join-item btn-sm"
							type="radio"
							name="severity"
							value={s}
							aria-label={severityLabel[s]()}
							bind:group={severity}
						/>
					{/each}
				</div>
			</fieldset>

			<fieldset class="fieldset sm:col-span-2">
				<legend class="fieldset-legend">{m.alerts_rule_channels()}</legend>
				{#if channels.length === 0}
					<p class="text-sm text-base-content/70">
						{m.alerts_rule_no_channels()}
						<a href={resolve('/alerts?tab=channels')} class="link"
							>{m.alerts_rule_no_channels_link()}</a
						>
					</p>
				{:else}
					<div class="grid gap-1 sm:grid-cols-2">
						{#each channels as c (c.id)}
							<label class="label cursor-pointer text-base-content">
								<input
									type="checkbox"
									class="checkbox checkbox-sm"
									name="channelIds"
									value={c.id}
									bind:group={channelIds}
								/>
								{#if c.kind === 'email'}
									<Mail class="size-3.5" aria-hidden="true" />
								{:else if c.kind === 'telegram'}
									<MessageCircle class="size-3.5" aria-hidden="true" />
								{:else}
									<Webhook class="size-3.5" aria-hidden="true" />
								{/if}
								<span class="truncate">{c.name}</span>
								<span class="text-xs text-base-content/60">{channelKindLabel[c.kind]()}</span>
								{#if !c.enabled}<span class="badge badge-ghost badge-xs">{m.alerts_disabled()}</span
									>{/if}
							</label>
						{/each}
					</div>
				{/if}
				{#if errors.channelIds}<p class="label text-error">{m.alerts_form_invalid()}</p>{/if}
			</fieldset>

			<fieldset class="fieldset sm:col-span-2">
				<label class="label cursor-pointer text-base-content">
					<input type="checkbox" class="toggle toggle-sm" name="enabled" bind:checked={enabled} />
					{m.alerts_rule_enabled()}
				</label>
			</fieldset>

			<section
				class="mt-3 border-l-2 border-base-content/40 bg-base-200 px-3 py-2 sm:col-span-2"
				aria-live="polite"
			>
				<h4 class="text-xs font-medium text-base-content/70">{m.alerts_rule_preview()}</h4>
				<p class="text-sm">{sentence}</p>
				{#if !enabled}<p class="text-xs text-base-content/70">
						{m.alerts_rule_preview_disabled()}
					</p>{/if}
			</section>

			<div class="modal-action sm:col-span-2">
				<button type="button" class="btn btn-sm" onclick={() => dialog?.close()}
					>{m.common_cancel()}</button
				>
				<button class="btn btn-primary btn-sm" disabled={busy}>
					{#if busy}<span class="loading loading-xs loading-spinner"></span>{:else}<Save
							class="size-4"
							aria-hidden="true"
						/>{/if}
					{m.common_save()}
				</button>
			</div>
		</form>
	</div>
	<form method="dialog" class="modal-backdrop"><button>{m.common_close()}</button></form>
</dialog>
