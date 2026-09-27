<script lang="ts">
	import { Ban, CircleCheck, LoaderCircle, TriangleAlert } from '@lucide/svelte';
	import { jobStatusLabel } from './labels';
	import type { JobStatus } from './status';

	let { status }: { status: JobStatus } = $props();
</script>

<span
	class={[
		'badge gap-1 badge-sm whitespace-nowrap',
		status === 'failures' ? 'badge-soft badge-warning' : 'badge-ghost'
	]}
>
	{#if status === 'running'}
		<LoaderCircle
			class="size-3.5 animate-spin text-info motion-reduce:animate-none"
			aria-hidden="true"
		/>
	{:else if status === 'completed'}
		<CircleCheck class="size-3.5 text-success" aria-hidden="true" />
	{:else if status === 'failures'}
		<TriangleAlert class="size-3.5" aria-hidden="true" />
	{:else}
		<Ban class="size-3.5" aria-hidden="true" />
	{/if}
	{jobStatusLabel[status]()}
</span>
