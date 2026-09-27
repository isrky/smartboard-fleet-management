<!--
  Tiny smartboard mark (16:9 screen + chalk tray) used beside a text label:
  lit screen = online, hatched screen = offline. Decorative; the label carries meaning.
-->
<script lang="ts">
	let { status }: { status: 'online' | 'offline' } = $props();
</script>

<span class="inline-flex shrink-0 flex-col items-center" aria-hidden="true">
	<span
		class={[
			'block h-3 w-5 rounded-[2px] border-[1.5px] border-base-content/70',
			status === 'online' && 'bg-success',
			status === 'offline' &&
				'bg-base-200 bg-[repeating-linear-gradient(135deg,transparent_0_2px,color-mix(in_oklch,var(--color-base-content)_45%,transparent)_2px_3px)]'
		]}
	></span>
	<span class="mt-px block h-0.5 w-3.5 rounded-b bg-base-content/40"></span>
</span>
