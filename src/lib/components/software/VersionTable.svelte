<!-- Dense per-school version distribution with inline share bars. -->
<script lang="ts">
	import { CircleCheck, CircleHelp, TriangleAlert } from '@lucide/svelte';
	import { m } from '$lib/paraglide/messages';
	import type { VersionRow, VersionState } from '$lib/server/software/queries';

	type Row = VersionRow & { state: VersionState };

	let {
		id,
		title,
		rows,
		targets = {}
	}: {
		id: string;
		title: string;
		rows: Row[];
		/** Target version per school id, shown in the school's header row. */
		targets?: Record<string, string | null>;
	} = $props();

	const groups = $derived.by(() => {
		const out: { schoolId: string; schoolName: string; total: number; rows: Row[] }[] = [];
		for (const r of rows) {
			let g = out.find((x) => x.schoolId === r.schoolId);
			if (!g)
				out.push((g = { schoolId: r.schoolId, schoolName: r.schoolName, total: 0, rows: [] }));
			g.total += r.boards;
			g.rows.push(r);
		}
		return out;
	});

	function pct(n: number, total: number) {
		return total ? Math.round((n / total) * 100) : 0;
	}
</script>

<section class="min-w-0" aria-labelledby={id}>
	<h2 {id} class="pb-2 font-semibold">{title}</h2>
	{#if groups.length === 0}
		<p class="rounded-box border border-base-300 p-3 text-sm text-base-content/70">
			{m.software_versions_empty()}
		</p>
	{:else}
		<div class="max-w-full overflow-x-auto rounded-box border border-base-300">
			<table class="table table-sm">
				<thead>
					<tr>
						<th>{m.software_col_version()}</th>
						<th class="text-right">{m.software_col_boards()}</th>
						<th class="w-40">{m.software_col_share()}</th>
						<th>{m.software_col_state()}</th>
					</tr>
				</thead>
				{#each groups as g (g.schoolId)}
					{@const target = targets[g.schoolId]}
					<tbody>
						<tr class="bg-base-200">
							<th colspan="4" scope="rowgroup">
								<span>{g.schoolName}</span>
								<span class="font-mono font-normal text-base-content/70 tabular-nums">
									· {m.software_versions_school_total({ count: g.total })}{#if target}
										· {m.software_versions_target({ version: target })}{/if}
								</span>
							</th>
						</tr>
						{#each g.rows as r (r.version ?? '—')}
							{@const v = r.state}
							{@const share = pct(r.boards, g.total)}
							<tr>
								<td class="font-mono">{r.version ?? '—'}</td>
								<td class="text-right font-mono tabular-nums">{r.boards}</td>
								<td>
									<div class="flex items-center gap-2">
										<progress
											class="progress w-24"
											value={r.boards}
											max={g.total}
											aria-label={m.software_versions_share_label({
												version: r.version ?? '—',
												pct: share
											})}
										></progress>
										<span class="w-9 text-right font-mono text-xs tabular-nums">{share}%</span>
									</div>
								</td>
								<td>
									{#if v === 'below' || v === 'outdated'}
										<span class="badge badge-soft badge-sm whitespace-nowrap badge-warning">
											<TriangleAlert class="size-3" aria-hidden="true" />
											{v === 'below' ? m.software_versions_below() : m.software_versions_outdated()}
										</span>
									{:else if v === 'ok' || v === 'current'}
										<span class="badge badge-ghost badge-sm whitespace-nowrap">
											<CircleCheck class="size-3" aria-hidden="true" />
											{v === 'ok' ? m.software_versions_ok() : m.software_versions_current()}
										</span>
									{:else if v === 'unknown'}
										<span class="badge badge-ghost badge-sm whitespace-nowrap">
											<CircleHelp class="size-3" aria-hidden="true" />
											{m.software_versions_unknown()}
										</span>
									{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				{/each}
			</table>
		</div>
	{/if}
</section>
