<script lang="ts">
	import './layout.css';
	import favicon from '$lib/assets/favicon.svg';
	import Toaster from '$lib/components/Toaster.svelte';
	import {
		experimentalEnabled,
		setExperimental,
		toggleExperimental
	} from '$lib/experimental.svelte';
	import { onThemeChange } from '$lib/theme';
	import { onMount } from 'svelte';

	let { children } = $props();

	// Hidden experimental mode: 4 → r → . → f → Enter (the dot is optional). It toggles
	// darker gray surfaces, but only while the effective theme is dark; light mode is untouched.
	const EXPERIMENTAL_CODES = [
		['4', 'r', '.', 'f', 'Enter'],
		['4', 'r', 'f', 'Enter']
	] as const;
	const CODE_LENGTH = 5;
	let typed: string[] = [];

	onMount(() => {
		const isDark = () => {
			const explicit = document.documentElement.dataset.theme;
			if (explicit) return explicit === 'karatahta';
			return matchMedia('(prefers-color-scheme: dark)').matches;
		};
		const apply = () => {
			document.documentElement.toggleAttribute(
				'data-experimental',
				experimentalEnabled() && isDark()
			);
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.repeat || event.isComposing) return;
			if (event.ctrlKey || event.metaKey || event.altKey) return;
			const target = event.target as HTMLElement | null;
			if (
				target?.isContentEditable ||
				target?.tagName === 'INPUT' ||
				target?.tagName === 'TEXTAREA' ||
				target?.tagName === 'SELECT'
			)
				return;

			const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
			typed = [...typed, key].slice(-CODE_LENGTH);
			const matched = EXPERIMENTAL_CODES.some((code) =>
				code.every((expected, i) => typed[typed.length - code.length + i] === expected)
			);
			if (!matched) return;
			toggleExperimental();
			typed = [];
			apply();
		};

		window.addEventListener('keydown', onKeyDown);
		const stopTheme = onThemeChange(apply);
		apply();
		return () => {
			window.removeEventListener('keydown', onKeyDown);
			stopTheme();
			setExperimental(false);
			document.documentElement.removeAttribute('data-experimental');
		};
	});
</script>

<svelte:head><link rel="icon" href={favicon} /></svelte:head>
{@render children()}
<Toaster />
