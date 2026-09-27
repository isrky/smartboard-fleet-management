<!-- The one dense status strip every working page opens with: icon + label + mono count, split by 1px rules. -->
<script lang="ts">
	import type { CountItem } from './model';

	let { items, label }: { items: CountItem[]; label: string } = $props();
</script>

<section aria-label={label}>
	<dl
		class="grid grid-cols-2 gap-px overflow-hidden rounded-box border border-base-300 bg-base-300 sm:grid-cols-3 xl:grid-cols-6"
	>
		{#each items as item (item.label)}
			<div class="flex min-w-0 flex-col gap-0.5 bg-base-100 px-3 py-2">
				<dt class="flex items-center gap-1.5 text-xs text-base-content/70">
					<item.icon
						class={[
							'size-3.5 shrink-0',
							item.tone === 'success' && 'text-success',
							item.tone === 'warning' && 'text-warning',
							item.tone === 'error' && 'text-error',
							item.tone === 'primary' && 'text-primary'
						]}
						aria-hidden="true"
					/>
					<span class="truncate">{item.label}</span>
				</dt>
				<dd class="flex items-baseline gap-1.5">
					<span
						class={[
							'font-mono text-xl font-semibold tabular-nums',
							item.tone === 'muted' && 'text-base-content/60',
							item.tone === 'error' && item.value > 0 && 'text-error'
						]}>{item.value}</span
					>
					{#if item.detail}<span class="truncate text-xs text-base-content/60">{item.detail}</span
						>{/if}
				</dd>
			</div>
		{/each}
	</dl>
</section>
