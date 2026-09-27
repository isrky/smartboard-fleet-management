<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		title,
		subtitle,
		actions,
		children
	}: { title: string; subtitle?: string; actions?: Snippet; children?: Snippet } = $props();
</script>

<header class="flex flex-wrap items-end justify-between gap-3 border-b border-base-300 pb-3">
	<div class="min-w-0">
		<h1 class="text-xl font-semibold tracking-tight">{title}</h1>
		{#if subtitle}<p class="text-sm text-base-content/70">{subtitle}</p>{/if}
		{@render children?.()}
	</div>
	{#if actions}
		<div class="flex flex-wrap items-center gap-2">{@render actions()}</div>
	{/if}
</header>
