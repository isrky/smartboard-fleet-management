<!--
  Remote desktop over the gateway tunnel. The web app signs a 60 s ticket (form action ?/remote),
  the browser opens wss://gateway/tunnel?ticket=…, and noVNC speaks RFB over that socket.
  Picture quality adapts to how fast updates arrive (rdQuality.ts), and a dropped session
  reconnects by itself a few times before giving up.
-->
<script lang="ts">
	import {
		Eye,
		Gauge,
		Keyboard,
		Maximize,
		MonitorOff,
		MonitorPlay,
		PlugZap,
		ShieldAlert,
		Unplug
	} from '@lucide/svelte';
	import type RFB from '@novnc/novnc';
	import { deserialize, enhance } from '$app/forms';
	import { experimentalEnabled } from '$lib/experimental.svelte';
	import { m } from '$lib/paraglide/messages';
	import { live } from '$lib/realtime.svelte';
	import {
		createQualityController,
		DEFAULT_LEVEL,
		depthForMode,
		isQualityMode,
		levelForMode,
		scaleForLevel,
		settingsForMode,
		type QualityController,
		type QualityMode
	} from './rdQuality';
	import { explainTunnelClose as explain, isRetryableClose } from './tunnel';

	let {
		deviceId,
		deviceName,
		online,
		hasVnc,
		displayServer,
		canRemote
	}: {
		deviceId: string;
		deviceName: string;
		online: boolean;
		hasVnc: boolean;
		displayServer: string | null;
		canRemote: boolean;
	} = $props();

	type Phase =
		| { name: 'idle' }
		| { name: 'starting' }
		| { name: 'connecting'; sessionId: string }
		| { name: 'connected'; sessionId: string }
		| { name: 'reconnecting'; attempt: number }
		| { name: 'ended'; reason: string; problem: boolean };

	type RemoteResult = { url: string; sessionId: string; viewOnly: boolean };

	const QUALITY_KEY = 'rd.quality';
	const RETRY_DELAYS_MS = [1000, 2000, 4000];
	const RESCALE_COOLDOWN_MS = 20_000;

	const uid = $props.id();
	let phase = $state<Phase>({ name: 'idle' });
	let startViewOnly = $state(false);
	let sessionViewOnly = $state(false);
	let localViewOnly = $state(false);
	let frame = $state<HTMLDivElement>();
	let screen = $state<HTMLDivElement>();
	let rfb: RFB | null = null;
	let closeInfo: { code: number; reason: string } | null = null;
	let qualityMode = $state<QualityMode>('auto');
	let qualityLevel = $state(DEFAULT_LEVEL);
	let quality: QualityController | null = null;
	let tick: ReturnType<typeof setInterval> | null = null;
	let retries = 0;
	let retryTimer: ReturnType<typeof setTimeout> | null = null;
	// Resolution the current session transmits at (null = native); "1280x720" on slow links.
	let sessionScale = $state<string | null>(null);
	// Framebuffer depth the current session runs at (null = the board's default).
	let sessionDepth = $state<number | null>(null);
	let switching = false;
	let lastRescaleAt = -Infinity;

	const active = $derived(
		phase.name === 'connecting' || phase.name === 'connected' || phase.name === 'reconnecting'
	);

	// Resolution and colour depth a *new* session should start at, from the current mode.
	const startScale = $derived(scaleForLevel(levelForMode(qualityMode, qualityLevel)));
	const startDepth = $derived(depthForMode(qualityMode));

	function applyQuality(client: RFB, level: number) {
		const settings = settingsForMode(qualityMode, level);
		client.qualityLevel = settings.quality;
		client.compressionLevel = settings.compression;
	}

	function setQualityMode(mode: string) {
		if (!isQualityMode(mode)) return;
		qualityMode = mode;
		try {
			localStorage.setItem(QUALITY_KEY, mode);
		} catch {
			// storage blocked: the choice just won't survive a reload
		}
		quality?.setMode(mode, performance.now());
		// A fixed mode implies a resolution and depth: speed/experimental -> low, balanced/quality
		// -> native. x11vnc fixes both at startup, so a change means reopening the session.
		if (active && phase.name !== 'reconnecting') {
			const target = scaleForLevel(levelForMode(mode, qualityLevel));
			const depth = depthForMode(mode);
			if (target !== sessionScale || depth !== sessionDepth) {
				lastRescaleAt = performance.now();
				void rescale(target, depth);
			}
		}
	}

	function stopQuality() {
		if (tick) clearInterval(tick);
		tick = null;
		quality = null;
	}

	function cancelRetry() {
		if (retryTimer) clearTimeout(retryTimer);
		retryTimer = null;
		retries = 0;
	}

	// In auto mode, drop the transmitted resolution once the link is judged slow (level index <= 1).
	// We never auto-raise it back: the drop was caused by a struggling link, and re-upscaling would
	// just flap. A manual mode change or a fresh session restores native.
	function maybeRescale(level: number) {
		if (qualityMode !== 'auto') return; // fixed modes are handled by setQualityMode
		const target = scaleForLevel(level);
		if (target === null || target === sessionScale) return;
		if (!active || phase.name !== 'connected') return;
		const now = performance.now();
		if (now - lastRescaleAt < RESCALE_COOLDOWN_MS) return;
		lastRescaleAt = now;
		void rescale(target, depthForMode(qualityMode));
	}

	// Re-open the session at a different transmitted resolution/depth (x11vnc can't change either
	// live).
	async function rescale(target: string | null, depth: number | null) {
		if (!active || switching || (target === sessionScale && depth === sessionDepth)) return;
		switching = true;
		cancelRetry();
		stopQuality();
		const old = rfb;
		rfb = null;
		old?.disconnect(); // its 'disconnect' handler stands down while switching
		try {
			const r = await requestSession(localViewOnly, target, depth);
			if (r === 'offline') {
				phase = { name: 'ended', reason: m.devices_rd_err_offline(), problem: true };
				return;
			}
			if (!r) {
				phase = { name: 'ended', reason: m.devices_rd_err_start(), problem: true };
				return;
			}
			await connect(r.url, r.sessionId, r.viewOnly, target, depth);
		} finally {
			switching = false;
		}
	}

	async function requestSession(
		viewOnly: boolean,
		scale: string | null,
		depth: number | null
	): Promise<RemoteResult | 'offline' | null> {
		const body = new FormData();
		if (viewOnly) body.set('viewOnly', 'on');
		if (scale) body.set('scale', scale);
		if (depth) body.set('depth', String(depth));
		try {
			const res = await fetch('?/remote', {
				method: 'POST',
				body,
				headers: { accept: 'application/json', 'x-sveltekit-action': 'true' }
			});
			const result = deserialize(await res.text());
			if (result.type === 'success' && result.data?.remote)
				return result.data.remote as RemoteResult;
			if (result.type === 'failure' && result.data?.message === 'offline') return 'offline';
		} catch {
			// network still down: counts as a failed attempt
		}
		return null;
	}

	function retry(viewOnly: boolean, lost: string) {
		if (retries >= RETRY_DELAYS_MS.length) {
			retries = 0;
			phase = { name: 'ended', reason: lost, problem: true };
			return;
		}
		retries++;
		phase = { name: 'reconnecting', attempt: retries };
		// The drop itself says the link is struggling: come back one step lower, and transmit at the
		// lower resolution that step implies.
		if (qualityMode === 'auto') {
			qualityLevel = Math.max(0, qualityLevel - 1);
			sessionScale = scaleForLevel(qualityLevel);
		}
		retryTimer = setTimeout(
			async () => {
				retryTimer = null;
				const r = await requestSession(viewOnly, sessionScale, sessionDepth);
				if (phase.name !== 'reconnecting') return;
				if (r === 'offline') {
					retries = 0;
					phase = { name: 'ended', reason: m.devices_rd_err_offline(), problem: true };
				} else if (r) await connect(r.url, r.sessionId, r.viewOnly, sessionScale, sessionDepth);
				else retry(viewOnly, lost);
			},
			RETRY_DELAYS_MS[retries - 1]
		);
	}

	async function connect(
		url: string,
		sessionId: string,
		viewOnly: boolean,
		scale: string | null,
		depth: number | null
	) {
		phase = { name: 'connecting', sessionId };
		sessionViewOnly = viewOnly;
		localViewOnly = viewOnly;
		sessionScale = scale;
		sessionDepth = depth;
		closeInfo = null;
		let everConnected = false;

		const ws = new WebSocket(url);
		ws.binaryType = 'arraybuffer';
		ws.addEventListener('close', (ev) => (closeInfo = { code: ev.code, reason: ev.reason }));

		const { default: RFBClass } = await import('@novnc/novnc');
		if (!screen || phase.name !== 'connecting') {
			ws.close();
			return;
		}
		const client = new RFBClass(screen, ws, { shared: true });
		client.scaleViewport = true;
		client.resizeSession = false;
		client.viewOnly = viewOnly;
		client.background = 'transparent';

		stopQuality();
		const ctl = createQualityController({
			mode: qualityMode,
			level: qualityLevel,
			onChange: (level) => {
				qualityLevel = level;
				applyQuality(client, level);
				maybeRescale(level);
			}
		});
		quality = ctl;
		qualityLevel = ctl.level;
		applyQuality(client, ctl.level);
		ws.addEventListener('message', (ev) =>
			ctl.observe((ev.data as ArrayBuffer).byteLength, performance.now())
		);
		tick = setInterval(() => ctl.tick(performance.now()), 500);

		client.addEventListener('connect', () => {
			everConnected = true;
			retries = 0;
			phase = { name: 'connected', sessionId };
			client.focus();
		});
		client.addEventListener('securityfailure', (ev) => {
			const detail = (ev as CustomEvent<{ reason?: string }>).detail;
			closeInfo = { code: 4500, reason: detail?.reason ?? 'security failure' };
		});
		client.addEventListener('credentialsrequired', () => {
			closeInfo = { code: 4500, reason: 'credentials required' };
			client.disconnect();
		});
		client.addEventListener('disconnect', () => {
			rfb = null;
			if (quality === ctl) stopQuality();
			if (switching || phase.name === 'ended') return;
			// The socket's close event can land just after RFB's disconnect.
			setTimeout(() => {
				if (phase.name === 'ended') return;
				const info = closeInfo ?? { code: 1006, reason: '' };
				const { text, problem } = explain(info.code, info.reason, everConnected);
				// A retry that never got through keeps retrying until the attempts run out.
				if ((everConnected || retries > 0) && isRetryableClose(info.code, info.reason)) {
					retry(viewOnly, text);
				} else {
					retries = 0;
					phase = { name: 'ended', reason: text, problem };
				}
			}, 50);
		});
		rfb = client;
	}

	function disconnect() {
		cancelRetry();
		closeInfo = { code: 1000, reason: 'user' };
		rfb?.disconnect();
		if (!rfb) phase = { name: 'ended', reason: m.devices_rd_ended(), problem: false };
	}

	function fullscreen() {
		if (document.fullscreenElement) document.exitFullscreen();
		else frame?.requestFullscreen().catch(() => {});
	}

	$effect(() => {
		if (rfb) rfb.viewOnly = localViewOnly;
	});

	$effect(() => {
		try {
			const saved = localStorage.getItem(QUALITY_KEY);
			if (isQualityMode(saved) && saved !== 'experimental') qualityMode = saved;
		} catch {
			// storage blocked: stay on auto
		}
	});

	// The experimental mode can be switched off at any time; fall back to auto when it is.
	$effect(() => {
		if (!experimentalEnabled() && qualityMode === 'experimental') setQualityMode('auto');
	});

	// The gateway announces tunnel ends (agent closed, consent denied, …).
	$effect(() =>
		live.on((e) => {
			if (e.type !== 'tunnel.closed') return;
			if (
				(phase.name === 'connecting' || phase.name === 'connected') &&
				phase.sessionId === e.sessionId
			) {
				closeInfo = { code: 4500, reason: e.reason };
			}
		})
	);

	// Always tear the session down when leaving the tab/page.
	$effect(() => () => {
		cancelRetry();
		stopQuality();
		closeInfo = { code: 1000, reason: 'user' };
		rfb?.disconnect();
		rfb = null;
	});
</script>

{#if !canRemote}
	<div role="alert" class="alert alert-soft">
		<ShieldAlert class="size-4" aria-hidden="true" />
		<span>{m.devices_rd_no_permission()}</span>
	</div>
{:else if !hasVnc}
	<div role="alert" class="alert alert-soft alert-warning">
		<MonitorOff class="size-4" aria-hidden="true" />
		<span>{displayServer === 'wayland' ? m.devices_rd_err_wayland() : m.devices_rd_no_vnc()}</span>
	</div>
{:else}
	<div class="flex flex-col gap-2">
		<!-- toolbar -->
		<div class="flex flex-wrap items-center gap-2 rounded-box border border-base-300 px-3 py-2">
			<span class="inline-flex items-center gap-1.5 text-sm" role="status" aria-live="polite">
				{#if phase.name === 'connected'}
					<span class="status status-success" aria-hidden="true"></span>{m.devices_rd_connected()}
					{#if sessionViewOnly}<span class="badge gap-1 badge-ghost badge-sm"
							><Eye class="size-3" aria-hidden="true" />{m.devices_rd_view_only()}</span
						>{/if}
					{#if sessionScale}<span
							class="badge badge-ghost font-mono badge-sm tabular-nums"
							title={m.devices_rd_quality()}>{sessionScale}</span
						>{/if}
					{#if qualityMode === 'auto'}<span
							class="badge gap-1 badge-ghost badge-sm"
							title={m.devices_rd_q_level_hint()}
							><Gauge class="size-3" aria-hidden="true" />{m.devices_rd_q_level({
								level: qualityLevel + 1
							})}</span
						>{/if}
				{:else if phase.name === 'reconnecting'}
					<span class="loading loading-xs loading-spinner" aria-hidden="true"
					></span>{m.devices_rd_reconnecting({
						attempt: phase.attempt,
						max: RETRY_DELAYS_MS.length
					})}
				{:else if phase.name === 'connecting' || phase.name === 'starting'}
					<span class="loading loading-xs loading-spinner" aria-hidden="true"
					></span>{m.devices_rd_connecting()}
				{:else if phase.name === 'ended'}
					<span
						class={['status', phase.problem ? 'status-error' : 'status-neutral']}
						aria-hidden="true"
					></span>
					{phase.problem ? m.devices_rd_failed() : m.devices_rd_ended()}
				{:else}
					<span class="status status-neutral" aria-hidden="true"></span>{m.devices_rd_idle()}
				{/if}
			</span>

			<div class="flex flex-wrap items-center gap-1.5 sm:ms-auto">
				<select
					class="select w-auto select-sm"
					aria-label={m.devices_rd_quality()}
					title={m.devices_rd_quality()}
					value={qualityMode}
					onchange={(e) => setQualityMode(e.currentTarget.value)}
				>
					<option value="auto">{m.devices_rd_q_auto()}</option>
					<option value="speed">{m.devices_rd_q_speed()}</option>
					<option value="balanced">{m.devices_rd_q_balanced()}</option>
					<option value="quality">{m.devices_rd_q_quality()}</option>
					{#if experimentalEnabled()}
						<option value="experimental">{m.devices_rd_q_experimental()}</option>
					{/if}
				</select>
				{#if active}
					<label class="label text-sm text-base-content">
						<input
							type="checkbox"
							class="toggle toggle-sm"
							bind:checked={localViewOnly}
							disabled={sessionViewOnly}
						/>
						{m.devices_rd_view_only()}
					</label>
					<button
						type="button"
						class="btn btn-sm"
						disabled={phase.name !== 'connected' || localViewOnly}
						onclick={() => rfb?.sendCtrlAltDel()}
					>
						<Keyboard class="size-4" aria-hidden="true" />
						<span>Ctrl+Alt+Del</span>
					</button>
					<button type="button" class="btn btn-sm" onclick={fullscreen}>
						<Maximize class="size-4" aria-hidden="true" />{m.devices_rd_fullscreen()}
					</button>
					<button type="button" class="btn btn-sm" onclick={disconnect}>
						<Unplug class="size-4" aria-hidden="true" />{phase.name === 'reconnecting'
							? m.common_cancel()
							: m.devices_rd_disconnect()}
					</button>
				{:else}
					<form
						method="POST"
						action="?/remote"
						class="flex flex-wrap items-center gap-2"
						use:enhance={() => {
							cancelRetry();
							sessionScale = startScale;
							sessionDepth = startDepth;
							phase = { name: 'starting' };
							return async ({ result }) => {
								if (result.type === 'success' && result.data?.remote) {
									const r = result.data.remote as {
										url: string;
										sessionId: string;
										viewOnly: boolean;
									};
									await connect(r.url, r.sessionId, r.viewOnly, sessionScale, sessionDepth);
								} else {
									const msg = result.type === 'failure' ? String(result.data?.message ?? '') : '';
									phase = {
										name: 'ended',
										problem: true,
										reason:
											msg === 'offline'
												? m.devices_rd_err_offline()
												: msg === 'no_vnc'
													? m.devices_rd_no_vnc()
													: m.devices_rd_err_start()
									};
								}
							};
						}}
					>
						<label class="label text-sm text-base-content">
							<input
								type="checkbox"
								name="viewOnly"
								class="toggle toggle-sm"
								bind:checked={startViewOnly}
							/>
							{m.devices_rd_view_only()}
						</label>
						<input type="hidden" name="scale" value={startScale ?? ''} />
						<input type="hidden" name="depth" value={startDepth ?? ''} />
						<button class="btn btn-primary btn-sm" disabled={!online || phase.name === 'starting'}>
							<MonitorPlay class="size-4" aria-hidden="true" />
							{phase.name === 'ended' ? m.devices_rd_reconnect() : m.devices_rd_start()}
						</button>
					</form>
				{/if}
			</div>
		</div>

		{#if phase.name === 'ended' && phase.problem}
			<div role="alert" class="alert alert-soft alert-error">
				<PlugZap class="size-4" aria-hidden="true" />
				<span>{phase.reason}</span>
			</div>
		{/if}
		{#if !online && !active}
			<div role="alert" class="alert alert-soft alert-warning">
				<MonitorOff class="size-4" aria-hidden="true" />
				<span>{m.devices_rd_err_offline()}</span>
			</div>
		{/if}

		<!-- the board: a 16:9 frame with a chalk tray, like everywhere else in the console -->
		<div bind:this={frame} class="bg-base-100">
			<div
				class="relative aspect-video w-full overflow-hidden rounded-sm border-4 border-base-content/70 bg-neutral"
				aria-label={m.devices_rd_screen({ name: deviceName })}
				role="region"
				id="{uid}-screen"
			>
				<div bind:this={screen} class="absolute inset-0"></div>
				{#if phase.name === 'reconnecting'}
					<div
						class="absolute inset-0 grid place-items-center bg-neutral/60 p-4 text-center text-sm text-neutral-content/80"
					>
						<span class="loading loading-md loading-spinner" aria-hidden="true"></span>
					</div>
				{:else if !active}
					<div
						class="absolute inset-0 grid place-items-center bg-[repeating-linear-gradient(135deg,transparent_0_8px,color-mix(in_oklch,var(--color-neutral-content)_10%,transparent)_8px_10px)] p-4 text-center text-sm text-neutral-content/80"
					>
						{online ? m.devices_rd_hint() : m.devices_rd_err_offline()}
					</div>
				{/if}
			</div>
			<div class="mx-auto h-1.5 w-3/4 rounded-b bg-base-content/25" aria-hidden="true"></div>
		</div>
		<p class="text-xs text-base-content/70">{m.devices_rd_notice({ id: deviceId.slice(0, 8) })}</p>
	</div>
{/if}
