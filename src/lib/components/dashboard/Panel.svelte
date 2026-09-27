<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		id,
		title,
		description,
		meta,
		children,
		class: className = ''
	}: {
		id: string;
		title: string;
		description?: string;
		meta?: Snippet;
		children: Snippet;
		class?: string;
	} = $props();
</script>

<section class={['card min-w-0 bg-base-100 card-sm card-border', className]} aria-labelledby={id}>
	<header
		class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-base-300 px-3 py-2"
	>
		<div class="min-w-0">
			<h2 {id} class="text-sm font-semibold">{title}</h2>
			{#if description}<p class="text-xs text-base-content/70">{description}</p>{/if}
		</div>
		{#if meta}<div class="flex items-center gap-2 text-xs">{@render meta()}</div>{/if}
	</header>
	<div class="min-w-0">
		{@render children()}
	</div>
</section>
