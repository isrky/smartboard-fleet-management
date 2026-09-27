<script lang="ts">
	import { resolve } from '$app/paths';
	import { HardDrive, Thermometer, WifiOff } from '@lucide/svelte';
	import { number, relativeTime } from '$lib/format';
	import { m } from '$lib/paraglide/messages';
	import { live } from '$lib/realtime.svelte';
	import BoardGlyph from './BoardGlyph.svelte';
	import type { AttentionRow } from './types';

	let {
		rows,
		limits,
		showSchool
	}: { rows: AttentionRow[]; limits: { disk: number; temp: number }; showSchool: boolean } =
		$props();

	function location(r: AttentionRow) {
		const parts = [r.block, r.floor != null ? m.dashboard_floor({ floor: r.floor }) : null].filter(
			Boolean
		);
		return parts.length ? parts.join(' · ') : '—';
	}
</script>

{#if rows.length === 0}
	<p class="px-3 py-6 text-sm text-base-content/70">{m.dashboard_attention_empty()}</p>
{:else}
	<div class="max-w-full overflow-x-auto">
		<table class="table table-sm">
			<thead>
				<tr>
					<th>{m.dashboard_col_board()}</th>
					<th class="max-sm:hidden">{m.dashboard_col_location()}</th>
					{#if showSchool}<th class="max-md:hidden">{m.dashboard_col_school()}</th>{/if}
					<th>{m.dashboard_col_reason()}</th>
					<th class="text-end">{m.dashboard_col_last_seen()}</th>
				</tr>
			</thead>
			<tbody>
				{#each rows as r (r.id)}
					{@const status = live.statusOf(r.id, r.status)}
					<tr class="hover:bg-base-200">
						<td>
							<a
								href={resolve(`/devices/${r.id}`)}
								class="flex link items-center gap-2 font-medium link-hover"
								aria-label={m.dashboard_view_board({ name: r.name })}
							>
								<BoardGlyph {status} />
								<span class="min-w-0">
									<span class="block truncate">{r.roomName ?? r.name}</span>
									{#if r.roomName}
										<span class="block truncate text-xs font-normal text-base-content/70"
											>{r.name}</span
										>
									{:else}
										<span class="block text-xs font-normal text-base-content/70"
											>{m.dashboard_no_room()}</span
										>
									{/if}
								</span>
							</a>
						</td>
						<td class="whitespace-nowrap text-base-content/80 max-sm:hidden">{location(r)}</td>
						{#if showSchool}
							<td class="max-w-48 truncate text-base-content/80 max-md:hidden">{r.schoolName}</td>
						{/if}
						<td>
							<div class="flex flex-wrap gap-1">
								{#if status === 'offline'}
									<span class="badge gap-1 badge-ghost badge-sm whitespace-nowrap">
										<WifiOff class="size-3.5" aria-hidden="true" />
										{m.dashboard_reason_offline()}
									</span>
								{/if}
								{#if r.diskPct != null && r.diskPct > limits.disk}
									<span
										class="badge gap-1 badge-soft font-mono badge-sm whitespace-nowrap tabular-nums badge-warning"
									>
										<HardDrive class="size-3.5" aria-hidden="true" />
										{m.dashboard_reason_disk({ pct: number(r.diskPct) })}
									</span>
								{/if}
								{#if r.tempC != null && r.tempC > limits.temp}
									<span
										class="badge gap-1 badge-soft font-mono badge-sm whitespace-nowrap tabular-nums badge-error"
									>
										<Thermometer class="size-3.5" aria-hidden="true" />
										{m.dashboard_reason_temp({ temp: number(r.tempC) })}
									</span>
								{/if}
							</div>
						</td>
						<td class="text-end font-mono whitespace-nowrap tabular-nums">
							{#if status === 'online'}
								<span class="inline-flex items-center gap-1.5">
									<span class="status status-success" aria-hidden="true"></span>{m.status_online()}
								</span>
							{:else}
								<time datetime={r.lastSeenAt ? new Date(r.lastSeenAt).toISOString() : undefined}>
									{relativeTime(r.lastSeenAt)}
								</time>
							{/if}
						</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
{/if}
