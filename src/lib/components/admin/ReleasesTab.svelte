<script lang="ts">
	import {
		CircleAlert,
		Download,
		GitCommitHorizontal,
		Rocket,
		Upload,
		Workflow
	} from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import CommandDialog from '$lib/components/CommandDialog.svelte';
	import { dateTime, number } from '$lib/format';
	import { m } from '$lib/paraglide/messages';
	import CopyField from './CopyField.svelte';
	import { settingsError } from './errors';
	import { submitWithToast } from './submit';
	import type { ReleaseRow, ReleasesData } from './types';

	let { releases }: { releases: ReleasesData } = $props();

	const uid = $props.id();
	let uploading = $state(false);
	let fileTooLarge = $state(false);
	let rolloutDialog = $state<HTMLDialogElement>();
	let commandDialog = $state<ReturnType<typeof CommandDialog>>();
	let rolloutRelease = $state<ReleaseRow | null>(null);
	let rolloutSchool = $state('');

	const totalBoards = $derived(releases.schools.reduce((n, s) => n + s.boards, 0));
	const target = $derived(
		rolloutSchool
			? { schoolIds: [rolloutSchool] }
			: { schoolIds: releases.schools.map((s) => s.id) }
	);
	const targetCount = $derived(
		rolloutSchool
			? (releases.schools.find((s) => s.id === rolloutSchool)?.boards ?? 0)
			: totalBoards
	);
	// What new installs get: the newest stable release (CI builds only when nothing is stable).
	const latest = $derived(
		(releases.list.find((r) => r.channel === 'stable') ?? releases.list[0])?.version ?? null
	);
	const onLatest = $derived(latest ? (releases.versions[latest] ?? 0) : 0);

	function size(bytes: number | null) {
		if (bytes == null) return '—';
		return `${number(bytes / 1024 / 1024, 1)} MB`;
	}

	function checkSize(e: Event) {
		const files = [...((e.currentTarget as HTMLInputElement).files ?? [])];
		fileTooLarge = files.some((f) => f.size > releases.maxBytes);
	}

	function canRollout(r: ReleaseRow) {
		return r.files.some((f) => f.kind === 'binary' && !f.missing);
	}

	function openRollout(r: ReleaseRow) {
		rolloutRelease = r;
		rolloutSchool = '';
		rolloutDialog?.showModal();
	}

	function continueRollout() {
		rolloutDialog?.close();
		commandDialog?.open('agent_update', { version: rolloutRelease?.version });
	}
</script>

<div class="flex flex-col gap-4">
	<div class="stats w-full stats-vertical rounded-box border border-base-300 sm:stats-horizontal">
		<div class="stat py-2">
			<div class="stat-title">{m.settings_releases_stat_latest()}</div>
			<div class="stat-value font-mono text-2xl tabular-nums">{latest ?? '—'}</div>
		</div>
		<div class="stat py-2">
			<div class="stat-title">{m.settings_releases_stat_on_latest()}</div>
			<div class="stat-value font-mono text-2xl tabular-nums">
				{number(onLatest)} / {number(totalBoards)}
			</div>
		</div>
		<div class="stat py-2">
			<div class="stat-title">{m.settings_releases_stat_count()}</div>
			<div class="stat-value font-mono text-2xl tabular-nums">{number(releases.list.length)}</div>
		</div>
	</div>

	<div role="status" class={['alert alert-soft', releases.ciEnabled ? 'alert-info' : '']}>
		<Workflow class="size-4 shrink-0" aria-hidden="true" />
		<div>
			<h2 class="font-semibold">{m.settings_releases_ci_title()}</h2>
			<p class="text-xs">
				{releases.ciEnabled ? m.settings_releases_ci_on() : m.settings_releases_ci_off()}
			</p>
		</div>
	</div>

	<section class="rounded-box border border-base-300" aria-labelledby="{uid}-upload">
		<div class="border-b border-base-300 px-4 py-2">
			<h2 id="{uid}-upload" class="font-semibold">{m.settings_releases_upload_title()}</h2>
			<p class="text-xs text-base-content/70">{m.settings_releases_upload_hint()}</p>
		</div>
		<form
			method="POST"
			action="?/uploadRelease"
			enctype="multipart/form-data"
			class="grid gap-x-4 p-4 md:grid-cols-12"
			use:enhance={submitWithToast({
				success: (d) => m.settings_releases_uploaded({ version: String(d?.version ?? '') }),
				error: settingsError,
				pending: (v) => (uploading = v)
			})}
		>
			<fieldset class="fieldset md:col-span-5">
				<label class="label" for="{uid}-file">{m.settings_releases_file()}</label>
				<input
					id="{uid}-file"
					name="file"
					type="file"
					multiple
					accept=".deb,application/vnd.debian.binary-package,application/octet-stream"
					class={['file-input w-full file-input-sm', fileTooLarge && 'file-input-error']}
					required
					onchange={checkSize}
				/>
				<p class={['label whitespace-normal', fileTooLarge && 'text-error']}>
					{fileTooLarge ? m.settings_error_file_too_large() : m.settings_releases_file_hint()}
				</p>
			</fieldset>
			<fieldset class="fieldset md:col-span-2">
				<label class="label" for="{uid}-ver">{m.settings_releases_version()}</label>
				<input
					id="{uid}-ver"
					name="version"
					class="validator input w-full font-mono input-sm"
					required
					maxlength="60"
					pattern={'\\d{1,4}\\.\\d{1,4}\\.\\d{1,6}([\\-+][0-9A-Za-z][0-9A-Za-z.\\-]{0,40})?'}
					placeholder="1.4.0"
				/>
				<p class="validator-hint hidden">{m.settings_error_version()}</p>
			</fieldset>
			<fieldset class="fieldset md:col-span-5">
				<label class="label" for="{uid}-notes">{m.settings_releases_notes()}</label>
				<textarea
					id="{uid}-notes"
					name="notes"
					rows="1"
					maxlength="2000"
					class="textarea w-full textarea-sm"
					placeholder={m.settings_releases_notes_placeholder()}></textarea>
			</fieldset>
			<div class="pt-2 md:col-span-12">
				<button class="btn btn-primary btn-sm" disabled={uploading || fileTooLarge}>
					{#if uploading}<span class="loading loading-xs loading-spinner"></span>{:else}<Upload
							class="size-4"
							aria-hidden="true"
						/>{/if}
					{uploading ? m.settings_releases_uploading() : m.settings_releases_upload()}
				</button>
			</div>
		</form>
	</section>

	<section class="rounded-box border border-base-300" aria-labelledby="{uid}-list">
		<h2 id="{uid}-list" class="border-b border-base-300 px-4 py-2 font-semibold">
			{m.settings_releases_list_title()}
		</h2>
		{#if releases.list.length === 0}
			<p class="px-4 py-6 text-sm text-base-content/70">{m.settings_releases_empty()}</p>
		{:else}
			<div class="max-w-full overflow-x-auto">
				<table class="table table-sm">
					<thead>
						<tr>
							<th>{m.settings_releases_version()}</th>
							<th>{m.settings_releases_col_file()}</th>
							<th class="text-right">{m.settings_releases_col_boards()}</th>
							<th>{m.settings_releases_col_uploaded()}</th>
							<th class="text-right">{m.common_actions()}</th>
						</tr>
					</thead>
					<tbody>
						{#each releases.list as r (r.version)}
							<tr class="hover:bg-base-200">
								<td class="align-top">
									<span class="font-mono font-medium">{r.version}</span>
									{#if r.version === latest}<span class="badge badge-ghost badge-xs"
											>{m.settings_releases_latest()}</span
										>{/if}
									<span
										class={[
											'badge badge-xs',
											r.channel === 'ci' ? 'badge-soft badge-info' : 'badge-soft badge-success'
										]}
									>
										{r.channel === 'ci'
											? m.settings_releases_channel_ci()
											: m.settings_releases_channel_stable()}
									</span>
									<!-- eslint-disable svelte/no-navigation-without-resolve -- external GitHub links -->
									{#if r.commitSha}
										<div class="mt-0.5 flex items-center gap-2 text-xs text-base-content/70">
											<GitCommitHorizontal class="size-3" aria-hidden="true" />
											{#if r.repoUrl}
												<a
													class="link font-mono"
													href="{r.repoUrl}/commit/{r.commitSha}"
													target="_blank"
													rel="noopener noreferrer">{r.commitSha.slice(0, 7)}</a
												>
											{:else}
												<span class="font-mono">{r.commitSha.slice(0, 7)}</span>
											{/if}
											{#if r.runUrl}
												<a class="link" href={r.runUrl} target="_blank" rel="noopener noreferrer"
													>{m.settings_releases_run()}</a
												>
											{/if}
										</div>
									{/if}
									<!-- eslint-enable svelte/no-navigation-without-resolve -->
									{#if r.notes}<p class="max-w-72 text-xs whitespace-pre-line text-base-content/70">
											{r.notes}
										</p>{/if}
								</td>
								<td class="align-top">
									<ul class="flex flex-col gap-2">
										{#each r.files as f (f.kind)}
											<li class="flex flex-col gap-0.5">
												<div class="flex items-center gap-2">
													<span class="font-mono text-xs">{f.fileName}</span>
													{#if f.missing}
														<span class="inline-flex items-center gap-1 text-xs text-error">
															<CircleAlert
																class="size-3"
																aria-hidden="true"
															/>{m.settings_releases_missing()}
														</span>
													{:else}
														<span class="font-mono text-xs text-base-content/70 tabular-nums"
															>{size(f.size)}</span
														>
														<a
															class="btn btn-ghost btn-xs"
															href="{resolve('/api/agent/releases/[version]', {
																version: r.version
															})}?kind={f.kind}"
															download
															aria-label="{m.settings_releases_download()} {f.fileName}"
														>
															<Download class="size-3.5" aria-hidden="true" />
														</a>
													{/if}
												</div>
												<div class="w-56 min-w-56">
													<CopyField value={f.sha256} label="SHA-256 {f.fileName}" />
												</div>
											</li>
										{/each}
									</ul>
									{#if !r.files.some((f) => f.kind === 'binary')}
										<p class="mt-1 text-xs text-warning">{m.settings_releases_no_binary()}</p>
									{/if}
								</td>
								<td class="text-right align-top font-mono tabular-nums"
									>{number(releases.versions[r.version] ?? 0)}</td
								>
								<td class="align-top font-mono text-xs whitespace-nowrap tabular-nums"
									>{dateTime(r.uploadedAt)}</td
								>
								<td class="text-right align-top whitespace-nowrap">
									<button
										class="btn btn-xs"
										disabled={!canRollout(r) || totalBoards === 0}
										onclick={() => openRollout(r)}
									>
										<Rocket class="size-3.5" aria-hidden="true" />{m.settings_releases_rollout()}
									</button>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</section>
</div>

<dialog
	bind:this={rolloutDialog}
	class="modal modal-bottom sm:modal-middle"
	aria-labelledby="{uid}-ro-title"
>
	<div class="modal-box flex flex-col gap-3">
		<h2 id="{uid}-ro-title" class="text-lg font-semibold">
			{m.settings_releases_rollout_title({ version: rolloutRelease?.version ?? '' })}
		</h2>
		<fieldset class="fieldset">
			<label class="label" for="{uid}-ro-school">{m.settings_releases_rollout_target()}</label>
			<select id="{uid}-ro-school" class="select w-full select-sm" bind:value={rolloutSchool}>
				<option value="">{m.settings_releases_rollout_all({ n: totalBoards })}</option>
				{#each releases.schools as s (s.id)}
					<option value={s.id} disabled={s.boards === 0}>{s.name} ({s.boards})</option>
				{/each}
			</select>
			<p class="label whitespace-normal">
				{m.settings_releases_rollout_hint({ version: rolloutRelease?.version ?? '' })}
			</p>
		</fieldset>
		<div class="modal-action mt-0">
			<button type="button" class="btn btn-sm" onclick={() => rolloutDialog?.close()}
				>{m.common_cancel()}</button
			>
			<button
				type="button"
				class="btn btn-primary btn-sm"
				disabled={targetCount === 0}
				onclick={continueRollout}
			>
				<Rocket class="size-4" aria-hidden="true" />
				{m.settings_releases_rollout_continue({ n: targetCount })}
			</button>
		</div>
	</div>
	<form method="dialog" class="modal-backdrop"><button>{m.common_close()}</button></form>
</dialog>

<CommandDialog bind:this={commandDialog} {target} count={targetCount} />
