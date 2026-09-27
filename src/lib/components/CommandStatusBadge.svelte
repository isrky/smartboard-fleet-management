<script lang="ts">
	import { Ban, CircleCheck, CircleX, Clock, Hourglass, LoaderCircle, Send } from '@lucide/svelte';
	import { commandStatusLabel, label } from '$lib/labels';

	let { status, progress = null }: { status: string; progress?: number | null } = $props();
</script>

<span class="badge gap-1 badge-ghost badge-sm whitespace-nowrap">
	{#if status === 'succeeded'}
		<CircleCheck class="size-3.5 text-success" aria-hidden="true" />
	{:else if status === 'failed'}
		<CircleX class="size-3.5 text-error" aria-hidden="true" />
	{:else if status === 'acked'}
		<LoaderCircle class="size-3.5 animate-spin text-info" aria-hidden="true" />
	{:else if status === 'sent'}
		<Send class="size-3.5" aria-hidden="true" />
	{:else if status === 'expired'}
		<Hourglass class="size-3.5 text-warning" aria-hidden="true" />
	{:else if status === 'cancelled'}
		<Ban class="size-3.5" aria-hidden="true" />
	{:else}
		<Clock class="size-3.5" aria-hidden="true" />
	{/if}
	{label(commandStatusLabel, status)}
	{#if status === 'acked' && progress != null}
		<span class="font-mono tabular-nums">{progress}%</span>
	{/if}
</span>
