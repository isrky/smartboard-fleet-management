<!--
  Send a catalog command to one board or a whole target selection (school/room/group/devices).
  Usage:
    <CommandDialog bind:this={dialog} target={{ deviceIds: selected }} count={selected.length} />
    dialog.open('reboot')
    dialog.open('run_script', { scriptId })       // optional presets
    dialog.open('agent_update', { version: '0.2.0' })
    dialog.open('apt_install', { packages: ['vlc'] })
-->
<script module lang="ts">
	export type Presets = { scriptId?: string; version?: string; packages?: string[] };
</script>

<script lang="ts">
	import { Send, TriangleAlert } from '@lucide/svelte';
	import type { JobTarget } from '$lib/server/db/schema/fleet';
	import type { CommandKind } from '$lib/protocol';
	import { commandKindLabel } from '$lib/labels';
	import { m } from '$lib/paraglide/messages';
	import { toasts } from '$lib/toast.svelte';

	let {
		target,
		count,
		onsent
	}: {
		target: JobTarget;
		count: number;
		onsent?: (result: { jobId: string | null; commandIds: string[]; count: number }) => void;
	} = $props();

	type Options = {
		kinds: CommandKind[];
		scripts: { id: string; name: string; version: number }[];
		releases: { version: string; channel: 'stable' | 'ci' }[];
	};

	const uid = $props.id();
	let dialog = $state<HTMLDialogElement>();
	let options = $state<Options | null>(null);
	let kind = $state<CommandKind>('message');
	let sending = $state(false);
	let confirmed = $state(false);

	// Per-kind form state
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

	const destructive: CommandKind[] = [
		'reboot',
		'shutdown',
		'lock_screen',
		'apt_remove',
		'agent_update'
	];
	const needsConfirm = $derived(destructive.includes(kind) && count > 1);

	export async function open(initial?: CommandKind, presets: Presets = {}) {
		if (initial) kind = initial;
		if (presets.scriptId) scriptId = presets.scriptId;
		if (presets.version) version = presets.version;
		if (presets.packages) packages = presets.packages.join(' ');
		confirmed = false;
		dialog?.showModal();
		// Refetch every time so scripts/releases created since the last open show up.
		const res = await fetch('/api/commands/options');
		if (res.ok) {
			options = await res.json();
			scriptId ||= options?.scripts[0]?.id ?? '';
			version ||= options?.releases[0]?.version ?? '';
		}
	}

	function words(s: string) {
		return s.split(/[\s,]+/).filter(Boolean);
	}

	function args(): Record<string, unknown> {
		switch (kind) {
			case 'reboot':
			case 'shutdown':
				return { delaySec };
			case 'message':
				return { title, body, style, durationSec };
			case 'set_volume':
			case 'set_brightness':
				return { pct };
			case 'apt_install':
			case 'apt_remove':
			case 'apt_upgrade':
				return { packages: words(packages) };
			case 'run_script':
				return { scriptId };
			case 'collect_logs':
				return { sinceHours };
			case 'wake_neighbor':
				return { macs: words(macs) };
			case 'agent_update':
				return { version };
			default:
				return {};
		}
	}

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (needsConfirm && !confirmed) return;
		sending = true;
		try {
			const res = await fetch('/api/commands', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ kind, args: args(), target, name: commandKindLabel[kind]() })
			});
			if (!res.ok) {
				const text = await res.text();
				let message = text;
				try {
					message = JSON.parse(text).message ?? text;
				} catch {
					// plain text error
				}
				toasts.push('error', m.cmd_error_toast({ error: message }));
				return;
			}
			const result = await res.json();
			toasts.push('success', m.cmd_sent_toast({ count: result.count }));
			dialog?.close();
			onsent?.(result);
		} finally {
			sending = false;
		}
	}
</script>

<dialog bind:this={dialog} class="modal modal-bottom sm:modal-middle" aria-labelledby="{uid}-title">
	<form class="modal-box flex flex-col gap-3" onsubmit={submit}>
		<div>
			<h2 id="{uid}-title" class="text-lg font-semibold">{m.cmd_dialog_title()}</h2>
			<p class="text-sm text-base-content/70">{m.cmd_dialog_targets({ count })}</p>
		</div>

		<fieldset class="fieldset">
			<label class="label" for="{uid}-kind">{m.cmd_dialog_kind()}</label>
			<select id="{uid}-kind" class="select w-full select-sm" bind:value={kind}>
				{#each options?.kinds ?? [kind] as k (k)}
					<option value={k}>{commandKindLabel[k]()}</option>
				{/each}
			</select>

			{#if kind === 'reboot' || kind === 'shutdown'}
				<label class="label" for="{uid}-delay">{m.cmd_field_delay()}</label>
				<input
					id="{uid}-delay"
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
					class="input w-full input-sm"
					maxlength="120"
					required
					bind:value={title}
				/>
				<label class="label" for="{uid}-body">{m.cmd_field_body()}</label>
				<textarea
					id="{uid}-body"
					class="textarea w-full textarea-sm"
					maxlength="2000"
					rows="3"
					required
					bind:value={body}></textarea>
				<div class="grid grid-cols-2 gap-2">
					<div>
						<label class="label" for="{uid}-style">{m.cmd_field_style()}</label>
						<select id="{uid}-style" class="select w-full select-sm" bind:value={style}>
							<option value="toast">{m.cmd_field_style_toast()}</option>
							<option value="fullscreen">{m.cmd_field_style_fullscreen()}</option>
						</select>
					</div>
					<div>
						<label class="label" for="{uid}-dur">{m.cmd_field_duration()}</label>
						<input
							id="{uid}-dur"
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
					class="input w-full font-mono input-sm"
					placeholder="firefox-esr libreoffice-calc"
					required={kind !== 'apt_upgrade'}
					bind:value={packages}
				/>
				{#if kind === 'apt_upgrade'}<p class="label">{m.cmd_field_packages_upgrade_hint()}</p>{/if}
			{:else if kind === 'run_script'}
				<label class="label" for="{uid}-script">{m.cmd_field_script()}</label>
				<select id="{uid}-script" class="select w-full select-sm" required bind:value={scriptId}>
					{#each options?.scripts ?? [] as s (s.id)}
						<option value={s.id}>{s.name} (v{s.version})</option>
					{/each}
				</select>
			{:else if kind === 'collect_logs'}
				<label class="label" for="{uid}-since">{m.cmd_field_since_hours()}</label>
				<input
					id="{uid}-since"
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
					class="input w-full font-mono input-sm"
					placeholder="00:1a:2b:3c:4d:5e"
					required
					bind:value={macs}
				/>
			{:else if kind === 'agent_update'}
				<label class="label" for="{uid}-ver">{m.cmd_field_version()}</label>
				<select id="{uid}-ver" class="select w-full select-sm" required bind:value={version}>
					{#each options?.releases ?? [] as r (r.version)}
						<option value={r.version}
							>{r.version}{r.channel === 'ci' ? ` (${m.cmd_release_ci()})` : ''}</option
						>
					{/each}
				</select>
			{/if}
		</fieldset>

		<p class="text-xs text-base-content/70">{m.cmd_dialog_offline_note()}</p>

		{#if needsConfirm}
			<div role="alert" class="alert alert-soft alert-warning">
				<TriangleAlert class="size-4" aria-hidden="true" />
				<label class="flex items-center gap-2 text-sm">
					<input type="checkbox" class="checkbox checkbox-sm" bind:checked={confirmed} />
					{m.cmd_dialog_confirm_destructive()}
				</label>
			</div>
		{/if}

		<div class="modal-action mt-0">
			<button type="button" class="btn btn-sm" onclick={() => dialog?.close()}
				>{m.cmd_dialog_cancel()}</button
			>
			<button
				type="submit"
				class="btn btn-primary btn-sm"
				disabled={sending || (needsConfirm && !confirmed)}
			>
				{#if sending}
					<span class="loading loading-xs loading-spinner"></span>
				{:else}
					<Send class="size-4" aria-hidden="true" />
				{/if}
				{m.cmd_dialog_send()}
			</button>
		</div>
	</form>
	<form method="dialog" class="modal-backdrop"><button>{m.common_close()}</button></form>
</dialog>
