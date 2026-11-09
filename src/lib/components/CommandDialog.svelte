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
	let file = $state<File | null>(null);
	let fileInput = $state<HTMLInputElement>();
	let openAfter = $state(false);
	let loop = $state(false);
	let volume = $state(80);
	let videoUrl = $state('');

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
		file = null;
		openAfter = false;
		loop = false;
		videoUrl = '';
		if (fileInput) fileInput.value = '';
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
			case 'play_video_url':
				return { url: videoUrl, loop, volume };
			default:
				return {};
		}
	}

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (needsConfirm && !confirmed) return;
		sending = true;
		try {
			let payload = args();
			if (kind === 'push_file' || kind === 'play_video') {
				if (!file) {
					toasts.push('error', m.cmd_error_toast({ error: m.cmd_field_file() }));
					return;
				}
				const upload = new FormData();
				upload.append('file', file);
				const up = await fetch('/api/files', { method: 'POST', body: upload });
				if (!up.ok) {
					toasts.push('error', m.cmd_error_toast({ error: await errorText(up) }));
					return;
				}
				const saved = (await up.json()) as { id: string };
				payload =
					kind === 'push_file'
						? { fileId: saved.id, open: openAfter }
						: { fileId: saved.id, loop, volume };
			}
			const res = await fetch('/api/commands', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ kind, args: payload, target, name: commandKindLabel[kind]() })
			});
			if (!res.ok) {
				toasts.push('error', m.cmd_error_toast({ error: await errorText(res) }));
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

	async function errorText(res: Response) {
		const text = await res.text();
		try {
			return (JSON.parse(text) as { message?: string }).message ?? text;
		} catch {
			return text;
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
			{:else if kind === 'play_video_url'}
				<label class="label" for="{uid}-vurl">{m.cmd_field_video_url()}</label>
				<input
					id="{uid}-vurl"
					type="url"
					class="input w-full input-sm"
					placeholder="https://…/video.mp4"
					required
					bind:value={videoUrl}
				/>
				<p class="label">{m.cmd_field_video_url_hint()}</p>
				<label class="label cursor-pointer justify-start gap-2">
					<input type="checkbox" class="checkbox checkbox-sm" bind:checked={loop} />
					{m.cmd_field_loop()}
				</label>
				<label class="label" for="{uid}-vvol"
					>{m.cmd_field_volume()}: <span class="font-mono tabular-nums">{volume}%</span></label
				>
				<input
					id="{uid}-vvol"
					type="range"
					min="0"
					max="100"
					step="5"
					class="range w-full range-sm"
					bind:value={volume}
				/>
			{:else if kind === 'push_file' || kind === 'play_video'}
				<label class="label" for="{uid}-file">{m.cmd_field_file()}</label>
				<input
					id="{uid}-file"
					bind:this={fileInput}
					type="file"
					class="file-input w-full file-input-sm"
					accept={kind === 'play_video' ? 'video/*' : undefined}
					required
					onchange={(e) => (file = (e.currentTarget as HTMLInputElement).files?.[0] ?? null)}
				/>
				{#if kind === 'push_file'}
					<p class="label">{m.cmd_field_file_hint()}</p>
					<label class="label cursor-pointer justify-start gap-2">
						<input type="checkbox" class="checkbox checkbox-sm" bind:checked={openAfter} />
						{m.cmd_field_open_after()}
					</label>
				{:else}
					<p class="label">{m.cmd_field_video_hint()}</p>
					<label class="label cursor-pointer justify-start gap-2">
						<input type="checkbox" class="checkbox checkbox-sm" bind:checked={loop} />
						{m.cmd_field_loop()}
					</label>
					<label class="label" for="{uid}-vol"
						>{m.cmd_field_volume()}: <span class="font-mono tabular-nums">{volume}%</span></label
					>
					<input
						id="{uid}-vol"
						type="range"
						min="0"
						max="100"
						step="5"
						class="range w-full range-sm"
						bind:value={volume}
					/>
				{/if}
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
