<script lang="ts">
	import { resolve } from '$app/paths';
	import { CircleAlert, FileCode, Play, Plus, ShieldCheck, Sparkles } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import RunScriptDialog from '$lib/components/software/RunScriptDialog.svelte';
	import { dateTime, duration, relativeTime } from '$lib/format';
	import { m } from '$lib/paraglide/messages';
	import { toasts } from '$lib/toast.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let runDlg = $state<ReturnType<typeof RunScriptDialog>>();
	let seeding = $state(false);

	const signed = $derived(data.scripts.filter((s) => s.signed).length);
	const bash = $derived(data.scripts.filter((s) => s.interpreter === 'bash').length);
</script>

<svelte:head><title>{m.nav_scripts()} · {m.app_name()}</title></svelte:head>

<div class="flex flex-col gap-4">
	<PageHeader title={m.nav_scripts()} subtitle={m.scripts_subtitle()}>
		{#snippet actions()}
			{#if data.permissions.manageScripts}
				<a class="btn btn-primary btn-sm" href={resolve('/scripts/new')}>
					<Plus class="size-4" aria-hidden="true" />
					{m.scripts_new()}
				</a>
			{/if}
		{/snippet}
	</PageHeader>

	<div class="stats w-full stats-vertical rounded-box border border-base-300 sm:stats-horizontal">
		<div class="stat px-4 py-2">
			<div class="stat-title">{m.scripts_strip_total()}</div>
			<div class="stat-value font-mono text-2xl tabular-nums">{data.scripts.length}</div>
			<div class="stat-desc font-mono">bash {bash} · python3 {data.scripts.length - bash}</div>
		</div>
		<div class="stat px-4 py-2">
			<div class="stat-title">{m.scripts_strip_signed()}</div>
			<div
				class="stat-value font-mono text-2xl tabular-nums"
				class:text-error={signed < data.scripts.length}
			>
				{signed}/{data.scripts.length}
			</div>
			<div class="stat-desc">{m.scripts_strip_signed_desc()}</div>
		</div>
		<div class="stat px-4 py-2">
			<div class="stat-title">{m.scripts_key()}</div>
			<div class="stat-value font-mono text-lg">{data.fingerprint}</div>
			<div class="stat-desc">{m.scripts_strip_key_desc()}</div>
		</div>
	</div>

	{#if data.scripts.length === 0}
		<section
			class="flex flex-col items-start gap-3 rounded-box border border-dashed border-base-300 p-6"
			aria-labelledby="scripts-empty-title"
		>
			<FileCode class="size-6 text-base-content/60" aria-hidden="true" />
			<div>
				<h2 id="scripts-empty-title" class="font-semibold">{m.scripts_empty_title()}</h2>
				<p class="max-w-prose text-sm text-base-content/70">{m.scripts_empty_body()}</p>
			</div>
			{#if data.permissions.manageScripts && data.canSeed}
				<ul class="[list-style-type:disc] ps-5 text-sm">
					<li>{m.scripts_example_cache()}</li>
					<li>{m.scripts_example_lightdm()}</li>
					<li>{m.scripts_example_disk()}</li>
				</ul>
				<form
					method="POST"
					action="?/seedExamples"
					use:enhance={() => {
						seeding = true;
						return async ({ result, update }) => {
							seeding = false;
							if (result.type === 'success')
								toasts.push(
									'success',
									m.scripts_seeded({ count: Number(result.data?.seeded ?? 0) })
								);
							else if (result.type === 'failure') toasts.push('error', m.scripts_seed_not_empty());
							await update();
						};
					}}
				>
					<button type="submit" class="btn btn-sm" disabled={seeding}>
						{#if seeding}<span class="loading loading-xs loading-spinner"></span>{:else}<Sparkles
								class="size-4"
								aria-hidden="true"
							/>{/if}
						{m.scripts_seed()}
					</button>
				</form>
			{:else}
				<p class="text-sm text-base-content/70">{m.scripts_empty_readonly()}</p>
			{/if}
		</section>
	{:else}
		<div class="max-w-full overflow-x-auto rounded-box border border-base-300">
			<table class="table table-sm">
				<thead>
					<tr>
						<th>{m.scripts_name()}</th>
						<th>{m.scripts_interpreter()}</th>
						<th class="text-right">{m.scripts_version()}</th>
						<th class="text-right max-md:hidden">{m.scripts_col_size()}</th>
						<th class="max-lg:hidden">{m.scripts_updated()}</th>
						<th>SHA-256</th>
						<th><span class="sr-only">{m.common_actions()}</span></th>
					</tr>
				</thead>
				<tbody>
					{#each data.scripts as s (s.id)}
						<tr class="hover:bg-base-200/60">
							<td class="max-w-md">
								<a class="link font-medium link-hover" href={resolve(`/scripts/${s.id}`)}
									>{s.name}</a
								>
								{#if s.description}
									<p class="line-clamp-1 text-xs text-base-content/70">{s.description}</p>
								{/if}
								<span class="badge badge-ghost badge-xs">
									{s.schoolName ?? m.scripts_school_global()}
								</span>
							</td>
							<td><span class="badge badge-ghost font-mono badge-sm">{s.interpreter}</span></td>
							<td class="text-right font-mono tabular-nums">v{s.version}</td>
							<td class="text-right font-mono text-xs tabular-nums max-md:hidden">
								{m.scripts_lines({ count: s.lines })} · {duration(s.timeoutSec)}
							</td>
							<td class="text-sm max-lg:hidden">
								<span title={dateTime(s.updatedAt)}>{relativeTime(s.updatedAt)}</span>
								{#if s.updatedBy}<span class="text-base-content/70"> · {s.updatedBy}</span>{/if}
							</td>
							<td class="whitespace-nowrap">
								<span class="inline-flex items-center gap-1 font-mono text-xs" title={s.sha256}>
									{#if s.signed}
										<ShieldCheck class="size-3.5" aria-label={m.scripts_signed()} />
									{:else}
										<CircleAlert
											class="size-3.5 text-error"
											aria-label={m.scripts_signature_invalid()}
										/>
									{/if}
									{s.sha256.slice(0, 12)}
								</span>
							</td>
							<td class="text-right">
								{#if data.permissions.command}
									<button
										type="button"
										class="btn btn-xs"
										disabled={!s.signed}
										onclick={() => runDlg?.open(s)}
									>
										<Play class="size-3.5" aria-hidden="true" />
										{m.scripts_run_on()}
									</button>
								{/if}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
		<p class="text-xs text-base-content/70">{m.scripts_signature_hint()}</p>
	{/if}
</div>

{#if data.permissions.command}
	<RunScriptDialog
		bind:this={runDlg}
		targets={data.targets}
		defaultSchoolId={data.defaultSchoolId}
	/>
{/if}
