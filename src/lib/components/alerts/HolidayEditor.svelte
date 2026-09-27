<!--
  Holiday dates for a power schedule: single dates, a helper that adds the fixed national
  holidays of the current school year, and a date range (e.g. semester break) expanded to days.
-->
<script lang="ts">
	import { CalendarPlus, Flag, Plus, Trash2, X } from '@lucide/svelte';
	import { m } from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { holidayLabel, isoDay } from './labels';
	import {
		expandRange,
		isIsoDate,
		MAX_RANGE_DAYS,
		nationalHolidays,
		normalizeHolidays,
		schoolYearOf
	} from './schedule';

	let { holidays = $bindable([]), today }: { holidays: string[]; today: string } = $props();

	const uid = $props.id();
	let single = $state('');
	let from = $state('');
	let to = $state('');
	let rangeError = $state(false);

	const year = $derived(schoolYearOf(new Date(`${today}T12:00:00Z`)));
	const national = $derived(nationalHolidays(year));
	const names = $derived(new Map(national.map((h) => [h.date, holidayLabel[h.id]()])));
	const missingNational = $derived(national.filter((h) => !holidays.includes(h.date)).length);
	const upcoming = $derived(holidays.filter((d) => d >= today).length);

	// Group by month so long lists stay scannable.
	const byMonth = $derived.by(() => {
		const out: Record<string, string[]> = {};
		for (const d of holidays) {
			const key = d.slice(0, 7);
			(out[key] ??= []).push(d);
		}
		return Object.entries(out);
	});

	function monthLabel(key: string) {
		return new Intl.DateTimeFormat(getLocale(), {
			month: 'long',
			year: 'numeric',
			timeZone: 'UTC'
		}).format(new Date(`${key}-01T00:00:00Z`));
	}

	function add(dates: string[]) {
		holidays = normalizeHolidays([...holidays, ...dates]);
	}

	function addSingle() {
		if (isIsoDate(single)) add([single]);
		single = '';
	}

	function addRange() {
		const days = expandRange(from, to);
		rangeError = days.length === 0;
		if (!rangeError) {
			add(days);
			from = '';
			to = '';
		}
	}

	function remove(d: string) {
		holidays = holidays.filter((x) => x !== d);
	}
</script>

<div class="grid gap-3 lg:grid-cols-[18rem_1fr]">
	<div class="flex flex-col gap-3">
		<fieldset class="fieldset">
			<label class="label" for="{uid}-single">{m.schedules_holiday_single()}</label>
			<div class="join">
				<input
					id="{uid}-single"
					type="date"
					class="input join-item font-mono input-sm"
					bind:value={single}
				/>
				<button type="button" class="btn join-item btn-sm" onclick={addSingle} disabled={!single}>
					<Plus class="size-4" aria-hidden="true" />
					{m.schedules_holiday_add()}
				</button>
			</div>
		</fieldset>

		<button
			type="button"
			class="btn justify-start btn-sm"
			onclick={() => add(national.map((h) => h.date))}
			disabled={missingNational === 0}
		>
			<Flag class="size-4" aria-hidden="true" />
			{m.schedules_holiday_national({ years: `${year}–${year + 1}` })}
		</button>
		<p class="-mt-2 text-xs text-base-content/70">{m.schedules_holiday_national_hint()}</p>

		<fieldset class="fieldset border-t border-base-300 pt-2">
			<legend class="fieldset-legend">{m.schedules_holiday_range()}</legend>
			<div class="grid grid-cols-2 gap-2">
				<label class="flex flex-col gap-1 text-xs">
					{m.schedules_holiday_from()}
					<input type="date" class="input font-mono input-sm" bind:value={from} />
				</label>
				<label class="flex flex-col gap-1 text-xs">
					{m.schedules_holiday_to()}
					<input
						type="date"
						class="input font-mono input-sm"
						bind:value={to}
						min={from || undefined}
					/>
				</label>
			</div>
			<button type="button" class="btn mt-1 btn-sm" onclick={addRange} disabled={!from || !to}>
				<CalendarPlus class="size-4" aria-hidden="true" />
				{m.schedules_holiday_add_range()}
			</button>
			<p class={['label text-wrap', rangeError && 'text-error']}>
				{rangeError
					? m.schedules_holiday_range_error({ max: MAX_RANGE_DAYS })
					: m.schedules_holiday_range_hint()}
			</p>
		</fieldset>
	</div>

	<div class="min-w-0">
		<div class="flex items-center justify-between gap-2 border-b border-base-300 pb-1">
			<p class="text-sm">
				<span class="font-mono tabular-nums">{holidays.length}</span>
				{m.schedules_holiday_count()} ·
				<span class="font-mono tabular-nums">{upcoming}</span>
				{m.schedules_holiday_upcoming()}
			</p>
			{#if holidays.length}
				<button type="button" class="btn btn-ghost btn-xs" onclick={() => (holidays = [])}>
					<Trash2 class="size-3.5" aria-hidden="true" />
					{m.schedules_holiday_clear()}
				</button>
			{/if}
		</div>
		{#if holidays.length === 0}
			<p class="py-6 text-center text-sm text-base-content/70">{m.schedules_holiday_empty()}</p>
		{:else}
			<div class="max-h-64 overflow-y-auto pe-1">
				{#each byMonth as [month, days] (month)}
					<div class="border-b border-base-300 py-1.5">
						<h5 class="text-xs font-medium text-base-content/70 capitalize">{monthLabel(month)}</h5>
						<ul class="mt-1 flex flex-wrap gap-1">
							{#each days as d (d)}
								<li
									class={[
										'badge gap-1 font-mono badge-sm tabular-nums',
										d < today ? 'badge-ghost text-base-content/60' : 'badge-outline'
									]}
								>
									{isoDay(d)}
									{#if names.get(d)}<span class="font-sans">· {names.get(d)}</span>{/if}
									<button
										type="button"
										class="cursor-pointer rounded-full hover:text-error focus-visible:outline-2"
										aria-label={m.schedules_holiday_remove({ date: d })}
										onclick={() => remove(d)}
									>
										<X class="size-3" aria-hidden="true" />
									</button>
								</li>
							{/each}
						</ul>
					</div>
				{/each}
			</div>
		{/if}
	</div>
</div>
