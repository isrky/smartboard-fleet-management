<script lang="ts">
	import {
		Camera,
		Hand,
		Lock,
		LockOpen,
		MessageSquare,
		PointerOff,
		Power,
		RotateCw,
		Sun,
		Volume2,
		ImageOff,
		X
	} from '@lucide/svelte';
	import { onDestroy, onMount } from 'svelte';
	import { dateTime, duration, number, relativeTime } from '$lib/format';
	import { m } from '$lib/paraglide/messages';
	import type { CommandKind } from '$lib/protocol';
	import { live } from '$lib/realtime.svelte';
	import { toasts } from '$lib/toast.svelte';
	import Gauge from './Gauge.svelte';
	import MetricChart, { type ChartSeries } from './MetricChart.svelte';
	import {
		chartRanges,
		metricFlags,
		metricsFromSnapshot,
		type ChartRange,
		type Metrics
	} from './metrics';
	import { deviceHref } from './nav';
	import {
		fetchCommand,
		screenshotSrc,
		type DeviceDetail,
		type DevicePermissions,
		type MetricPoint
	} from './types';

	let {
		device,
		metrics,
		range,
		can,
		latestScreenshot,
		oncommand
	}: {
		device: DeviceDetail;
		metrics: MetricPoint[];
		range: ChartRange;
		can: DevicePermissions;
		latestScreenshot: { id: string; finishedAt: Date | null } | null;
		oncommand: (kind: CommandKind) => void;
	} = $props();

	// ---- live gauges ----------------------------------------------------------------------
	let liveMetrics = $state<Metrics | null>(null);
	const current = $derived(liveMetrics ?? metricsFromSnapshot(device.telemetry));
	const flags = $derived(metricFlags(current));
	const online = $derived(live.statusOf(device.id, device.status) === 'online');

	// ---- screenshot -----------------------------------------------------------------------
	type Shot =
		| { state: 'none' }
		| { state: 'waiting'; commandId: string }
		| { state: 'loading' }
		| { state: 'ready'; src: string; at: string | null }
		| { state: 'failed'; reason: string };
	let shot = $state<Shot>({ state: 'none' });
	let lastShot = $state<{ src: string; at: string | null } | null>(null);
	let zoom = $state(false);

	// Live preview polled from /api/devices/[id]/thumb: a fresh capture on open, then every 5 s.
	// Frames come straight from the gateway's memory, so polling never writes a command row.
	let liveShot = $state<{ src: string; at: string | null } | null>(null);
	let liveEtag = '';
	// Wayland's fallback grabber flashes the board, so only preview there when the agent
	// advertises a silent path (grim). X11 tools (ffmpeg, scrot, import) are silent.
	const silentCapture = $derived(
		device.displayServer !== 'wayland' || device.capabilities.includes('screenshot_silent')
	);
	const canPreview = $derived(
		can.command && device.capabilities.includes('screenshot') && silentCapture
	);

	async function refreshLive() {
		if (!canPreview) return;
		try {
			const res = await fetch(`/api/devices/${device.id}/thumb?w=1920&q=80&maxAge=5000`, {
				cache: 'no-store',
				headers: liveEtag ? { 'if-none-match': liveEtag } : {}
			});
			if (res.status !== 200) return;
			const url = URL.createObjectURL(await res.blob());
			const previous = liveShot?.src;
			liveShot = { src: url, at: res.headers.get('x-captured-at') };
			liveEtag = res.headers.get('etag') ?? '';
			if (previous) URL.revokeObjectURL(previous);
		} catch {
			// Offline board or a gateway hiccup: keep showing the frame we already have.
		}
	}

	onDestroy(() => {
		if (liveShot?.src) URL.revokeObjectURL(liveShot.src);
	});

	// The screenshot currently on screen: the newest live frame, else the last stored command
	// result, else the frame that was already loading.
	const displaySrc = $derived(
		(online ? liveShot?.src : null) ??
			(shot.state === 'ready'
				? shot.src
				: (shot.state === 'waiting' || shot.state === 'loading') && lastShot
					? lastShot.src
					: null)
	);
	const displayAt = $derived(
		(online ? liveShot?.at : null) ?? (shot.state === 'ready' ? shot.at : null)
	);

	async function loadShot(commandId: string) {
		shot = { state: 'loading' };
		try {
			const c = await fetchCommand(device.id, commandId);
			const src = screenshotSrc(c);
			if (!src) throw new Error(c.result?.error ?? m.devices_shot_no_image());
			lastShot = { src, at: c.finishedAt };
			shot = { state: 'ready', src, at: c.finishedAt };
		} catch (err) {
			shot = { state: 'failed', reason: (err as Error).message };
		}
	}

	async function takeScreenshot() {
		const res = await fetch('/api/commands', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ kind: 'screenshot', args: {}, target: { deviceIds: [device.id] } })
		});
		if (!res.ok) {
			toasts.push('error', m.cmd_error_toast({ error: await res.text() }));
			return;
		}
		const { commandIds } = (await res.json()) as { commandIds: string[] };
		shot = { state: 'waiting', commandId: commandIds[0] };
		toasts.push('info', m.devices_shot_requested());
	}

	$effect(() =>
		live.on((e) => {
			if (e.type === 'device.telemetry' && e.deviceId === device.id) {
				liveMetrics = {
					cpuPct: e.cpuPct,
					memPct: e.memPct,
					diskPct: e.diskPct,
					tempC: e.tempC,
					activeUser: e.activeUser
				};
			}
			if (
				e.type === 'command.update' &&
				shot.state === 'waiting' &&
				e.commandId === shot.commandId
			) {
				if (e.status === 'succeeded') loadShot(e.commandId);
				else if (e.status === 'failed' || e.status === 'expired' || e.status === 'cancelled')
					shot = { state: 'failed', reason: e.status };
			}
		})
	);

	onMount(() => {
		if (latestScreenshot) loadShot(latestScreenshot.id);
		if (!canPreview) return;
		// Opening a board takes a picture right away, then refreshes quietly.
		void refreshLive();
		const timer = setInterval(() => {
			if (document.visibilityState === 'visible') void refreshLive();
		}, 5000);
		return () => clearInterval(timer);
	});

	// ---- charts ---------------------------------------------------------------------------
	const usageSeries = $derived<ChartSeries[]>([
		{ name: m.devices_col_cpu(), token: 'base-content', data: metrics.map((p) => [p.t, p.cpu]) },
		{
			name: m.devices_col_mem(),
			token: 'primary',
			dash: 4,
			data: metrics.map((p) => [p.t, p.mem])
		},
		{
			name: m.devices_col_disk(),
			token: 'secondary',
			dash: 8,
			data: metrics.map((p) => [p.t, p.disk])
		}
	]);
	const tempSeries = $derived<ChartSeries[]>([
		{ name: m.devices_col_temp(), token: 'base-content', data: metrics.map((p) => [p.t, p.temp]) }
	]);

	function summary(values: (number | null)[]) {
		const v = values.filter((x): x is number => x != null);
		if (!v.length) return null;
		return {
			avg: v.reduce((a, b) => a + b, 0) / v.length,
			max: Math.max(...v)
		};
	}
	const sums = $derived({
		cpu: summary(metrics.map((p) => p.cpu)),
		mem: summary(metrics.map((p) => p.mem)),
		disk: summary(metrics.map((p) => p.disk)),
		temp: summary(metrics.map((p) => p.temp))
	});

	const rangeLabel: Record<ChartRange, () => string> = {
		'6h': m.devices_range_6h,
		'24h': m.devices_range_24h,
		'7d': m.devices_range_7d
	};

	// ---- identity -------------------------------------------------------------------------
	const t = $derived(device.telemetry);
	const hw = $derived(device.hardware);
	const ips = $derived(
		[
			...new Set(
				[device.lastIp, ...(t?.net ?? []).map((n) => n.ip)].filter((x): x is string => !!x)
			)
		].join(', ')
	);
	const identity = $derived<[string, string, boolean?][]>([
		[m.devices_f_hostname(), device.hostname, true],
		[m.devices_f_serial(), device.serial, true],
		[m.devices_f_ip(), ips || '—', true],
		[m.devices_f_macs(), device.macs.join(', ') || '—', true],
		[m.devices_f_hardware(), hw ? `${hw.vendor} ${hw.model}` : '—'],
		[m.devices_f_cpu(), hw ? `${hw.cpuModel} · ${hw.cpuCores} ${m.devices_cores()}` : '—'],
		[m.devices_f_memory(), hw ? `${number(hw.memTotalMb / 1024, 1)} GB` : '—', true],
		[
			m.devices_f_disk(),
			t
				? `${number(t.diskUsedGb)} / ${number(t.diskTotalGb)} GB`
				: hw
					? `${number(hw.diskTotalGb)} GB`
					: '—',
			true
		],
		[m.devices_f_resolution(), hw?.resolution ?? '—', true],
		[m.devices_f_os(), device.osPrettyName ?? '—'],
		[m.devices_f_etap(), device.etapVersion ?? '—', true],
		[m.devices_f_kernel(), device.kernel ?? '—', true],
		[m.devices_f_agent(), device.agentVersion ?? '—', true],
		[m.devices_f_display(), device.displayServer ?? '—', true],
		[m.devices_f_capabilities(), device.capabilities.join(', ') || '—', true],
		[m.devices_f_uptime(), online && t ? duration(t.uptimeSec) : '—', true],
		[m.devices_f_boot(), dateTime(device.bootTime), true],
		[m.devices_f_user(), online ? (current?.activeUser ?? m.devices_no_teacher()) : '—', true],
		[m.devices_f_volume(), t?.volumePct != null ? `${t.volumePct}%` : '—', true],
		[m.devices_f_enrolled(), dateTime(device.enrolledAt), true],
		[
			m.devices_f_last_seen(),
			`${relativeTime(device.lastSeenAt)} · ${dateTime(device.lastSeenAt)}`,
			true
		]
	]);

	const quick = $derived(
		[
			{ kind: 'message', label: m.cmd_kind_message(), icon: MessageSquare },
			{ kind: 'lock_screen', label: m.cmd_kind_lock_screen(), icon: Lock },
			{ kind: 'unlock_screen', label: m.cmd_kind_unlock_screen(), icon: LockOpen },
			{ kind: 'touch_lock', label: m.cmd_kind_touch_lock(), icon: PointerOff },
			{ kind: 'touch_unlock', label: m.cmd_kind_touch_unlock(), icon: Hand },
			{ kind: 'set_volume', label: m.cmd_kind_set_volume(), icon: Volume2 },
			{
				kind: 'set_brightness',
				label: m.cmd_kind_set_brightness(),
				icon: Sun,
				needs: 'brightness'
			},
			{ kind: 'reboot', label: m.cmd_kind_reboot(), icon: RotateCw },
			{ kind: 'shutdown', label: m.cmd_kind_shutdown(), icon: Power }
		].filter((q) => !q.needs || device.capabilities.includes(q.needs)) as {
			kind: CommandKind;
			label: string;
			icon: typeof Lock;
		}[]
	);
</script>

<div class="flex flex-col gap-4">
	<!-- live gauges -->
	<section
		aria-label={m.devices_live_health()}
		class="grid grid-cols-2 border-t border-l border-base-300 lg:grid-cols-4"
	>
		<div class="border-r border-b border-base-300">
			<Gauge
				label={m.devices_col_cpu()}
				value={current?.cpuPct}
				high={flags.cpu}
				flag={m.devices_flag_busy()}
				detail={t ? `load ${number(t.load1, 2)}` : undefined}
			/>
		</div>
		<div class="border-r border-b border-base-300">
			<Gauge
				label={m.devices_col_mem()}
				value={current?.memPct}
				high={flags.mem}
				flag={m.devices_flag_busy()}
				detail={t
					? `${number(t.memUsedMb / 1024, 1)} / ${number(t.memTotalMb / 1024, 1)} GB`
					: undefined}
			/>
		</div>
		<div class="border-r border-b border-base-300">
			<Gauge
				label={m.devices_col_disk()}
				value={current?.diskPct}
				high={flags.disk}
				flag={m.devices_flag_disk_long()}
				detail={t ? `${number(t.diskUsedGb)} / ${number(t.diskTotalGb)} GB` : undefined}
			/>
		</div>
		<div class="border-r border-b border-base-300">
			<Gauge
				label={m.devices_col_temp()}
				value={current?.tempC}
				unit="°C"
				high={flags.temp}
				flag={m.devices_flag_temp_long()}
			/>
		</div>
	</section>
	{#if !online}
		<p class="-mt-2 text-xs text-base-content/70">
			{m.devices_values_stale({ when: relativeTime(device.lastSeenAt) })}
		</p>
	{/if}

	<div class="grid gap-4 lg:grid-cols-3">
		<!-- charts -->
		<section
			class="min-w-0 rounded-box border border-base-300 lg:col-span-2"
			aria-labelledby="charts-title"
		>
			<header
				class="flex flex-wrap items-center justify-between gap-2 border-b border-base-300 px-3 py-2"
			>
				<h2 id="charts-title" class="text-sm font-semibold">{m.devices_charts_title()}</h2>
				<div class="join" role="group" aria-label={m.devices_charts_range()}>
					{#each chartRanges as r (r)}
						<a
							href={deviceHref(device.id, 'overview', r === '6h' ? {} : { range: r })}
							class={['btn join-item font-mono btn-xs', r === range && 'btn-active']}
							aria-current={r === range ? 'true' : undefined}
							data-sveltekit-noscroll
							data-sveltekit-keepfocus
						>
							{rangeLabel[r]()}
						</a>
					{/each}
				</div>
			</header>
			{#if metrics.length === 0}
				<p class="px-3 py-8 text-center text-sm text-base-content/70">{m.devices_charts_empty()}</p>
			{:else}
				<div class="px-2 pt-2">
					<MetricChart
						series={usageSeries}
						unit="%"
						yMax={100}
						label={m.devices_chart_usage_label({ range: rangeLabel[range]() })}
					/>
				</div>
				<div class="border-t border-base-300 px-2 pt-2">
					<MetricChart
						series={tempSeries}
						unit="°C"
						height={150}
						label={m.devices_chart_temp_label({ range: rangeLabel[range]() })}
					/>
				</div>
				<dl class="grid grid-cols-2 border-t border-base-300 text-xs sm:grid-cols-4">
					{#each [[m.devices_col_cpu(), sums.cpu, '%'], [m.devices_col_mem(), sums.mem, '%'], [m.devices_col_disk(), sums.disk, '%'], [m.devices_col_temp(), sums.temp, '°C']] as const as [name, s, u] (name)}
						<div class="px-3 py-1.5">
							<dt class="text-base-content/70">{name}</dt>
							<dd class="font-mono tabular-nums">
								{#if s}{m.devices_avg_max({
										avg: number(s.avg, 1) + u,
										max: number(s.max, 1) + u
									})}{:else}—{/if}
							</dd>
						</div>
					{/each}
				</dl>
			{/if}
		</section>

		<!-- actions + screenshot -->
		<div class="flex min-w-0 flex-col gap-4">
			{#if can.command}
				<section class="rounded-box border border-base-300" aria-labelledby="quick-title">
					<h2 id="quick-title" class="border-b border-base-300 px-3 py-2 text-sm font-semibold">
						{m.devices_quick_actions()}
					</h2>
					<div class="grid grid-cols-2 gap-1.5 p-2">
						{#each quick as q (q.kind)}
							<button
								type="button"
								class="btn justify-start btn-sm"
								onclick={() => oncommand(q.kind)}
							>
								<q.icon class="size-4" aria-hidden="true" />
								{q.label}
							</button>
						{/each}
					</div>
					{#if !online}
						<p class="border-t border-base-300 px-3 py-2 text-xs text-base-content/70">
							{m.cmd_dialog_offline_note()}
						</p>
					{/if}
				</section>
			{/if}

			<section class="rounded-box border border-base-300" aria-labelledby="shot-title">
				<header class="flex items-center justify-between gap-2 border-b border-base-300 px-3 py-2">
					<h2 id="shot-title" class="text-sm font-semibold">{m.devices_screenshot()}</h2>
					{#if can.command && device.capabilities.includes('screenshot')}
						<button
							type="button"
							class="btn btn-xs"
							disabled={shot.state === 'waiting' || shot.state === 'loading'}
							onclick={takeScreenshot}
						>
							<Camera class="size-3.5" aria-hidden="true" />
							{m.devices_shot_take()}
						</button>
					{/if}
				</header>
				<div class="p-2">
					<div
						class="grid aspect-video place-items-center overflow-hidden rounded-sm border-2 border-base-content/60 bg-base-200"
					>
						{#if displaySrc}
							<button
								type="button"
								class="h-full w-full cursor-zoom-in"
								title={m.devices_screenshot()}
								aria-label={m.devices_screenshot()}
								onclick={() => (zoom = true)}
							>
								<img
									src={displaySrc}
									alt={m.devices_shot_alt({ name: device.name })}
									class="h-full w-full object-contain"
								/>
							</button>
						{:else if shot.state === 'failed'}
							<div
								class="flex flex-col items-center gap-1 p-3 text-center text-xs text-base-content/70"
							>
								<ImageOff class="size-5" aria-hidden="true" />
								{m.devices_shot_failed({ reason: shot.reason })}
							</div>
						{:else if shot.state === 'none'}
							<div
								class="flex flex-col items-center gap-1 p-3 text-center text-xs text-base-content/70"
							>
								<ImageOff class="size-5" aria-hidden="true" />
								{m.devices_shot_none()}
							</div>
						{/if}
					</div>
					<div class="mx-auto h-1 w-3/4 rounded-b bg-base-content/25" aria-hidden="true"></div>
					<p class="mt-1 flex items-center gap-1.5 text-xs text-base-content/70" aria-live="polite">
						{#if shot.state === 'waiting'}
							<span class="loading loading-xs loading-spinner" aria-hidden="true"
							></span>{m.devices_shot_waiting()}
						{:else if shot.state === 'loading'}
							<span class="loading loading-xs loading-spinner" aria-hidden="true"
							></span>{m.common_loading()}
						{:else if displayAt}
							{m.devices_shot_taken({ when: dateTime(displayAt) })}
						{/if}
					</p>
				</div>
			</section>
		</div>
	</div>

	<!-- identity -->
	<section class="rounded-box border border-base-300" aria-labelledby="identity-title">
		<h2 id="identity-title" class="border-b border-base-300 px-3 py-2 text-sm font-semibold">
			{m.devices_identity()}
		</h2>
		<dl class="grid sm:grid-cols-2 xl:grid-cols-3">
			{#each identity as [k, v, mono] (k)}
				<div class="grid grid-cols-[9rem_1fr] gap-2 border-b border-base-300 px-3 py-1.5 text-sm">
					<dt class="text-base-content/70">{k}</dt>
					<dd class={['min-w-0 break-words', mono && 'font-mono text-xs leading-5 tabular-nums']}>
						{v}
					</dd>
				</div>
			{/each}
		</dl>
		{#if device.notes}
			<div class="px-3 py-2 text-sm">
				<div class="text-xs text-base-content/70">{m.devices_notes()}</div>
				<p class="whitespace-pre-line">{device.notes}</p>
			</div>
		{/if}
	</section>

	{#if zoom && displaySrc}
		<div
			class="fixed inset-0 z-[100] flex items-center justify-center bg-neutral/80 p-4"
			role="dialog"
			aria-modal="true"
			aria-label={m.devices_screenshot()}
			tabindex="-1"
		>
			<!-- full-screen backdrop: clicking empty space closes -->
			<button
				type="button"
				class="absolute inset-0 cursor-zoom-out"
				aria-label={m.common_close()}
				onclick={() => (zoom = false)}
			></button>
			<button
				type="button"
				class="btn absolute top-3 right-3 btn-circle btn-sm"
				aria-label={m.common_close()}
				onclick={() => (zoom = false)}
			>
				<X class="size-4" aria-hidden="true" />
			</button>
			<img
				src={displaySrc}
				alt={m.devices_shot_alt({ name: device.name })}
				class="relative max-h-[90vh] max-w-[90vw] object-contain"
			/>
		</div>
	{/if}
</div>

<svelte:window onkeydown={(e) => e.key === 'Escape' && (zoom = false)} />
