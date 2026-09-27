<!-- Labeled input with server-side error text and an optional hint (used inside fieldsets). -->
<script lang="ts">
	import type { HTMLInputAttributes } from 'svelte/elements';
	import { errorText } from './model';

	let {
		id,
		name,
		label,
		value = '',
		error,
		hint,
		optional = false,
		optionalText,
		mono = false,
		...rest
	}: {
		id: string;
		name: string;
		label: string;
		value?: string | number | null;
		error?: string;
		hint?: string;
		optional?: boolean;
		optionalText?: string;
		mono?: boolean;
	} & Omit<HTMLInputAttributes, 'id' | 'name' | 'value' | 'class'> = $props();

	const message = $derived(errorText(error));
</script>

<div class="flex flex-col gap-1">
	<label class="label justify-between text-xs" for={id}>
		<span class="text-base-content">{label}</span>
		{#if optional && optionalText}<span>{optionalText}</span>{/if}
	</label>
	<input
		{id}
		{name}
		value={value ?? ''}
		class={[
			'validator input w-full input-sm',
			mono && 'font-mono tabular-nums',
			message && 'input-error'
		]}
		aria-label={label}
		aria-invalid={message ? 'true' : undefined}
		aria-describedby={message || hint ? `${id}-help` : undefined}
		{...rest}
	/>
	{#if message}
		<p id="{id}-help" class="text-xs text-error">{message}</p>
	{:else if hint}
		<p id="{id}-help" class="label text-xs">{hint}</p>
	{/if}
</div>
