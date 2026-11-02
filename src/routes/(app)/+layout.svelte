<script lang="ts">
	import {
		Bell,
		CirclePlus,
		FileCode,
		History,
		Languages,
		LayoutDashboard,
		ListChecks,
		LogOut,
		Menu,
		MessageSquare,
		Monitor,
		Moon,
		Package,
		Presentation,
		Repeat,
		School,
		Settings,
		Sun
	} from '@lucide/svelte';
	import { onMount, type Component } from 'svelte';
	import { invalidate, invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { roleLabel, label } from '$lib/labels';
	import Logo from '$lib/components/Logo.svelte';
	import { m } from '$lib/paraglide/messages';
	import { getLocale, setLocale } from '$lib/paraglide/runtime';
	import { live } from '$lib/realtime.svelte';
	import type { Theme } from '$lib/theme';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	type NavItem = {
		href:
			| '/'
			| '/devices'
			| '/schools'
			| '/jobs'
			| '/automation'
			| '/software'
			| '/scripts'
			| '/alerts'
			| '/enrollment'
			| '/audit'
			| '/feedback'
			| '/settings';
		label: () => string;
		icon: Component;
		show?: boolean;
		badge?: number;
	};

	const sections = $derived<{ title: () => string; items: NavItem[] }[]>([
		{
			title: m.nav_section_fleet,
			items: [
				{ href: '/', label: m.nav_dashboard, icon: LayoutDashboard },
				{ href: '/devices', label: m.nav_devices, icon: Presentation },
				{ href: '/schools', label: m.nav_schools, icon: School }
			]
		},
		{
			title: m.nav_section_operations,
			items: [
				{ href: '/jobs', label: m.nav_jobs, icon: ListChecks },
				{ href: '/automation', label: m.nav_automation, icon: Repeat },
				{ href: '/software', label: m.nav_software, icon: Package },
				{ href: '/scripts', label: m.nav_scripts, icon: FileCode },
				{ href: '/alerts', label: m.nav_alerts, icon: Bell, badge: data.openAlerts }
			]
		},
		{
			title: m.nav_section_admin,
			items: [
				{
					href: '/enrollment',
					label: m.nav_enrollment,
					icon: CirclePlus,
					show: data.permissions.enroll
				},
				{ href: '/audit', label: m.nav_audit, icon: History, show: data.permissions.audit },
				{ href: '/feedback', label: m.nav_feedback, icon: MessageSquare },
				{ href: '/settings', label: m.nav_settings, icon: Settings }
			]
		}
	]);

	function isActive(href: string) {
		const path = page.url.pathname;
		return href === '/' ? path === '/' : path === href || path.startsWith(href + '/');
	}

	function setCookie(name: string, value: string) {
		document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=31536000; samesite=lax`;
	}

	function onSchoolChange(e: Event) {
		setCookie('school', (e.currentTarget as HTMLSelectElement).value);
		invalidateAll();
	}

	// Cycles system → light → dark; 'system' drops the override so the OS decides.
	const themeCycle: Theme[] = ['system', 'tebesir', 'karatahta'];
	const themeLabel = {
		system: m.shell_theme_system,
		tebesir: m.shell_theme_light,
		karatahta: m.shell_theme_dark
	};
	let theme = $derived<Theme>(data.theme);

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

	let drawerOpen = $state(false);
	$effect(() => {
		// Close the mobile drawer after navigating.
		void page.url.pathname;
		drawerOpen = false;
	});

	onMount(() => {
		live.connect();
		return () => live.disconnect();
	});

	// Keep the sidebar alert badge current on every page, not only on /alerts: alerts are opened
	// and resolved by the gateway, and acknowledged from the device page too.
	$effect(() => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const off = live.on((e) => {
			if (e.type !== 'alert') return;
			clearTimeout(timer);
			timer = setTimeout(() => invalidate('app:shell'), 800);
		});
		return () => {
			clearTimeout(timer);
			off();
		};
	});
</script>

<div class="drawer min-h-dvh bg-base-100 lg:drawer-open">
	<input id="app-drawer" type="checkbox" class="drawer-toggle" bind:checked={drawerOpen} />

	<div class="drawer-content flex min-w-0 flex-col">
		<nav
			class="navbar sticky top-0 z-20 min-h-12 gap-2 border-b border-base-300 bg-base-100 px-2 py-1 sm:px-4"
		>
			<label
				for="app-drawer"
				class="btn btn-square btn-ghost drawer-button btn-sm lg:hidden"
				aria-label={m.shell_open_menu()}
			>
				<Menu class="size-5" aria-hidden="true" />
			</label>

			<label class="flex min-w-0 flex-1 items-center gap-2">
				<span class="sr-only sm:not-sr-only sm:text-sm sm:text-base-content/70"
					>{m.shell_school_filter()}</span
				>
				<select
					class="select w-full max-w-64 select-sm"
					value={data.selectedSchoolId ?? ''}
					onchange={onSchoolChange}
				>
					<option value="">{m.shell_all_schools()}</option>
					{#each data.schools as s (s.id)}
						<option value={s.id}>{s.name}</option>
					{/each}
				</select>
			</label>

			<div class="flex items-center gap-1">
				<span
					class="hidden items-center gap-1.5 px-2 text-xs sm:inline-flex"
					role="status"
					title={live.state === 'lost' ? m.shell_live_lost() : undefined}
				>
					{#if live.state === 'live'}
						<span class="inline-grid *:[grid-area:1/1]" aria-hidden="true">
							<span class="status animate-ping status-success motion-reduce:animate-none"></span>
							<span class="status status-success"></span>
						</span>
						{m.shell_live()}
					{:else if live.state === 'connecting'}
						<span class="status status-warning" aria-hidden="true"></span>
						{m.shell_live_connecting()}
					{:else}
						<span class="status status-error" aria-hidden="true"></span>
						{m.shell_live_lost()}
					{/if}
				</span>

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
		</nav>

		<main class="mx-auto w-full max-w-[100rem] flex-1 p-3 sm:p-5">
			{@render children()}
		</main>
	</div>

	<div class="drawer-side z-30">
		<label for="app-drawer" aria-label={m.shell_close_menu()} class="drawer-overlay"></label>
		<aside class="flex min-h-full w-60 flex-col border-r border-base-300 bg-base-200">
			<a href={resolve('/')} class="flex items-center gap-2 px-4 pt-4 pb-2">
				<Logo class="h-7 w-8 shrink-0" />
				<span class="text-lg font-semibold tracking-tight">{m.app_name()}</span>
			</a>

			<ul class="menu w-full grow gap-1">
				{#each sections as section (section.title)}
					<li class="menu-title">{section.title()}</li>
					{#each section.items.filter((i) => i.show !== false) as item (item.href)}
						<li>
							<a
								href={resolve(item.href)}
								class={{ 'menu-active bg-primary! text-primary-content!': isActive(item.href) }}
								aria-current={isActive(item.href) ? 'page' : undefined}
							>
								<item.icon class="size-4" aria-hidden="true" />
								{item.label()}
								{#if item.badge}
									<span class="badge font-mono badge-xs tabular-nums badge-error">{item.badge}</span
									>
								{/if}
							</a>
						</li>
					{/each}
				{/each}
			</ul>

			<div class="border-t border-base-300 p-3 text-sm">
				<div class="truncate font-medium">{data.user.name}</div>
				<div class="truncate text-xs text-base-content/70">{data.user.email}</div>
				<div class="mt-1 flex items-center justify-between gap-2">
					<span class="badge badge-ghost badge-sm">{label(roleLabel, data.user.role)}</span>
					<form method="POST" action="/logout">
						<button class="btn btn-ghost btn-xs">
							<LogOut class="size-3.5" aria-hidden="true" />
							{m.shell_sign_out()}
						</button>
					</form>
				</div>
			</div>
		</aside>
	</div>
</div>
