<script lang="ts">
	import {
		Ban,
		ChevronDown,
		CircleAlert,
		Download,
		Fingerprint,
		KeyRound,
		PackageOpen,
		RotateCcw,
		ShieldCheck,
		TriangleAlert,
		Usb
	} from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import CopyField from '$lib/components/admin/CopyField.svelte';
	import { submitWithToast } from '$lib/components/admin/submit';
	import DeviceStatus from '$lib/components/DeviceStatus.svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import { dateTime, number, relativeTime } from '$lib/format';
	import { m } from '$lib/paraglide/messages';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const uid = $props.id();

	const errors: Record<string, () => string> = {
		invalid_school: m.enrollment_error_school,
		invalid_room: m.enrollment_error_room,
		invalid_label: m.enrollment_error_label,
		invalid_max_uses: m.enrollment_error_max_uses,
		invalid_expiry: m.enrollment_error_expiry,
		not_found: m.enrollment_error_not_found
	};
	const errorText = (code: string | undefined) =>
		code && errors[code] ? errors[code]() : m.enrollment_error_generic();

	// svelte-ignore state_referenced_locally
	let schoolId = $state(
		data.defaultSchoolId ?? (data.schools.length === 1 ? data.schools[0].id : '')
	);
	let roomId = $state('');
	let creating = $state(false);
	let revokeTarget = $state<{ id: string; label: string } | null>(null);
	let revokeDialog = $state<HTMLDialogElement>();
	let expanded = $state<string | null>(null);

	const schoolRooms = $derived(data.rooms.filter((r) => r.schoolId === schoolId));
	const blocks = $derived([...new Set(schoolRooms.map((r) => r.block ?? ''))]);
	const created = $derived(form?.action === 'create' && 'created' in form ? form.created : null);
	const remainingUses = $derived(data.tokens.reduce((n, t) => n + (t.maxUses - t.uses), 0));
	const step = $derived(created ? 3 : schoolId ? 2 : 1);
	const boardsByToken = $derived(Map.groupBy(data.boards, (b) => b.tokenId));
	const liveBoards = $derived(created ? (boardsByToken.get(created.id) ?? []) : []);

	$effect(() => {
		// While the new code is on screen, poll so boards pop in as the technician installs them.
		if (!created) return;
		const timer = setInterval(() => invalidateAll(), 5000);
		return () => clearInterval(timer);
	});

	$effect(() => {
		// Keep the room selection valid for the chosen school.
		if (roomId && !schoolRooms.some((r) => r.id === roomId)) roomId = '';
	});

	function expiresSoon(d: Date) {
		return new Date(d).getTime() - Date.now() < 24 * 3600_000;
	}

	function downloadScript(script: string) {
		const a = document.createElement('a');
		a.href = URL.createObjectURL(new Blob([script], { type: 'text/x-shellscript' }));
		a.download = 'kur.sh';
		a.click();
		URL.revokeObjectURL(a.href);
	}

	function askRevoke(t: { id: string; label: string }) {
		revokeTarget = t;
		revokeDialog?.showModal();
	}
</script>

<svelte:head><title>{m.enrollment_title()} · {m.app_name()}</title></svelte:head>

<div class="flex flex-col gap-4">
	<PageHeader title={m.enrollment_title()} subtitle={m.enrollment_subtitle()} />

	<!-- status strip -->
	<div class="stats w-full stats-vertical rounded-box border border-base-300 sm:stats-horizontal">
		<div class="stat py-2">
			<div class="stat-title">{m.enrollment_stat_active_tokens()}</div>
			<div class="stat-value font-mono text-2xl tabular-nums">{number(data.tokens.length)}</div>
		</div>
		<div class="stat py-2">
			<div class="stat-title">{m.enrollment_stat_remaining_uses()}</div>
			<div class="stat-value font-mono text-2xl tabular-nums">{number(remainingUses)}</div>
		</div>
		<div class="stat py-2">
			<div class="stat-title">{m.enrollment_stat_enrolled_week()}</div>
			<div class="stat-value font-mono text-2xl tabular-nums">{number(data.enrolledWeek)}</div>
		</div>
		<div class="stat py-2">
			<div class="stat-title">{m.enrollment_stat_agent_version()}</div>
			<div class="stat-value font-mono text-2xl tabular-nums">{data.latestRelease ?? '—'}</div>
			{#if !data.latestRelease}<div class="stat-desc">{m.enrollment_stat_no_release()}</div>{/if}
		</div>
	</div>

	<div class="grid gap-4 lg:grid-cols-12">
		<!-- wizard -->
		<section
			class="min-w-0 rounded-box border border-base-300 lg:col-span-8"
			aria-labelledby="{uid}-wizard"
		>
			<div
				class="flex flex-wrap items-center justify-between gap-2 border-b border-base-300 px-4 py-2"
			>
				<h2 id="{uid}-wizard" class="font-semibold">{m.enrollment_wizard_title()}</h2>
				<ul class="steps text-xs">
					<li class={['step', step >= 1 && 'step-primary']}>{m.enrollment_step_target()}</li>
					<li class={['step', step >= 2 && 'step-primary']}>{m.enrollment_step_token()}</li>
					<li class={['step', step >= 3 && 'step-primary']}>{m.enrollment_step_run()}</li>
				</ul>
			</div>

			{#if created}
				<div class="flex flex-col gap-3 p-4">
					<div role="alert" class="alert alert-soft alert-warning">
						<TriangleAlert class="size-4" aria-hidden="true" />
						<div>
							<h3 class="font-semibold">{m.enrollment_created_title({ label: created.label })}</h3>
							<p class="text-sm">{m.enrollment_created_once()}</p>
						</div>
					</div>
					<div>
						<p class="mb-1 text-sm font-medium">{m.enrollment_command_label()}</p>
						<CopyField value={created.command} label={m.enrollment_command_label()} multiline />
						<p class="mt-1 text-xs text-base-content/70">{m.enrollment_command_hint()}</p>
					</div>
					<div>
						<p class="mb-1 text-sm font-medium">{m.enrollment_token_label()}</p>
						<CopyField value={created.token} label={m.enrollment_token_label()} />
						<p class="mt-1 text-xs text-base-content/70">
							{m.enrollment_created_meta({
								uses: created.maxUses,
								expires: dateTime(created.expiresAt)
							})}
						</p>
					</div>
					<div class="rounded-box border border-base-300">
						<div class="flex items-center justify-between gap-2 border-b border-base-300 px-3 py-2">
							<h3 class="flex items-center gap-2 text-sm font-semibold">
								<span class="status animate-pulse status-success" aria-hidden="true"></span>
								{m.enrollment_live_title()}
							</h3>
							<span class="font-mono text-sm tabular-nums">
								{m.enrollment_live_count({ count: liveBoards.length, max: created.maxUses })}
							</span>
						</div>
						{#if liveBoards.length === 0}
							<p class="px-3 py-3 text-sm text-base-content/70">{m.enrollment_live_empty()}</p>
						{:else}
							{@render boardList(liveBoards)}
						{/if}
						<p class="border-t border-base-300 px-3 py-2 text-xs text-base-content/70">
							{m.enrollment_live_hint()}
						</p>
					</div>
					<div class="rounded-box border border-base-300 p-3">
						<h3 class="flex items-center gap-2 text-sm font-semibold">
							<Usb class="size-4" aria-hidden="true" />
							{m.enrollment_usb_title()}
						</h3>
						<p class="mt-1 text-sm">{m.enrollment_usb_body()}</p>
						<code class="mt-1 block font-mono text-sm">sudo sh /media/*/*/kur.sh</code>
						<div class="mt-2 flex flex-wrap gap-2">
							<button
								type="button"
								class="btn btn-sm"
								onclick={() => downloadScript(created.script)}
							>
								<Download class="size-4" aria-hidden="true" />
								{m.enrollment_usb_script()}
							</button>
							<a
								class="btn btn-sm"
								href={resolve('/api/agent/releases/[version]', { version: 'latest' })}
								download
							>
								<Download class="size-4" aria-hidden="true" />
								{m.enrollment_usb_deb()}
							</a>
						</div>
					</div>
					{#if !data.latestRelease}
						<div role="alert" class="alert alert-soft alert-error">
							<CircleAlert class="size-4" aria-hidden="true" />
							<span class="text-sm">{m.enrollment_no_release_body()}</span>
							{#if data.canManageReleases}
								<a class="btn btn-sm" href="{resolve('/settings')}?tab=releases"
									>{m.enrollment_no_release_link()}</a
								>
							{/if}
						</div>
					{/if}
					<div>
						<a href={resolve('/enrollment')} class="btn btn-sm" data-sveltekit-noscroll>
							<RotateCcw class="size-4" aria-hidden="true" />
							{m.enrollment_new_token()}
						</a>
					</div>
				</div>
			{:else}
				<form
					method="POST"
					action="?/create"
					class="grid gap-x-4 gap-y-1 p-4 sm:grid-cols-2"
					use:enhance={submitWithToast({
						success: () => m.enrollment_created_toast(),
						error: errorText,
						pending: (b) => (creating = b),
						reset: false
					})}
				>
					<fieldset class="fieldset">
						<label class="label" for="{uid}-school">{m.enrollment_school()}</label>
						<select
							id="{uid}-school"
							name="schoolId"
							class="select w-full select-sm"
							required
							bind:value={schoolId}
						>
							<option value="" disabled>{m.enrollment_school_pick()}</option>
							{#each data.schools as s (s.id)}
								<option value={s.id}>{s.name}</option>
							{/each}
						</select>
						{#if data.schools.length === 0}<p class="label text-error">
								{m.enrollment_no_schools()}
							</p>{/if}
					</fieldset>

					<fieldset class="fieldset">
						<label class="label" for="{uid}-room">{m.enrollment_room()}</label>
						<select
							id="{uid}-room"
							name="roomId"
							class="select w-full select-sm"
							bind:value={roomId}
							disabled={!schoolId}
						>
							<option value="">{m.enrollment_room_any()}</option>
							{#each blocks as block (block)}
								<optgroup label={block || m.enrollment_room_no_block()}>
									{#each schoolRooms.filter((r) => (r.block ?? '') === block) as r (r.id)}
										<option value={r.id}
											>{r.name}{r.floor != null
												? ` · ${m.enrollment_floor({ n: r.floor })}`
												: ''}</option
										>
									{/each}
								</optgroup>
							{/each}
						</select>
						<p class="label whitespace-normal">{m.enrollment_room_hint()}</p>
					</fieldset>

					<fieldset class="fieldset sm:col-span-2">
						<label class="label" for="{uid}-label">{m.enrollment_label()}</label>
						<input
							id="{uid}-label"
							name="label"
							class="validator input w-full input-sm"
							required
							maxlength="80"
							placeholder={m.enrollment_label_placeholder()}
						/>
						<p class="label">{m.enrollment_label_hint()}</p>
					</fieldset>

					<fieldset class="fieldset">
						<label class="label" for="{uid}-uses">{m.enrollment_max_uses()}</label>
						<input
							id="{uid}-uses"
							name="maxUses"
							type="number"
							min="1"
							max="500"
							value="1"
							required
							class="validator input w-full font-mono tabular-nums input-sm"
						/>
						<p class="label whitespace-normal">{m.enrollment_max_uses_hint()}</p>
					</fieldset>

					<fieldset class="fieldset">
						<legend class="label mb-1">{m.enrollment_expiry()}</legend>
						<div class="join" role="radiogroup">
							<input
								class="btn join-item btn-sm"
								type="radio"
								name="expiry"
								value="1d"
								aria-label={m.enrollment_expiry_1d()}
								checked
							/>
							<input
								class="btn join-item btn-sm"
								type="radio"
								name="expiry"
								value="7d"
								aria-label={m.enrollment_expiry_7d()}
							/>
							<input
								class="btn join-item btn-sm"
								type="radio"
								name="expiry"
								value="30d"
								aria-label={m.enrollment_expiry_30d()}
							/>
						</div>
						<p class="label whitespace-normal">{m.enrollment_expiry_hint()}</p>
					</fieldset>

					<div class="pt-2 sm:col-span-2">
						<button class="btn btn-primary btn-sm" disabled={creating || !schoolId}>
							{#if creating}<span class="loading loading-xs loading-spinner"></span>{:else}<KeyRound
									class="size-4"
									aria-hidden="true"
								/>{/if}
							{m.enrollment_create()}
						</button>
					</div>
				</form>
			{/if}
		</section>

		<!-- what happens -->
		<aside
			class="min-w-0 rounded-box border border-base-300 lg:col-span-4"
			aria-labelledby="{uid}-explain"
		>
			<h2 id="{uid}-explain" class="border-b border-base-300 px-4 py-2 font-semibold">
				{m.enrollment_explain_title()}
			</h2>
			<ul class="list">
				<li class="list-row">
					<Fingerprint class="size-4 text-base-content/70" aria-hidden="true" />
					<div class="text-sm">{m.enrollment_explain_key()}</div>
				</li>
				<li class="list-row">
					<ShieldCheck class="size-4 text-base-content/70" aria-hidden="true" />
					<div class="text-sm">{m.enrollment_explain_no_password()}</div>
				</li>
				<li class="list-row">
					<RotateCcw class="size-4 text-base-content/70" aria-hidden="true" />
					<div class="text-sm">{m.enrollment_explain_reimage()}</div>
				</li>
				<li class="list-row">
					<PackageOpen class="size-4 text-base-content/70" aria-hidden="true" />
					<div class="text-sm">{m.enrollment_explain_room()}</div>
				</li>
			</ul>
		</aside>
	</div>

	<!-- active tokens -->
	<section class="rounded-box border border-base-300" aria-labelledby="{uid}-tokens">
		<h2 id="{uid}-tokens" class="border-b border-base-300 px-4 py-2 font-semibold">
			{m.enrollment_tokens_title()}
			<span class="badge badge-ghost font-mono badge-sm tabular-nums">{data.tokens.length}</span>
		</h2>
		{#if data.tokens.length === 0}
			<p class="px-4 py-6 text-sm text-base-content/70">{m.enrollment_tokens_empty()}</p>
		{:else}
			<div class="max-w-full overflow-x-auto">
				<table class="table table-sm">
					<thead>
						<tr>
							<th>{m.enrollment_col_label()}</th>
							<th>{m.enrollment_col_target()}</th>
							<th class="text-right">{m.enrollment_col_uses()}</th>
							<th>{m.enrollment_col_expires()}</th>
							<th>{m.enrollment_col_created_by()}</th>
							<th class="text-right">{m.common_actions()}</th>
						</tr>
					</thead>
					<tbody>
						{#each data.tokens as t (t.id)}
							<tr class="hover:bg-base-200">
								<td class="font-medium">{t.label}</td>
								<td>
									<div>{t.schoolName}</div>
									<div class="text-xs text-base-content/70">
										{t.roomName ?? m.enrollment_whole_school()}
									</div>
								</td>
								<td class="text-right font-mono whitespace-nowrap tabular-nums">
									{t.uses} / {t.maxUses}
									<progress
										class="progress ml-1 hidden w-12 align-middle sm:inline-block"
										value={t.uses}
										max={t.maxUses}
										aria-hidden="true"
									></progress>
									<div>
										<button
											class="btn btn-ghost btn-xs"
											aria-expanded={expanded === t.id}
											onclick={() => (expanded = expanded === t.id ? null : t.id)}
										>
											{m.enrollment_boards_show({ count: boardsByToken.get(t.id)?.length ?? 0 })}
											<ChevronDown
												class={['size-3 transition-transform', expanded === t.id && 'rotate-180']}
												aria-hidden="true"
											/>
										</button>
									</div>
								</td>
								<td class="whitespace-nowrap">
									<span class="font-mono text-xs tabular-nums">{dateTime(t.expiresAt)}</span>
									{#if expiresSoon(t.expiresAt)}
										<span class="badge badge-soft badge-sm badge-warning">
											<TriangleAlert class="size-3" aria-hidden="true" />
											{m.enrollment_expires_soon()}
										</span>
									{/if}
								</td>
								<td class="text-sm">
									{t.createdBy ?? '—'}
									<div class="text-xs text-base-content/70">{relativeTime(t.createdAt)}</div>
								</td>
								<td class="text-right">
									<button class="btn btn-ghost text-error btn-xs" onclick={() => askRevoke(t)}>
										<Ban class="size-3.5" aria-hidden="true" />
										{m.enrollment_revoke()}
									</button>
								</td>
							</tr>
							{#if expanded === t.id}
								{@const list = boardsByToken.get(t.id) ?? []}
								<tr>
									<td colspan="6" class="bg-base-200/50 p-0">
										{#if list.length === 0}
											<p class="px-4 py-3 text-sm text-base-content/70">
												{m.enrollment_boards_empty()}
											</p>
										{:else}
											{@render boardList(list)}
										{/if}
									</td>
								</tr>
							{/if}
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</section>

	<!-- recently enrolled -->
	<section class="rounded-box border border-base-300" aria-labelledby="{uid}-recent">
		<h2 id="{uid}-recent" class="border-b border-base-300 px-4 py-2 font-semibold">
			{m.enrollment_recent_title()}
		</h2>
		{#if data.recent.length === 0}
			<p class="px-4 py-6 text-sm text-base-content/70">{m.enrollment_recent_empty()}</p>
		{:else}
			<div class="max-w-full overflow-x-auto">
				<table class="table table-sm">
					<thead>
						<tr>
							<th>{m.enrollment_col_board()}</th>
							<th>{m.enrollment_col_where()}</th>
							<th>{m.enrollment_col_serial()}</th>
							<th>{m.enrollment_col_agent()}</th>
							<th>{m.enrollment_col_status()}</th>
							<th>{m.enrollment_col_enrolled()}</th>
						</tr>
					</thead>
					<tbody>
						{#each data.recent as d (d.id)}
							<tr class="hover:bg-base-200">
								<td>
									<a
										class="link font-medium link-hover"
										href={resolve('/(app)/devices/[id]', { id: d.id })}>{d.name}</a
									>
									<div class="font-mono text-xs text-base-content/70">{d.hostname}</div>
								</td>
								<td>
									<div>{d.roomName ?? m.enrollment_unassigned()}</div>
									<div class="text-xs text-base-content/70">{d.schoolName}</div>
								</td>
								<td class="font-mono text-xs">{d.serial}</td>
								<td class="font-mono text-xs tabular-nums">{d.agentVersion ?? '—'}</td>
								<td><DeviceStatus deviceId={d.id} status={d.status} /></td>
								<td class="whitespace-nowrap">
									<span class="font-mono text-xs tabular-nums">{dateTime(d.enrolledAt)}</span>
									<div class="text-xs text-base-content/70">{relativeTime(d.enrolledAt)}</div>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</section>
</div>

{#snippet boardList(boards: typeof data.boards)}
	<ul class="max-h-72 divide-y divide-base-300 overflow-y-auto">
		{#each boards as b (b.id)}
			<li class="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 text-sm">
				<a
					class="min-w-0 link font-medium link-hover"
					href={resolve('/(app)/devices/[id]', { id: b.id })}>{b.name}</a
				>
				<span class="font-mono text-xs text-base-content/70">{b.hostname}</span>
				<span class="text-xs text-base-content/70">{b.roomName ?? m.enrollment_unassigned()}</span>
				<span class="ml-auto flex items-center gap-3">
					<DeviceStatus deviceId={b.id} status={b.status} />
					<span class="text-xs whitespace-nowrap text-base-content/70"
						>{relativeTime(b.enrolledAt)}</span
					>
				</span>
			</li>
		{/each}
	</ul>
{/snippet}

<dialog
	bind:this={revokeDialog}
	class="modal modal-bottom sm:modal-middle"
	aria-labelledby="{uid}-revoke-title"
>
	<div class="modal-box">
		<h3 id="{uid}-revoke-title" class="text-lg font-semibold">{m.enrollment_revoke_title()}</h3>
		<p class="py-3 text-sm">{m.enrollment_revoke_body({ label: revokeTarget?.label ?? '' })}</p>
		<form
			method="POST"
			action="?/revoke"
			class="modal-action mt-0"
			use:enhance={submitWithToast({
				success: () => m.enrollment_revoked_toast(),
				error: errorText,
				onSuccess: () => revokeDialog?.close()
			})}
		>
			<input type="hidden" name="id" value={revokeTarget?.id ?? ''} />
			<button type="button" class="btn btn-sm" onclick={() => revokeDialog?.close()}
				>{m.common_cancel()}</button
			>
			<button class="btn btn-error btn-sm">
				<Ban class="size-4" aria-hidden="true" />
				{m.enrollment_revoke()}
			</button>
		</form>
	</div>
	<form method="dialog" class="modal-backdrop"><button>{m.common_close()}</button></form>
</dialog>
