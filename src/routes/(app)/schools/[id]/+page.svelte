<script lang="ts">
	import {
		ArrowDownToLine,
		ArrowRightLeft,
		Bell,
		CircleOff,
		Plus,
		Presentation,
		Search,
		Send,
		UserRound,
		Wifi,
		X
	} from '@lucide/svelte';
	import { onMount, tick } from 'svelte';
	import { invalidate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import BoardTile from '$lib/components/BoardTile.svelte';
	import CommandDialog from '$lib/components/CommandDialog.svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import ActionDialog from '$lib/components/schools/ActionDialog.svelte';
	import BoardsDialog from '$lib/components/schools/BoardsDialog.svelte';
	import CountStrip from '$lib/components/schools/CountStrip.svelte';
	import GroupFormDialog from '$lib/components/schools/GroupFormDialog.svelte';
	import GroupsPanel from '$lib/components/schools/GroupsPanel.svelte';
	import RoomCell from '$lib/components/schools/RoomCell.svelte';
	import RoomFormDialog from '$lib/components/schools/RoomFormDialog.svelte';
	import SchoolDetailsPanel from '$lib/components/schools/SchoolDetailsPanel.svelte';
	import SchoolFormDialog from '$lib/components/schools/SchoolFormDialog.svelte';
	import {
		blockLabel,
		floorLabel,
		naturalCompare,
		type BoardRow,
		type CountItem,
		type GroupRow,
		type RoomRow
	} from '$lib/components/schools/model';
	import type { JobTarget } from '$lib/server/db/schema/fleet';
	import { m } from '$lib/paraglide/messages';
	import { live } from '$lib/realtime.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const can = $derived(data.permissions);

	// ------------------------------------------------------------------ live state
	/** Latest activeUser / upgradable count from the event stream, overriding server data. */
	let liveUser = $state<Record<string, string | null>>({});
	let liveUpdates = $state<Record<string, number>>({});

	$effect(() => {
		const schoolId = data.school.id;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const off = live.on((e) => {
			if (!('schoolId' in e) || e.schoolId !== schoolId) return;
			if (e.type === 'device.telemetry') liveUser[e.deviceId] = e.activeUser;
			else if (e.type === 'device.inventory') liveUpdates[e.deviceId] = e.upgradableCount;
			else if (e.type === 'alert') {
				// Alert counts are aggregates: refetch, debounced.
				clearTimeout(timer);
				timer = setTimeout(() => invalidate('app:school'), 1500);
			}
		});
		return () => {
			off();
			clearTimeout(timer);
		};
	});

	const boards = $derived<BoardRow[]>(
		data.boards.map((b) => ({
			...b,
			status: live.statusOf(b.id, b.status),
			activeUser: b.id in liveUser ? liveUser[b.id] : b.activeUser,
			upgradableCount: liveUpdates[b.id] ?? b.upgradableCount
		}))
	);

	const inUse = (b: BoardRow) => b.status === 'online' && !!(b.activeUser || b.screenOn);

	const strip = $derived.by<CountItem[]>(() => {
		const online = boards.filter((b) => b.status === 'online').length;
		return [
			{ label: m.schools_count_boards(), value: boards.length, icon: Presentation },
			{ label: m.status_online(), value: online, icon: Wifi, tone: 'success' },
			{
				label: m.schools_state_in_use(),
				value: boards.filter(inUse).length,
				icon: UserRound,
				tone: 'primary'
			},
			{ label: m.status_offline(), value: boards.length - online, icon: CircleOff, tone: 'muted' },
			{
				label: m.schools_count_alerts(),
				value: boards.reduce((n, b) => n + b.alerts, 0),
				icon: Bell,
				tone: 'error'
			},
			{
				label: m.schools_count_updates(),
				value: boards.filter((b) => b.upgradableCount > 0).length,
				icon: ArrowDownToLine,
				tone: 'warning'
			}
		];
	});

	// ------------------------------------------------------------------ building layout
	let blockFilter = $state<string>('all');
	let query = $state('');
	let highlightedGroup = $state<string | null>(null);

	// Live preview: two frames a second instead of one a minute. Remembered per browser so the
	// wall display comes back the way it was left.
	const LIVE_KEY = 'schools.live-preview';
	let livePreview = $state(false);

	onMount(() => {
		try {
			livePreview = localStorage.getItem(LIVE_KEY) === '1';
		} catch {
			// storage blocked: stay on the snapshot rate
		}
	});

	function setLivePreview(on: boolean) {
		livePreview = on;
		try {
			localStorage.setItem(LIVE_KEY, on ? '1' : '0');
		} catch {
			// storage blocked: the choice just won't survive a reload
		}
	}

	const highlight = $derived.by(() => {
		const g = data.groups.find((x) => x.id === highlightedGroup);
		return g ? new Set(g.deviceIds) : null;
	});

	const boardsByRoom = $derived.by(() => {
		const map: Record<string, BoardRow[]> = {};
		for (const b of boards) if (b.roomId) (map[b.roomId] ??= []).push(b);
		return map;
	});
	const unassigned = $derived(
		boards.filter((b) => !b.roomId || !data.rooms.some((r) => r.id === b.roomId))
	);

	const blockKey = (b: string | null) => b ?? '';
	const blockNames = $derived(
		[...new Set(data.rooms.map((r) => r.block).filter((b): b is string => !!b))].sort(
			naturalCompare
		)
	);
	const blockTabs = $derived([...blockNames, ...(data.rooms.some((r) => !r.block) ? [''] : [])]);

	type Floor = { floor: number | null; rooms: RoomRow[] };
	type Block = {
		key: string;
		block: string | null;
		floors: Floor[];
		roomIds: string[];
		boards: BoardRow[];
	};

	const building = $derived.by<Block[]>(() => {
		const q = query.trim().toLocaleLowerCase('tr');
		const matches = (r: RoomRow) =>
			!q ||
			r.name.toLocaleLowerCase('tr').includes(q) ||
			(boardsByRoom[r.id] ?? []).some(
				(b) => b.name.toLocaleLowerCase('tr').includes(q) || b.hostname.toLowerCase().includes(q)
			);
		const blocks: Record<string, RoomRow[]> = {};
		for (const r of data.rooms) {
			const key = blockKey(r.block);
			if (blockFilter !== 'all' && blockFilter !== key) continue;
			if (!matches(r)) continue;
			(blocks[key] ??= []).push(r);
		}
		return Object.entries(blocks)
			.sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : naturalCompare(a, b)))
			.map(([key, rooms]) => {
				const floors: Floor[] = [];
				for (const r of rooms) {
					const f = floors.find((x) => x.floor === r.floor);
					if (f) f.rooms.push(r);
					else floors.push({ floor: r.floor, rooms: [r] });
				}
				// Top floor first, like reading a building's elevation.
				floors.sort((a, b) => (a.floor == null ? 1 : b.floor == null ? -1 : b.floor - a.floor));
				for (const f of floors) f.rooms.sort((x, y) => naturalCompare(x.name, y.name));
				const allRooms = data.rooms.filter((r) => blockKey(r.block) === key);
				return {
					key,
					block: key || null,
					floors,
					roomIds: allRooms.map((r) => r.id),
					boards: allRooms.flatMap((r) => boardsByRoom[r.id] ?? [])
				};
			});
	});

	// ------------------------------------------------------------------ commands
	let commandDialog = $state<ReturnType<typeof CommandDialog>>();
	let commandTarget = $state<JobTarget>({});
	let commandCount = $state(0);

	async function sendCommand(target: JobTarget, count: number) {
		commandTarget = target;
		commandCount = count;
		await tick();
		commandDialog?.open();
	}

	// ------------------------------------------------------------------ dialogs
	let schoolDialog = $state<ReturnType<typeof SchoolFormDialog>>();
	let roomDialog = $state<ReturnType<typeof RoomFormDialog>>();
	let roomDeleteDialog = $state<ReturnType<typeof ActionDialog>>();
	let assignDialog = $state<ReturnType<typeof BoardsDialog>>();
	let groupDialog = $state<ReturnType<typeof GroupFormDialog>>();
	let membersDialog = $state<ReturnType<typeof BoardsDialog>>();
	let groupDeleteDialog = $state<ReturnType<typeof ActionDialog>>();

	let editingRoom = $state<RoomRow | null>(null);
	let roomDefaults = $state<{ block: string | null; floor: number | null } | null>(null);
	let deletingRoom = $state<RoomRow | null>(null);
	let editingGroup = $state<GroupRow | null>(null);
	let deletingGroup = $state<GroupRow | null>(null);

	async function openRoom(
		room: RoomRow | null,
		defaults: { block: string | null; floor: number | null } | null = null
	) {
		editingRoom = room;
		roomDefaults = defaults;
		await tick();
		roomDialog?.open();
	}
	async function openRoomDelete(room: RoomRow) {
		deletingRoom = room;
		await tick();
		roomDeleteDialog?.open();
	}
	function openAssign(initial: string[], roomId: string | null) {
		assignDialog?.open(initial, roomId);
	}
	async function openGroup(group: GroupRow | null) {
		editingGroup = group;
		await tick();
		groupDialog?.open();
	}
	async function openMembers(group: GroupRow) {
		editingGroup = group;
		await tick();
		membersDialog?.open([...group.deviceIds]);
	}
	async function openGroupDelete(group: GroupRow) {
		deletingGroup = group;
		await tick();
		groupDeleteDialog?.open();
	}

	// Unassigned boards: quick multi-select
	let unassignedSelected = $state<string[]>([]);

	const place = $derived([data.school.district, data.school.city].filter(Boolean).join(' / '));
	const subtitle = $derived(
		[data.school.code ? m.schools_code_prefix({ code: data.school.code }) : null, place || null]
			.filter(Boolean)
			.join(' · ')
	);
</script>

<svelte:head><title>{data.school.name} · {m.app_name()}</title></svelte:head>

<div class="flex flex-col gap-4">
	<div class="breadcrumbs py-0 text-sm">
		<ul>
			<li><a href={resolve('/schools')}>{m.nav_schools()}</a></li>
			<li><span aria-current="page">{data.school.name}</span></li>
		</ul>
	</div>

	<PageHeader title={data.school.name} subtitle={subtitle || undefined}>
		{#snippet actions()}
			{#if can.manageSchool}
				<button class="btn btn-sm" onclick={() => openRoom(null)}>
					<Plus class="size-4" aria-hidden="true" />{m.schools_room_add()}
				</button>
			{/if}
			{#if can.command}
				<button
					class="btn btn-primary btn-sm"
					disabled={boards.length === 0}
					onclick={() => sendCommand({ schoolIds: [data.school.id] }, boards.length)}
				>
					<Send class="size-4" aria-hidden="true" />{m.schools_command_school()}
				</button>
			{/if}
		{/snippet}
	</PageHeader>

	<CountStrip label={m.schools_strip_building_label()} items={strip} />

	<div class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_19rem]">
		<!-- The building: block → floor → classroom → board -->
		<section class="flex min-w-0 flex-col gap-3" aria-labelledby="building-title">
			<h2 id="building-title" class="sr-only">{m.schools_building_title()}</h2>

			<div class="flex flex-wrap items-center gap-2">
				{#if blockTabs.length > 1}
					<div role="tablist" class="tabs tabs-box tabs-sm" aria-label={m.schools_block_filter()}>
						<button
							role="tab"
							class={['tab', blockFilter === 'all' && 'tab-active']}
							aria-selected={blockFilter === 'all'}
							onclick={() => (blockFilter = 'all')}>{m.common_all()}</button
						>
						{#each blockTabs as b (b)}
							<button
								role="tab"
								class={['tab', blockFilter === b && 'tab-active']}
								aria-selected={blockFilter === b}
								onclick={() => (blockFilter = b)}>{blockLabel(b || null)}</button
							>
						{/each}
					</div>
				{/if}
				<label class="input w-60 max-w-full input-sm">
					<Search class="size-4 opacity-60" aria-hidden="true" />
					<span class="sr-only">{m.schools_building_filter()}</span>
					<input
						type="search"
						bind:value={query}
						placeholder={m.schools_building_filter()}
						autocomplete="off"
					/>
				</label>
				{#if highlight}
					{@const g = data.groups.find((x) => x.id === highlightedGroup)}
					<span class="badge gap-1 badge-sm">
						{m.schools_highlighting({ name: g?.name ?? '' })}
						<button
							class="btn btn-circle btn-ghost btn-xs"
							aria-label={m.schools_groups_unhighlight_short()}
							onclick={() => (highlightedGroup = null)}
						>
							<X class="size-3" aria-hidden="true" />
						</button>
					</span>
				{/if}
				<!-- Live preview: swap the legend for the switch that makes the tiles stream. -->
				<label
					class="ms-auto flex cursor-pointer items-center gap-2 text-xs text-base-content/80"
					title={m.schools_live_hint()}
				>
					<input
						type="checkbox"
						class="toggle toggle-primary toggle-sm"
						checked={livePreview}
						onchange={(e) => setLivePreview(e.currentTarget.checked)}
					/>
					{#if livePreview}
						<span class="status status-success status-xs" aria-hidden="true"></span>
					{/if}
					{m.schools_live_toggle()}
				</label>
			</div>

			{#if data.rooms.length === 0}
				<div
					class="flex flex-col items-start gap-2 rounded-box border border-dashed border-base-300 p-6"
				>
					<p class="font-medium">{m.schools_rooms_empty_title()}</p>
					<p class="text-sm text-base-content/70">{m.schools_rooms_empty_body()}</p>
					{#if can.manageSchool}
						<button class="btn btn-sm" onclick={() => openRoom(null)}>
							<Plus class="size-4" aria-hidden="true" />{m.schools_room_add()}
						</button>
					{/if}
				</div>
			{:else if building.length === 0}
				<div
					class="flex flex-col items-start gap-2 rounded-box border border-dashed border-base-300 p-6"
				>
					<p class="font-medium">{m.schools_building_no_match({ q: query })}</p>
					<button
						class="btn btn-sm"
						onclick={() => {
							query = '';
							blockFilter = 'all';
						}}>{m.common_clear_filters()}</button
					>
				</div>
			{/if}

			{#each building as blk (blk.key)}
				{@const online = blk.boards.filter((b) => b.status === 'online').length}
				<section
					class="rounded-box border border-base-300"
					aria-labelledby="block-{blk.key || 'none'}"
				>
					<header
						class="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-base-300 bg-base-200 px-3 py-1.5"
					>
						<h3 id="block-{blk.key || 'none'}" class="font-semibold">{blockLabel(blk.block)}</h3>
						<span class="font-mono text-xs text-base-content/70 tabular-nums">
							{m.schools_block_summary({
								rooms: blk.roomIds.length,
								boards: blk.boards.length,
								online
							})}
						</span>
						<div class="ms-auto flex gap-1">
							{#if can.command}
								<button
									class="btn btn-ghost btn-xs"
									disabled={blk.boards.length === 0}
									onclick={() => sendCommand({ roomIds: blk.roomIds }, blk.boards.length)}
								>
									<Send class="size-3.5" aria-hidden="true" />
									{m.schools_command_block({ block: blockLabel(blk.block) })}
								</button>
							{/if}
						</div>
					</header>

					{#each blk.floors as fl (fl.floor)}
						{@const floorBoards = fl.rooms.flatMap((r) => boardsByRoom[r.id] ?? [])}
						<div
							class="grid grid-cols-1 border-t border-base-300 first-of-type:border-t-0 sm:grid-cols-[5.5rem_minmax(0,1fr)]"
						>
							<div
								class="flex items-center gap-2 px-3 py-1.5 sm:flex-col sm:items-start sm:border-e sm:border-base-300"
							>
								<span class="text-sm font-medium">{floorLabel(fl.floor)}</span>
								<span class="font-mono text-xs text-base-content/60 tabular-nums">
									{m.schools_floor_boards({ n: floorBoards.length })}
								</span>
								<div class="ms-auto flex gap-0.5 sm:ms-0">
									{#if can.command && floorBoards.length}
										<button
											class="btn btn-square btn-ghost btn-xs"
											aria-label={m.schools_command_floor({
												block: blockLabel(blk.block),
												floor: floorLabel(fl.floor)
											})}
											title={m.schools_command_floor_short()}
											onclick={() =>
												sendCommand({ roomIds: fl.rooms.map((r) => r.id) }, floorBoards.length)}
										>
											<Send class="size-3.5" aria-hidden="true" />
										</button>
									{/if}
									{#if can.manageSchool}
										<button
											class="btn btn-square btn-ghost btn-xs"
											aria-label={m.schools_room_add_here({
												block: blockLabel(blk.block),
												floor: floorLabel(fl.floor)
											})}
											title={m.schools_room_add()}
											onclick={() => openRoom(null, { block: blk.block, floor: fl.floor })}
										>
											<Plus class="size-3.5" aria-hidden="true" />
										</button>
									{/if}
								</div>
							</div>
							<!-- 1px gridlines: every cell draws its end/bottom rule; the wrapper clips the outer edge -->
							<div class="min-w-0 overflow-hidden">
								<div class="-me-px -mb-px grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))]">
									{#each fl.rooms as r (r.id)}
										<div class="flex border-e border-b border-base-300 *:flex-1">
											<RoomCell
												room={r}
												boards={boardsByRoom[r.id] ?? []}
												{highlight}
												canManage={can.manageSchool}
												canCommand={can.command}
												live={livePreview}
												oncommand={(room) =>
													sendCommand({ roomIds: [room.id] }, (boardsByRoom[room.id] ?? []).length)}
												onedit={(room) => openRoom(room)}
												ondelete={openRoomDelete}
												onassign={(room) => openAssign([], room.id)}
											/>
										</div>
									{/each}
								</div>
							</div>
						</div>
					{/each}
				</section>
			{/each}

			<!-- Boards not yet placed in a classroom -->
			<section class="rounded-box border border-base-300" aria-labelledby="unassigned-title">
				<header class="flex flex-wrap items-center gap-2 border-b border-base-300 px-3 py-1.5">
					<h3 id="unassigned-title" class="font-semibold">{m.schools_unassigned_title()}</h3>
					<span class="font-mono text-xs text-base-content/70 tabular-nums"
						>{unassigned.length}</span
					>
					{#if can.manageSchool && unassigned.length}
						<button
							class="btn ms-auto btn-xs"
							onclick={() =>
								openAssign(
									unassignedSelected.length ? unassignedSelected : unassigned.map((b) => b.id),
									null
								)}
						>
							<ArrowRightLeft class="size-3.5" aria-hidden="true" />
							{unassignedSelected.length
								? m.schools_unassigned_assign_selected({ n: unassignedSelected.length })
								: m.schools_unassigned_assign_all()}
						</button>
					{/if}
				</header>
				{#if unassigned.length === 0}
					<p class="px-3 py-2 text-sm text-base-content/70">{m.schools_unassigned_none()}</p>
				{:else}
					<p class="px-3 pt-2 text-xs text-base-content/70">{m.schools_unassigned_hint()}</p>
					<ul class="grid grid-cols-[repeat(auto-fill,minmax(8rem,1fr))] gap-2 p-2">
						{#each unassigned as b (b.id)}
							<li class={['flex flex-col', highlight && !highlight.has(b.id) && 'opacity-30']}>
								<BoardTile
									id={b.id}
									label={b.name}
									sublabel={b.hostname}
									status={b.status}
									screenOn={b.screenOn}
									activeUser={b.activeUser}
									alerts={b.alerts}
									thumb={can.command}
									live={livePreview}
								/>
								{#if can.manageSchool}
									<label class="flex items-center justify-center gap-1.5 text-xs">
										<input
											type="checkbox"
											class="checkbox checkbox-xs"
											value={b.id}
											bind:group={unassignedSelected}
										/>
										{m.schools_select()}
										<span class="sr-only">{b.name}</span>
									</label>
								{/if}
							</li>
						{/each}
					</ul>
				{/if}
			</section>
		</section>

		<aside class="flex min-w-0 flex-col gap-4" aria-label={m.schools_aside_label()}>
			<SchoolDetailsPanel
				school={data.school}
				createdAt={data.school.createdAt}
				canEdit={can.manageSchool}
				onedit={() => schoolDialog?.open()}
			/>
			<GroupsPanel
				groups={data.groups}
				bind:highlighted={highlightedGroup}
				canManage={can.manageSchool}
				canCommand={can.command}
				oncreate={() => openGroup(null)}
				oncommand={(g) => sendCommand({ groupIds: [g.id] }, g.deviceIds.length)}
				onmembers={openMembers}
				onedit={(g) => openGroup(g)}
				ondelete={openGroupDelete}
			/>
		</aside>
	</div>
</div>

{#if can.command}
	<CommandDialog bind:this={commandDialog} target={commandTarget} count={commandCount} />
{/if}

{#if can.manageSchool}
	<SchoolFormDialog bind:this={schoolDialog} action="?/updateSchool" school={data.school} />
	<RoomFormDialog
		bind:this={roomDialog}
		room={editingRoom}
		blocks={blockNames}
		defaults={roomDefaults}
	/>
	<ActionDialog
		bind:this={roomDeleteDialog}
		action="?/deleteRoom"
		danger
		title={m.schools_room_delete_title({ room: deletingRoom?.name ?? '' })}
		submitLabel={m.common_delete()}
		successMessage={m.schools_toast_room_deleted()}
	>
		<input type="hidden" name="roomId" value={deletingRoom?.id ?? ''} />
		<p class="text-sm">
			{m.schools_room_delete_body({
				n: deletingRoom ? (boardsByRoom[deletingRoom.id] ?? []).length : 0
			})}
		</p>
	</ActionDialog>
	<BoardsDialog bind:this={assignDialog} mode="assign" {boards} rooms={data.rooms} />
	<GroupFormDialog bind:this={groupDialog} group={editingGroup} {boards} rooms={data.rooms} />
	<BoardsDialog
		bind:this={membersDialog}
		mode="members"
		group={editingGroup}
		{boards}
		rooms={data.rooms}
	/>
	<ActionDialog
		bind:this={groupDeleteDialog}
		action="?/deleteGroup"
		danger
		title={m.schools_group_delete_title({ name: deletingGroup?.name ?? '' })}
		submitLabel={m.common_delete()}
		successMessage={m.schools_toast_group_deleted()}
		onsuccess={() => {
			if (highlightedGroup === deletingGroup?.id) highlightedGroup = null;
		}}
	>
		<input type="hidden" name="groupId" value={deletingGroup?.id ?? ''} />
		<p class="text-sm">
			{m.schools_group_delete_body({ n: deletingGroup?.deviceIds.length ?? 0 })}
		</p>
	</ActionDialog>
{/if}
