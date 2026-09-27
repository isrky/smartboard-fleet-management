<!-- Collapsed JSON viewer for an audit entry's details. -->
<script lang="ts">
	import { m } from '$lib/paraglide/messages';

	let { details }: { details: Record<string, unknown> | null } = $props();

	const keys = $derived(details ? Object.keys(details) : []);
	const preview = $derived(keys.slice(0, 3).join(', '));
</script>

{#if details && keys.length}
	<details class="collapse-arrow collapse min-w-56 rounded-box border border-base-300 bg-base-100">
		<summary class="collapse-title min-h-0 py-1.5 ps-2.5 pe-8 text-xs">
			<span class="font-mono tabular-nums">{m.audit_details_fields({ count: keys.length })}</span>
			<span class="text-base-content/60"> · {preview}{keys.length > 3 ? '…' : ''}</span>
		</summary>
		<div class="collapse-content px-2.5 text-xs">
			<pre
				class="max-h-72 max-w-md overflow-auto font-mono break-all whitespace-pre-wrap">{JSON.stringify(
					details,
					null,
					2
				)}</pre>
		</div>
	</details>
{:else}
	<span class="text-base-content/50">{m.audit_no_details()}</span>
{/if}
