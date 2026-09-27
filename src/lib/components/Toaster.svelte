<script lang="ts">
	import { CircleCheck, CircleX, Info, X } from '@lucide/svelte';
	import { m } from '$lib/paraglide/messages';
	import { toasts } from '$lib/toast.svelte';
</script>

<div class="toast toast-end toast-bottom z-50" aria-live="polite">
	{#each toasts.items as t (t.id)}
		<div
			role={t.kind === 'error' ? 'alert' : 'status'}
			class={[
				'alert max-w-sm alert-soft',
				t.kind === 'success' && 'alert-success',
				t.kind === 'error' && 'alert-error',
				t.kind === 'info' && 'alert-info'
			]}
		>
			{#if t.kind === 'success'}
				<CircleCheck class="size-4" aria-hidden="true" />
			{:else if t.kind === 'error'}
				<CircleX class="size-4" aria-hidden="true" />
			{:else}
				<Info class="size-4" aria-hidden="true" />
			{/if}
			<span class="text-sm">{t.text}</span>
			<button
				class="btn btn-square btn-ghost btn-xs"
				aria-label={m.common_close()}
				onclick={() => toasts.dismiss(t.id)}
			>
				<X class="size-3.5" aria-hidden="true" />
			</button>
		</div>
	{/each}
</div>
