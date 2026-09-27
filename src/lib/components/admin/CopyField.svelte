<!--
  Monospace value with a copy button. `multiline` renders a terminal-style block (mockup-code).
-->
<script lang="ts">
	import { Check, Copy } from '@lucide/svelte';
	import { m } from '$lib/paraglide/messages';
	import { toasts } from '$lib/toast.svelte';

	let {
		value,
		label,
		multiline = false,
		prefix = '$'
	}: { value: string; label: string; multiline?: boolean; prefix?: string } = $props();

	let copied = $state(false);
	let timer: ReturnType<typeof setTimeout> | undefined;

	async function copy() {
		try {
			await navigator.clipboard.writeText(value);
			copied = true;
			clearTimeout(timer);
			timer = setTimeout(() => (copied = false), 2000);
		} catch {
			toasts.push('error', m.settings_copy_failed());
		}
	}
</script>

{#if multiline}
	<div class="relative">
		<div class="mockup-code w-full pr-24 text-xs">
			<pre data-prefix={prefix} class="break-all whitespace-pre-wrap"><code>{value}</code></pre>
		</div>
		<button
			type="button"
			class="btn absolute top-2 right-2 btn-xs"
			onclick={copy}
			aria-label="{m.settings_copy()}: {label}"
		>
			{#if copied}<Check class="size-3.5" aria-hidden="true" />{m.settings_copied()}{:else}<Copy
					class="size-3.5"
					aria-hidden="true"
				/>{m.settings_copy()}{/if}
		</button>
	</div>
{:else}
	<div class="join w-full">
		<input
			class="input join-item w-full font-mono text-xs input-sm"
			readonly
			{value}
			aria-label={label}
			onfocus={(e) => e.currentTarget.select()}
		/>
		<button
			type="button"
			class="btn join-item btn-sm"
			onclick={copy}
			aria-label="{m.settings_copy()}: {label}"
		>
			{#if copied}<Check class="size-4" aria-hidden="true" />{m.settings_copied()}{:else}<Copy
					class="size-4"
					aria-hidden="true"
				/>{m.settings_copy()}{/if}
		</button>
	</div>
{/if}
<span class="sr-only" aria-live="polite">{copied ? m.settings_copied() : ''}</span>
