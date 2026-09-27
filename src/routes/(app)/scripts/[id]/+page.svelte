<script lang="ts">
	import { resolve } from '$app/paths';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import RunScriptDialog from '$lib/components/software/RunScriptDialog.svelte';
	import ScriptEditor from '$lib/components/software/ScriptEditor.svelte';
	import { m } from '$lib/paraglide/messages';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	let runDlg = $state<ReturnType<typeof RunScriptDialog>>();
</script>

<svelte:head><title>{data.script.name} · {m.nav_scripts()} · {m.app_name()}</title></svelte:head>

<div class="flex flex-col gap-4">
	<div class="breadcrumbs py-0 text-sm">
		<ul>
			<li><a href={resolve('/scripts')}>{m.nav_scripts()}</a></li>
			<li><span>{data.script.name}</span></li>
		</ul>
	</div>
	<PageHeader title={data.script.name} subtitle={data.script.description ?? undefined}>
		<p class="pt-1 font-mono text-xs text-base-content/70 tabular-nums">
			{data.script.interpreter} · v{data.script.version} · {m.scripts_timeout_short({
				sec: data.script.timeoutSec
			})} ·
			{data.script.sha256.slice(0, 12)}
		</p>
	</PageHeader>

	{#key data.script.version}
		<ScriptEditor
			script={data.script}
			fingerprint={data.fingerprint}
			canEdit={data.permissions.manageScripts}
			onrun={data.permissions.command ? () => runDlg?.open(data.script) : undefined}
		/>
	{/key}
</div>

{#if data.permissions.command}
	<RunScriptDialog
		bind:this={runDlg}
		targets={data.targets}
		defaultSchoolId={data.defaultSchoolId}
	/>
{/if}
