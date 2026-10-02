<script lang="ts">
	import {
		CircleX,
		KeyRound,
		Languages,
		Mail,
		Monitor,
		Moon,
		ShieldCheck,
		Sun
	} from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import Logo from '$lib/components/Logo.svelte';
	import { m } from '$lib/paraglide/messages';
	import { getLocale, setLocale } from '$lib/paraglide/runtime';
	import type { Theme } from '$lib/theme';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	let submitting = $state(false);
	let showPassword = $state(false);
	// Controlled inputs: without this, any reactive update (the show-password toggle or the
	// submitting flag) re-applies the one-way `value` and wipes what was typed.
	let email = $state('');
	let password = $state('');

	// Same language / theme controls as the app shell (top-right), so they are reachable before login.
	const themeCycle: Theme[] = ['system', 'tebesir', 'karatahta'];
	const themeLabel = {
		system: m.shell_theme_system,
		tebesir: m.shell_theme_light,
		karatahta: m.shell_theme_dark
	};
	let theme = $derived<Theme>(data.theme ?? 'system');

	function setCookie(name: string, value: string) {
		document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=31536000; samesite=lax`;
	}

	function cycleTheme() {
		theme = themeCycle[(themeCycle.indexOf(theme) + 1) % themeCycle.length];
		if (theme === 'system') {
			delete document.documentElement.dataset.theme;
			document.cookie = 'theme=; path=/; max-age=0; samesite=lax';
		} else {
			document.documentElement.dataset.theme = theme;
			setCookie('theme', theme);
		}
	}
</script>

<svelte:head><title>{m.login_title()} · {m.app_name()}</title></svelte:head>

<main class="grid min-h-dvh bg-base-200 lg:grid-cols-[1fr_minmax(0,28rem)]">
	<!-- language + theme, top-right, like the app shell -->
	<div class="fixed top-3 right-3 z-50 flex items-center gap-1">
		<button
			class="btn gap-1 btn-ghost font-mono uppercase btn-sm"
			aria-label={m.shell_language()}
			onclick={() => setLocale(getLocale() === 'tr' ? 'en' : 'tr')}
		>
			<Languages class="size-4" aria-hidden="true" />
			{getLocale() === 'tr' ? 'EN' : 'TR'}
		</button>

		<button
			type="button"
			class="btn btn-square btn-ghost btn-sm"
			aria-label={themeLabel[theme]()}
			title={themeLabel[theme]()}
			onclick={cycleTheme}
		>
			{#if theme === 'system'}
				<Monitor class="size-4" aria-hidden="true" />
			{:else if theme === 'tebesir'}
				<Sun class="size-4" aria-hidden="true" />
			{:else}
				<Moon class="size-4" aria-hidden="true" />
			{/if}
		</button>
	</div>
	<!-- Slate panel: the product's world, hidden on small screens -->
	<section
		class="relative hidden flex-col justify-between overflow-hidden bg-neutral p-10 text-neutral-content lg:flex"
		aria-hidden="true"
	>
		<div class="flex items-center gap-3 text-2xl font-semibold tracking-tight">
			<Logo class="h-12 w-14 shrink-0" />{m.app_name()}
		</div>
		<div class="grid max-w-md grid-cols-4 gap-3 opacity-90">
			{#each ['9-A', '9-B', '10-A', '10-B', '11-A', '11-B', 'Fizik Lab', 'Kütüphane'] as room, i (room)}
				<div class="flex flex-col gap-1">
					<div class="rounded-sm border-2 border-neutral-content/50 p-0.5">
						<div
							class={[
								'aspect-video rounded-[2px]',
								i === 3 || i === 6
									? 'bg-[repeating-linear-gradient(135deg,transparent_0_6px,color-mix(in_oklch,var(--color-neutral-content)_20%,transparent)_6px_8px)]'
									: i % 3 === 0
										? 'bg-primary'
										: 'bg-neutral-content/15'
							]}
						></div>
					</div>
					<div class="mx-auto h-1 w-3/4 rounded-b bg-neutral-content/30"></div>
					<div class="text-center font-mono text-xs text-neutral-content/70">{room}</div>
				</div>
			{/each}
		</div>
		<p class="max-w-sm text-lg text-neutral-content/80">{m.app_tagline()}</p>
	</section>

	<section class="flex items-center justify-center p-4 sm:p-8">
		<div class="w-full max-w-sm">
			<div class="mb-6 lg:hidden">
				<div class="flex items-center gap-2 text-2xl font-semibold tracking-tight">
					<Logo class="h-9 w-10 shrink-0" />{m.app_name()}
				</div>
				<p class="text-sm text-base-content/70">{m.app_tagline()}</p>
			</div>

			<h1 class="text-xl font-semibold">{m.login_title()}</h1>
			<p class="mb-4 text-sm text-base-content/70">{m.login_intro()}</p>

			{#if form?.error}
				<div role="alert" class="mb-4 alert alert-soft alert-error">
					<CircleX class="size-4" aria-hidden="true" />
					<span class="text-sm">
						{form.error === 'invalid' ? m.login_error_invalid() : m.login_error_generic()}
					</span>
				</div>
			{/if}

			<form
				method="POST"
				class="fieldset gap-1"
				use:enhance={() => {
					submitting = true;
					return async ({ update }) => {
						await update({ reset: false });
						submitting = false;
					};
				}}
			>
				<label class="label" for="login-email">{m.login_email()}</label>
				<label class="validator input w-full input-sm">
					<Mail class="size-4 opacity-60" aria-hidden="true" />
					<input
						id="login-email"
						name="email"
						type="email"
						autocomplete="username"
						placeholder="bt@ornekokul.k12.tr"
						bind:value={email}
						required
					/>
				</label>
				<p class="validator-hint hidden">{m.login_email_hint()}</p>

				<label class="label mt-2" for="login-password">{m.login_password()}</label>
				<label class="input w-full input-sm">
					<KeyRound class="size-4 opacity-60" aria-hidden="true" />
					<input
						id="login-password"
						name="password"
						type={showPassword ? 'text' : 'password'}
						autocomplete="current-password"
						bind:value={password}
						required
					/>
				</label>

				<label class="label mt-1 cursor-pointer gap-2">
					<input type="checkbox" class="checkbox checkbox-xs" bind:checked={showPassword} />
					{m.login_show_password()}
				</label>

				<button class="btn mt-3 w-full btn-primary btn-sm" disabled={submitting}>
					{#if submitting}
						<span class="loading loading-xs loading-spinner"></span>
						{m.login_submitting()}
					{:else}
						{m.login_submit()}
					{/if}
				</button>
			</form>

			<div class="divider my-4"></div>
			<ul class="flex flex-col gap-2 text-sm text-base-content/70">
				<li>{m.login_forgot()}</li>
				<li>{m.login_no_account()}</li>
				<li class="flex gap-2">
					<ShieldCheck class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
					{m.login_security_note()}
				</li>
			</ul>
		</div>
	</section>
</main>
