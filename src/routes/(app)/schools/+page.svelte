<script lang="ts">
	import {
		Bell,
		Building2,
		CircleOff,
		Pencil,
		Phone,
		Plus,
		Presentation,
		Search,
		School,
		Trash2,
		Wifi,
		X,
		ArrowDownToLine
	} from '@lucide/svelte';
	import { tick } from 'svelte';
	import { invalidate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import ActionDialog from '$lib/components/schools/ActionDialog.svelte';
	import BoardGlyphs from '$lib/components/schools/BoardGlyphs.svelte';
	import CountStrip from '$lib/components/schools/CountStrip.svelte';
	import SchoolFormDialog from '$lib/components/schools/SchoolFormDialog.svelte';
	import type { CountItem, SchoolFields } from '$lib/components/schools/model';
	import { m } from '$lib/paraglide/messages';
	import { live } from '$lib/realtime.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	type Row = (typeof data.schools)[number];

	let query = $derived(data.q);

	const totals = $derived(
		data.schools.reduce(
			(acc, s) => ({
				boards: acc.boards + s.boards,
				online: acc.online + s.online,
				alerts: acc.alerts + s.alerts,
				updates: acc.updates + s.updates,
				rooms: acc.rooms + s.rooms
			}),
			{ boards: 0, online: 0, alerts: 0, updates: 0, rooms: 0 }
		)
	);

	const strip = $derived<CountItem[]>([
		{ label: m.schools_count_schools(), value: data.schools.length, icon: School },
		{ label: m.schools_count_rooms(), value: totals.rooms, icon: Building2 },
		{ label: m.schools_count_boards(), value: totals.boards, icon: Presentation },
		{ label: m.status_online(), value: totals.online, icon: Wifi, tone: 'success' },
		{
			label: m.status_offline(),
			value: totals.boards - totals.online,
			icon: CircleOff,
			tone: 'muted'
		},
		{ label: m.schools_count_alerts(), value: totals.alerts, icon: Bell, tone: 'error' }
	]);

	// Dialog targets
	let createDialog = $state<ReturnType<typeof SchoolFormDialog>>();
	let editDialog = $state<ReturnType<typeof SchoolFormDialog>>();
	let deleteDialog = $state<ReturnType<typeof ActionDialog>>();
	let editing = $state<Row | null>(null);
	let deleting = $state<Row | null>(null);

	const editFields = $derived<SchoolFields | null>(
		editing
			? {
					name: editing.name,
					code: editing.code,
					city: editing.city,
					district: editing.district,
					address: editing.address,
					contactName: editing.contactName,
					contactPhone: editing.contactPhone
				}
			: null
	);

	async function openEdit(row: Row) {
		editing = row;
		await tick();
		editDialog?.open();
	}

	async function openDelete(row: Row) {
		deleting = row;
		await tick();
		deleteDialog?.open();
	}

	// Aggregates: refresh (debounced) when boards in listed schools change state.
	$effect(() => {
		const visible = new Set(data.schools.map((s) => s.id));
		let timer: ReturnType<typeof setTimeout> | undefined;
		const off = live.on((e) => {
			if (!('schoolId' in e) || !visible.has(e.schoolId)) return;
			if (e.type !== 'device.status' && e.type !== 'alert' && e.type !== 'device.inventory') return;
			clearTimeout(timer);
			timer = setTimeout(() => invalidate('app:schools'), 3000);
		});
		return () => {
			off();
			clearTimeout(timer);
		};
	});

	function place(s: Row) {
		return [s.district, s.city].filter(Boolean).join(' / ');
	}
</script>

<svelte:head><title>{m.nav_schools()} · {m.app_name()}</title></svelte:head>

<div class="flex flex-col gap-4">
	<PageHeader title={m.nav_schools()} subtitle={m.schools_list_subtitle()}>
		{#snippet actions()}
			{#if data.permissions.manageUsers}
				<button class="btn btn-primary btn-sm" onclick={() => createDialog?.open()}>
					<Plus class="size-4" aria-hidden="true" />
					{m.schools_create()}
				</button>
			{/if}
		{/snippet}
	</PageHeader>

	<CountStrip label={m.schools_strip_label()} items={strip} />

	<section class="flex flex-col gap-2" aria-labelledby="schools-table-title">
		<div class="flex flex-wrap items-center justify-between gap-2">
			<h2 id="schools-table-title" class="text-sm font-semibold">
				{m.schools_table_title()}
				<span class="font-mono font-normal text-base-content/60 tabular-nums" aria-live="polite">
					{data.q
						? m.schools_result_count_filtered({
								count: data.schools.length,
								total: data.totalSchools
							})
						: m.schools_result_count({ count: data.schools.length })}
				</span>
			</h2>
			<form
				role="search"
				class="join"
				action={resolve('/schools')}
				method="GET"
				data-sveltekit-keepfocus
				data-sveltekit-noscroll
				data-sveltekit-replacestate
			>
				<label class="input join-item w-64 max-w-full input-sm">
					<Search class="size-4 opacity-60" aria-hidden="true" />
					<span class="sr-only">{m.common_search()}</span>
					<input
						type="search"
						name="q"
						bind:value={query}
						placeholder={m.schools_search_placeholder()}
						autocomplete="off"
					/>
				</label>
				<button class="btn join-item btn-sm" type="submit">{m.common_search()}</button>
			</form>
		</div>

		{#if data.q}
			<div class="flex flex-wrap items-center gap-2 text-sm">
				<span class="text-base-content/70">{m.schools_active_filter()}</span>
				<span class="badge gap-1 badge-ghost font-mono badge-sm">
					“{data.q}”
				</span>
				<a class="btn btn-ghost btn-xs" href={resolve('/schools')} data-sveltekit-keepfocus>
					<X class="size-3.5" aria-hidden="true" />
					{m.common_clear_filters()}
				</a>
			</div>
		{/if}

		{#if data.schools.length === 0}
			<div
				class="flex flex-col items-start gap-2 rounded-box border border-dashed border-base-300 p-6"
			>
				{#if data.q}
					<p class="font-medium">{m.schools_empty_search_title({ q: data.q })}</p>
					<p class="text-sm text-base-content/70">{m.schools_empty_search_body()}</p>
					<a class="btn btn-sm" href={resolve('/schools')}>{m.common_clear_filters()}</a>
				{:else}
					<p class="font-medium">{m.schools_empty_title()}</p>
					<p class="text-sm text-base-content/70">
						{data.permissions.manageUsers ? m.schools_empty_body_admin() : m.schools_empty_body()}
					</p>
					{#if data.permissions.manageUsers}
						<button class="btn btn-primary btn-sm" onclick={() => createDialog?.open()}>
							<Plus class="size-4" aria-hidden="true" />
							{m.schools_create()}
						</button>
					{/if}
				{/if}
			</div>
		{:else}
			<div class="max-w-full overflow-x-auto rounded-box border border-base-300">
				<table class="table table-sm">
					<thead>
						<tr>
							<th scope="col">{m.schools_col_school()}</th>
							<th scope="col" class="max-md:hidden">{m.schools_col_place()}</th>
							<th scope="col">{m.schools_col_boards()}</th>
							<th scope="col" class="text-end">{m.schools_col_alerts()}</th>
							<th scope="col" class="text-end max-sm:hidden">{m.schools_col_updates()}</th>
							<th scope="col" class="max-lg:hidden">{m.schools_col_contact()}</th>
							<th scope="col" class="text-end"><span class="sr-only">{m.common_actions()}</span></th
							>
						</tr>
					</thead>
					<tbody>
						{#each data.schools as s (s.id)}
							<tr class="hover:bg-base-200">
								<td class="min-w-48">
									<a href={resolve(`/schools/${s.id}`)} class="link font-medium link-hover"
										>{s.name}</a
									>
									<div class="flex flex-wrap gap-x-2 text-xs text-base-content/60">
										<span class="font-mono tabular-nums" title={m.schools_field_code()}>
											{s.code ? m.schools_code_prefix({ code: s.code }) : m.schools_code_missing()}
										</span>
										<span class="font-mono tabular-nums">{m.schools_rooms_n({ n: s.rooms })}</span>
										<span class="md:hidden">{place(s)}</span>
									</div>
								</td>
								<td class="max-md:hidden">{place(s) || '—'}</td>
								<td><BoardGlyphs online={s.online} total={s.boards} /></td>
								<td class="text-end">
									{#if s.alerts > 0}
										<span class="badge gap-1 font-mono badge-sm tabular-nums badge-error">
											<Bell class="size-3" aria-hidden="true" />{s.alerts}
											<span class="sr-only">{m.schools_alerts_open_sr({ n: s.alerts })}</span>
										</span>
									{:else}
										<span class="font-mono text-base-content/50 tabular-nums">0</span>
									{/if}
								</td>
								<td class="text-end max-sm:hidden">
									{#if s.updates > 0}
										<span class="inline-flex items-center gap-1 font-mono tabular-nums">
											<ArrowDownToLine
												class="size-3.5 text-warning"
												aria-hidden="true"
											/>{s.updates}
											<span class="sr-only">{m.schools_updates_sr({ n: s.updates })}</span>
										</span>
									{:else}
										<span class="font-mono text-base-content/50 tabular-nums">0</span>
									{/if}
								</td>
								<td class="max-lg:hidden">
									{#if s.contactName || s.contactPhone}
										<div class="text-sm">{s.contactName ?? '—'}</div>
										{#if s.contactPhone}
											<a
												class="inline-flex link items-center gap-1 font-mono text-xs tabular-nums link-hover"
												href="tel:{s.contactPhone.replace(/[^+0-9]/g, '')}"
											>
												<Phone class="size-3" aria-hidden="true" />{s.contactPhone}
											</a>
										{/if}
									{:else}
										<span class="text-xs text-base-content/50">{m.schools_contact_missing()}</span>
									{/if}
								</td>
								<td class="text-end whitespace-nowrap">
									<a href={resolve(`/schools/${s.id}`)} class="btn btn-xs"
										>{m.schools_open_building()}</a
									>
									{#if data.permissions.manageSchool}
										<button
											class="btn btn-square btn-ghost btn-xs"
											aria-label={m.schools_edit_named({ name: s.name })}
											title={m.common_edit()}
											onclick={() => openEdit(s)}
										>
											<Pencil class="size-3.5" aria-hidden="true" />
										</button>
									{/if}
									{#if data.permissions.manageUsers}
										<button
											class="btn btn-square btn-ghost btn-xs"
											aria-label={m.schools_delete_named({ name: s.name })}
											title={m.common_delete()}
											onclick={() => openDelete(s)}
										>
											<Trash2 class="size-3.5" aria-hidden="true" />
										</button>
									{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			<p class="text-xs text-base-content/60">{m.schools_list_footnote()}</p>
		{/if}
	</section>
</div>

{#if data.permissions.manageUsers}
	<SchoolFormDialog bind:this={createDialog} action="?/create" />
{/if}
{#if data.permissions.manageSchool}
	<SchoolFormDialog
		bind:this={editDialog}
		action="?/update"
		school={editFields}
		id={editing?.id ?? null}
	/>
{/if}
{#if data.permissions.manageUsers}
	<ActionDialog
		bind:this={deleteDialog}
		action="?/delete"
		danger
		disabled={(deleting?.deviceRows ?? 0) > 0}
		title={m.schools_delete_title({ name: deleting?.name ?? '' })}
		submitLabel={m.common_delete()}
		successMessage={m.schools_toast_deleted()}
	>
		<input type="hidden" name="id" value={deleting?.id ?? ''} />
		{#if (deleting?.deviceRows ?? 0) > 0}
			<div role="alert" class="alert alert-soft text-sm alert-warning">
				{m.schools_delete_blocked({ n: deleting?.deviceRows ?? 0 })}
			</div>
		{:else}
			<p class="text-sm">{m.schools_delete_body({ rooms: deleting?.rooms ?? 0 })}</p>
		{/if}
	</ActionDialog>
{/if}
