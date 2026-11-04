<script lang="ts">
	import { resolve } from '$app/paths';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import ScriptEditor from '$lib/components/software/ScriptEditor.svelte';
	import { m } from '$lib/paraglide/messages';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>{m.scripts_new_title()} · {m.app_name()}</title></svelte:head>

<div class="flex flex-col gap-4">
	<div class="breadcrumbs py-0 text-sm">
		<ul>
			<li><a href={resolve('/scripts')}>{m.nav_scripts()}</a></li>
			<li><span>{m.scripts_new_title()}</span></li>
		</ul>
	</div>
	<PageHeader title={m.scripts_new_title()} subtitle={m.scripts_new_subtitle()} />
	<ScriptEditor
		fingerprint={data.fingerprint}
		canEdit={data.permissions.manageScripts}
		schools={data.schools}
		initialSchoolId={data.defaultSchoolId}
		allowGlobal={data.allowGlobal}
	/>
</div>
