<script lang="ts">
	import { m } from '$lib/paraglide/messages';
	import { live } from '$lib/realtime.svelte';

	let {
		deviceId,
		status,
		size = 'sm'
	}: { deviceId: string; status: 'online' | 'offline'; size?: 'sm' | 'md' } = $props();

	const current = $derived(live.statusOf(deviceId, status));
</script>

<span class="inline-flex items-center gap-1.5 whitespace-nowrap" class:text-sm={size === 'md'}>
	{#if current === 'online'}
		<span class="status status-success" aria-hidden="true"></span>
		<span>{m.status_online()}</span>
	{:else}
		<span class="status status-neutral opacity-60" aria-hidden="true"></span>
		<span class="text-base-content/70">{m.status_offline()}</span>
	{/if}
</span>
