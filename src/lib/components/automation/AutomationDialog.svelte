<!-- Create/edit a recurring automation. Command fields mirror CommandDialog; target and
     recurrence are automation-specific. -->
<script lang="ts">
	import { CalendarClock, Save } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { weekdayLong } from '$lib/components/alerts/labels';
	import { commandKindLabel } from '$lib/labels';
	import { m } from '$lib/paraglide/messages';
	import type { CommandKind } from '$lib/protocol';
	import { toasts } from '$lib/toast.svelte';

	export type AutomationRow = {
		id: string;
		name: string;
		kind: string;
		args: Record<string, unknown>;
		target: { schoolIds?: string[]; groupIds?: string[] };
		targetKind: 'all' | 'school' | 'group';
		targetName: string | null;
		frequency: 'daily' | 'weekly' | 'monthly';
		time: string;
		weekday: number | null;
		dayOfMonth: number | null;
		enabled: boolean;
	};

	let {
		schools,
		groups,
		canManageGlobal,
		kinds,
		scripts,
		releases
	}: {
		schools: { id: string; name: string }[];
		groups: { id: string; name: string; schoolId: string | null; schoolName: string | null }[];
		canManageGlobal: boolean;
		kinds: CommandKind[];
		scripts: { id: string; name: string; version: number }[];
		releases: { version: string; channel: 'stable' | 'ci' }[];
	} = $props();

	const uid = $props.id();
	let dialog = $state<HTMLDialogElement>();
	let saving = $state(false);
	let error = $state('');

	let id = $state<string | null>(null);
	let name = $state('');
	let kind = $state<CommandKind>('message');
	let targetKind = $state<'all' | 'school' | 'group'>('school');
	let schoolId = $state('');
	let groupId = $state('');
	let frequency = $state<'daily' | 'weekly' | 'monthly'>('weekly');
	let time = $state('03:00');
	let weekday = $state(1);
	let dayOfMonth = $state(1);
	let enabled = $state(true);

	// Command-specific state
	let delaySec = $state(0);
	let title = $state('');
	let body = $state('');
	let style = $state<'toast' | 'fullscreen'>('toast');
	let durationSec = $state(15);
	let pct = $state(50);
	let packages = $state('');
	let scriptId = $state('');
	let sinceHours = $state(24);
	let macs = $state('');
	let version = $state('');

	const defaultTarget = $derived<'all' | 'school' | 'group'>(canManageGlobal ? 'all' : 'school');

	function loadArgs(args: Record<string, unknown>) {
		delaySec = Number(args.delaySec ?? 0);
		title = String(args.title ?? '');
		body = String(args.body ?? '');
		style = args.style === 'fullscreen' ? 'fullscreen' : 'toast';
		durationSec = Number(args.durationSec ?? 15);
		pct = Number(args.pct ?? 50);
		packages = Array.isArray(args.packages) ? args.packages.join(' ') : '';
		scriptId = String(args.scriptId ?? scripts[0]?.id ?? '');
		sinceHours = Number(args.sinceHours ?? 24);
		macs = Array.isArray(args.macs) ? args.macs.join(' ') : '';
		version = String(args.version ?? releases[0]?.version ?? '');
	}

	export function open(row?: AutomationRow) {
		error = '';
		id = row?.id ?? null;
		name = row?.name ?? '';
		kind = (row?.kind as CommandKind) ?? 'message';
		targetKind = row?.targetKind ?? defaultTarget;
		schoolId = row?.target.schoolIds?.[0] ?? schools[0]?.id ?? '';
		groupId = row?.target.groupIds?.[0] ?? groups[0]?.id ?? '';
		frequency = row?.frequency ?? 'weekly';
		time = row?.time ?? '03:00';
		weekday = row?.weekday ?? 1;
		dayOfMonth = row?.dayOfMonth ?? 1;
		enabled = row?.enabled ?? true;
		scriptId = scripts[0]?.id ?? '';
		version = releases[0]?.version ?? '';
		loadArgs(row?.args ?? {});
		dialog?.showModal();
	}
</script>

<dialog bind:this={dialog} class="modal modal-bottom sm:modal-middle" aria-labelledby="{uid}-title">
	<form
		method="POST"
		action="?/save"
		class="modal-box flex max-h-[90vh] max-w-3xl flex-col gap-3 overflow-y-auto"
		use:enhance={() => {
			saving = true;
			error = '';
			return async ({ result, update }) => {
				saving = false;
				if (result.type === 'success') {
					const created = Boolean((result.data as { created?: boolean } | null)?.created);
					toasts.push('success', created ? m.automation_created() : m.automation_saved());
					dialog?.close();
					await update();
					await invalidateAll();
				} else if (result.type === 'failure') {
					const errors = (result.data as { errors?: Record<string, string> } | null)?.errors;
					error = errors ? Object.values(errors)[0] : '';
					toasts.push('error', m.automation_error_invalid());
				} else {
					toasts.push('error', m.automation_error_generic());
				}
			};
		}}
	>
		<div>
			<h2 id="{uid}-title" class="text-lg font-semibold">
				{id ? m.automation_dialog_edit() : m.automation_dialog_new()}
			</h2>
			<p class="text-sm text-base-content/70">{m.automation_dialog_hint()}</p>
		</div>

		{#if error}
			<div role="alert" class="alert alert-soft text-sm alert-error">
				{m.automation_error_invalid()}
			</div>
		{/if}

		{#if id}<input type="hidden" name="id" value={id} />{/if}

		<div class="grid gap-3 sm:grid-cols-2">
			<fieldset class="fieldset sm:col-span-2">
				<label class="label" for="{uid}-name">{m.automation_name()}</label>
				<input
					id="{uid}-name"
					name="name"
					class="input w-full input-sm"
					maxlength="120"
					required
					bind:value={name}
				/>
			</fieldset>

			<fieldset class="fieldset">
				<label class="label" for="{uid}-kind">{m.automation_command()}</label>
				<select id="{uid}-kind" name="kind" class="select w-full select-sm" bind:value={kind}>
					{#each kinds as k (k)}
						<option value={k}>{commandKindLabel[k]()}</option>
					{/each}
				</select>
			</fieldset>

			<fieldset class="fieldset">
				<label class="label" for="{uid}-target">{m.automation_target()}</label>
				<select
					id="{uid}-target"
					name="targetKind"
					class="select w-full select-sm"
					bind:value={targetKind}
				>
					{#if canManageGlobal}<option value="all">{m.automation_target_all()}</option>{/if}
					<option value="school">{m.automation_target_school()}</option>
					<option value="group">{m.automation_target_group()}</option>
				</select>
			</fieldset>

			{#if targetKind === 'school'}
				<fieldset class="fieldset">
					<label class="label" for="{uid}-school">{m.automation_school()}</label>
					<select
						id="{uid}-school"
						name="schoolId"
						class="select w-full select-sm"
						bind:value={schoolId}
					>
						{#each schools as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
					</select>
				</fieldset>
			{:else if targetKind === 'group'}
				<fieldset class="fieldset">
					<label class="label" for="{uid}-group">{m.automation_group()}</label>
					<select
						id="{uid}-group"
						name="groupId"
						class="select w-full select-sm"
						bind:value={groupId}
					>
						{#each groups as g (g.id)}
							<option value={g.id}>{g.schoolName ? `${g.schoolName} · ` : ''}{g.name}</option>
						{/each}
					</select>
				</fieldset>
			{/if}
		</div>

		<fieldset class="fieldset">
			<legend class="fieldset-legend">{m.automation_command_args()}</legend>

			{#if kind === 'reboot' || kind === 'shutdown'}
				<label class="label" for="{uid}-delay">{m.cmd_field_delay()}</label>
				<input
					id="{uid}-delay"
					name="delaySec"
					type="number"
					min="0"
					max="3600"
					class="input w-full input-sm"
					bind:value={delaySec}
				/>
			{:else if kind === 'message'}
				<label class="label" for="{uid}-title-in">{m.cmd_field_title()}</label>
				<input
					id="{uid}-title-in"
					name="title"
					class="input w-full input-sm"
					maxlength="120"
					required
					bind:value={title}
				/>
				<label class="label" for="{uid}-body">{m.cmd_field_body()}</label>
				<textarea
					id="{uid}-body"
					name="body"
					class="textarea w-full textarea-sm"
					maxlength="2000"
					rows="3"
					required
					bind:value={body}></textarea>
				<div class="grid grid-cols-2 gap-2">
					<div>
						<label class="label" for="{uid}-style">{m.cmd_field_style()}</label>
						<select
							id="{uid}-style"
							name="style"
							class="select w-full select-sm"
							bind:value={style}
						>
							<option value="toast">{m.cmd_field_style_toast()}</option>
							<option value="fullscreen">{m.cmd_field_style_fullscreen()}</option>
						</select>
					</div>
					<div>
						<label class="label" for="{uid}-dur">{m.cmd_field_duration()}</label>
						<input
							id="{uid}-dur"
							name="durationSec"
							type="number"
							min="1"
							max="3600"
							class="input w-full input-sm"
							bind:value={durationSec}
						/>
					</div>
				</div>
			{:else if kind === 'set_volume' || kind === 'set_brightness'}
				<label class="label" for="{uid}-pct"
					>{m.cmd_field_percent()}: <span class="font-mono tabular-nums">{pct}%</span></label
				>
				<input
					id="{uid}-pct"
					name="pct"
					type="range"
					min="0"
					max="100"
					step="5"
					class="range w-full range-sm"
					bind:value={pct}
				/>
			{:else if kind === 'apt_install' || kind === 'apt_remove' || kind === 'apt_upgrade'}
				<label class="label" for="{uid}-pkgs">{m.cmd_field_packages()}</label>
				<input
					id="{uid}-pkgs"
					name="packages"
					class="input w-full font-mono input-sm"
					placeholder="firefox-esr libreoffice-calc"
					required={kind !== 'apt_upgrade'}
					bind:value={packages}
				/>
				{#if kind === 'apt_upgrade'}<p class="label">{m.cmd_field_packages_upgrade_hint()}</p>{/if}
			{:else if kind === 'run_script'}
				<label class="label" for="{uid}-script">{m.cmd_field_script()}</label>
				<select
					id="{uid}-script"
					name="scriptId"
					class="select w-full select-sm"
					required
					bind:value={scriptId}
				>
					{#each scripts as s (s.id)}
						<option value={s.id}>{s.name} (v{s.version})</option>
					{/each}
				</select>
			{:else if kind === 'collect_logs'}
				<label class="label" for="{uid}-since">{m.cmd_field_since_hours()}</label>
				<input
					id="{uid}-since"
					name="sinceHours"
					type="number"
					min="1"
					max="168"
					class="input w-full input-sm"
					bind:value={sinceHours}
				/>
			{:else if kind === 'wake_neighbor'}
				<label class="label" for="{uid}-macs">{m.cmd_field_macs()}</label>
				<input
					id="{uid}-macs"
					name="macs"
					class="input w-full font-mono input-sm"
					placeholder="00:1a:2b:3c:4d:5e"
					required
					bind:value={macs}
				/>
			{:else if kind === 'agent_update'}
				<label class="label" for="{uid}-ver">{m.cmd_field_version()}</label>
				<select
					id="{uid}-ver"
					name="version"
					class="select w-full select-sm"
					required
					bind:value={version}
				>
					{#each releases as r (r.version)}
						<option value={r.version}
							>{r.version}{r.channel === 'ci' ? ` (${m.cmd_release_ci()})` : ''}</option
						>
					{/each}
				</select>
			{/if}
		</fieldset>

		<fieldset class="fieldset">
			<legend class="fieldset-legend inline-flex items-center gap-1.5">
				<CalendarClock class="size-4" aria-hidden="true" />
				{m.automation_schedule()}
			</legend>
			<div class="grid gap-2 sm:grid-cols-3">
				<label class="flex flex-col gap-1 text-xs text-base-content/70">
					{m.automation_frequency()}
					<select name="frequency" class="select w-full select-sm" bind:value={frequency}>
						<option value="daily">{m.automation_daily()}</option>
						<option value="weekly">{m.automation_weekly()}</option>
						<option value="monthly">{m.automation_monthly()}</option>
					</select>
				</label>
				<label class="flex flex-col gap-1 text-xs text-base-content/70">
					{m.automation_time()}
					<input name="time" type="time" class="input w-full input-sm" bind:value={time} />
				</label>
				{#if frequency === 'weekly'}
					<label class="flex flex-col gap-1 text-xs text-base-content/70">
						{m.automation_weekday()}
						<select name="weekday" class="select w-full select-sm" bind:value={weekday}>
							{#each [1, 2, 3, 4, 5, 6, 0] as d (d)}
								<option value={d}>{weekdayLong[d]()}</option>
							{/each}
						</select>
					</label>
				{:else if frequency === 'monthly'}
					<label class="flex flex-col gap-1 text-xs text-base-content/70">
						{m.automation_day_of_month()}
						<input
							name="dayOfMonth"
							type="number"
							min="1"
							max="28"
							class="input w-full input-sm"
							bind:value={dayOfMonth}
						/>
					</label>
				{/if}
			</div>
			<p class="text-xs text-base-content/60">{m.automation_timezone_note()}</p>
		</fieldset>

		<label class="label cursor-pointer justify-start gap-2">
			<input type="checkbox" name="enabled" class="toggle toggle-sm" bind:checked={enabled} />
			{m.automation_enabled()}
		</label>

		<p class="text-xs text-base-content/70">{m.cmd_dialog_offline_note()}</p>

		<div class="modal-action mt-0">
			<button type="button" class="btn btn-sm" onclick={() => dialog?.close()}
				>{m.common_cancel()}</button
			>
			<button type="submit" class="btn btn-primary btn-sm" disabled={saving}>
				{#if saving}
					<span class="loading loading-xs loading-spinner"></span>
				{:else}
					<Save class="size-4" aria-hidden="true" />
				{/if}
				{m.automation_save()}
			</button>
		</div>
	</form>
	<form method="dialog" class="modal-backdrop"><button>{m.common_close()}</button></form>
</dialog>
