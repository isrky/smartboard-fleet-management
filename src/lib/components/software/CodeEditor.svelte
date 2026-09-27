<!-- Plain monospace textarea with a line-number gutter kept in sync with scrolling. -->
<script lang="ts">
	let {
		id,
		name,
		value = $bindable(''),
		readonly = false,
		label,
		rows = 24
	}: {
		id: string;
		name: string;
		value?: string;
		readonly?: boolean;
		/** Accessible name of the editor. */
		label: string;
		rows?: number;
	} = $props();

	let gutter = $state<HTMLDivElement>();
	const lineCount = $derived(Math.max(1, value.split('\n').length));

	function sync(e: Event) {
		if (gutter) gutter.scrollTop = (e.currentTarget as HTMLTextAreaElement).scrollTop;
	}
</script>

<div
	class="flex overflow-hidden rounded-box border border-base-300 bg-base-100 focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-primary"
>
	<div
		bind:this={gutter}
		class="shrink-0 overflow-hidden border-e border-base-300 bg-base-200 py-2 ps-2 pe-2 text-right font-mono text-xs leading-5 text-base-content/50 tabular-nums"
		aria-hidden="true"
	>
		{#each { length: lineCount }, i (i)}
			<div>{i + 1}</div>
		{/each}
	</div>
	<textarea
		{id}
		{name}
		{rows}
		{readonly}
		aria-label={label}
		class="textarea min-h-80 w-full grow resize-y rounded-none border-0 bg-transparent px-3 py-2 font-mono text-xs leading-5 whitespace-pre focus:outline-none"
		wrap="off"
		spellcheck="false"
		autocomplete="off"
		autocapitalize="off"
		bind:value
		onscroll={sync}></textarea>
</div>
