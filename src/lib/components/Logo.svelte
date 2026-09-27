<script lang="ts">
	// Hand-drawn chalkboard mark. Colours are fixed on purpose: the board stays green in both themes.
	let { class: className = 'h-7 w-8', title }: { class?: string; title?: string } = $props();
</script>

<svg
	xmlns="http://www.w3.org/2000/svg"
	viewBox="0 0 64 56"
	class={className}
	role={title ? 'img' : undefined}
	aria-hidden={title ? undefined : 'true'}
	fill="none"
	stroke-linecap="round"
	stroke-linejoin="round"
>
	{#if title}<title>{title}</title>{/if}
	<!-- wooden frame -->
	<path
		d="M4.5 3.8C20 2.6 44 3.4 60.2 3.1C61 15 60.6 30 60.8 44.2C44 45 20 44.6 3.4 44.8C3 30 3.6 15 4.5 3.8Z"
		fill="#8a5a2b"
		stroke="#4a2e14"
		stroke-width="2"
	/>
	<!-- board -->
	<path
		d="M8.6 8.4C22 7.6 42 8.2 55.6 7.9C56 18 55.7 29 56 39.4C42 39.9 22 39.5 8.2 39.8C8.4 29 8 18 8.6 8.4Z"
		fill="#2f6b45"
		stroke="#23513a"
		stroke-width="1.2"
	/>
	<!-- erased smudge -->
	<path
		d="M14 30C22 26.5 34 30.5 47 27.5C49 31.5 41 35 30 34.5C21 34.3 14.5 33.5 14 30Z"
		fill="#3d7f55"
		opacity="0.6"
	/>
	<!-- chalk writing -->
	<g stroke="#f4f1e6">
		<path d="M15.5 14.5C19 13.8 24 14.2 27.8 13.6" stroke-width="2.4" />
		<path d="M21.4 14.4C21.1 19 21.8 24 21.2 29.2" stroke-width="2.2" />
		<path d="M31 18.5c2.5-2.6 4.6 2.6 7 0s4.6 2.4 7-.2 4 2.2 5.6.4" stroke-width="1.8" />
		<path d="M31.2 25.6C36 24.8 43 25.4 49.2 24.5" stroke-width="1.6" opacity="0.85" />
	</g>
	<!-- chalk tray and stick -->
	<path
		d="M2.6 45.6C22 44.8 42 45.4 61.6 45C61.9 46.6 61.7 48 61.3 49.6C42 50.2 22 49.6 3 50.2C2.6 48.6 2.4 47 2.6 45.6Z"
		fill="#8a5a2b"
		stroke="#4a2e14"
		stroke-width="1.8"
	/>
	<path d="M41 44.6L50.6 43.8" stroke="#f4f1e6" stroke-width="2.6" />
</svg>
