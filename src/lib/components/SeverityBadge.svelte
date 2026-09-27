<script lang="ts">
	import { CircleAlert, Info, TriangleAlert } from '@lucide/svelte';
	import { label, severityLabel } from '$lib/labels';

	let { severity }: { severity: string } = $props();
</script>

<span
	class={[
		'badge gap-1 badge-soft badge-sm whitespace-nowrap',
		severity === 'critical' && 'badge-error',
		severity === 'warning' && 'badge-warning',
		severity === 'info' && 'badge-info'
	]}
>
	{#if severity === 'critical'}
		<CircleAlert class="size-3.5" aria-hidden="true" />
	{:else if severity === 'warning'}
		<TriangleAlert class="size-3.5" aria-hidden="true" />
	{:else}
		<Info class="size-3.5" aria-hidden="true" />
	{/if}
	{label(severityLabel, severity)}
</span>
