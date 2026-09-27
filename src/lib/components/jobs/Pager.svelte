<!-- Prev / "page x of y" / next, keeping every other query parameter of the current URL. -->
<script lang="ts">
	import { ChevronLeft, ChevronRight } from '@lucide/svelte';
	import { page as pageState } from '$app/state';
	import { m } from '$lib/paraglide/messages';
	import { withQuery } from './links';

	let { page, pageSize, total }: { page: number; pageSize: number; total: number } = $props();

	const pages = $derived(Math.max(1, Math.ceil(total / pageSize)));

	function href(p: number) {
		const query = Object.fromEntries(pageState.url.searchParams);
		return withQuery(pageState.url.pathname, { ...query, page: p > 1 ? p : null });
	}
</script>

{#if pages > 1}
	<nav class="join" aria-label={m.common_page_of({ page, pages })}>
		{#if page > 1}
			<a class="btn join-item btn-sm" href={href(page - 1)} data-sveltekit-noscroll>
				<ChevronLeft class="size-4" aria-hidden="true" />
				{m.common_previous()}
			</a>
		{:else}
			<button type="button" class="btn join-item btn-sm" disabled>
				<ChevronLeft class="size-4" aria-hidden="true" />
				{m.common_previous()}
			</button>
		{/if}
		<span
			class="btn pointer-events-none join-item font-mono tabular-nums btn-sm"
			aria-current="page"
		>
			{m.common_page_of({ page, pages })}
		</span>
		{#if page < pages}
			<a class="btn join-item btn-sm" href={href(page + 1)} data-sveltekit-noscroll>
				{m.common_next()}
				<ChevronRight class="size-4" aria-hidden="true" />
			</a>
		{:else}
			<button type="button" class="btn join-item btn-sm" disabled>
				{m.common_next()}
				<ChevronRight class="size-4" aria-hidden="true" />
			</button>
		{/if}
	</nav>
{/if}
