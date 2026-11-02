<!--
  Remote desktop over the gateway tunnel. The web app signs a 60 s ticket (form action ?/remote),
  the browser opens wss://gateway/tunnel?ticket=…, and noVNC speaks RFB over that socket.
  Picture quality adapts to how fast updates arrive (rdQuality.ts), and a dropped session
  reconnects by itself a few times before giving up.
-->
<script lang="ts">
	import {
		BellRing,
		Eye,
		Gauge,
		Keyboard,
		Maximize,
		MonitorOff,
		MonitorPlay,
		PlugZap,
		PointerOff,
		ShieldAlert,
		SquareTerminal,
		Unplug
	} from '@lucide/svelte';
	import type RFB from '@novnc/novnc';
	import { untrack } from 'svelte';
	import { deserialize, enhance } from '$app/forms';
	import { m } from '$lib/paraglide/messages';
	import { live } from '$lib/realtime.svelte';
	import { toasts } from '$lib/toast.svelte';
	import {
		createQualityController,
		DEFAULT_LEVEL,
		isQualityMode,
		levelForMode,
		scaleForLevel,
		settingsForMode,
		type QualityController,
		type QualityMode
	} from './rdQuality';
	import TerminalTab from './TerminalTab.svelte';
	import { explainTunnelClose as explain, isRetryableClose } from './tunnel';

	let {
		deviceId,
		deviceName,
		online,
		hasVnc,
		hasPty,
		displayServer,
		canRemote,
		canTerminal
	}: {
		deviceId: string;
		deviceName: string;
		online: boolean;
		hasVnc: boolean;
		hasPty: boolean;
		displayServer: string | null;
		canRemote: boolean;
		canTerminal: boolean;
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
	// A board reboot, a Wi-Fi blip or a gateway restart should not force a manual reconnect: keep
	// trying with a capped backoff for a couple of minutes before giving up.
	const RETRY_DELAYS_MS = [1000, 2000, 3000, 5000, 8000, 13_000, 21_000, 30_000];
	// Only a session that stays up this long earns a fresh retry budget. Otherwise a flapping link
	// would reset the backoff on every short-lived connection and hammer the board.
	const STABLE_RESET_MS = 10_000;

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
	// Bumped for every new session: late socket/noVNC events from an old session must never touch
	// the current one. Without this, a stale 'disconnect' could tear down the session that just
	// replaced it.
	let generation = 0;
	let stableTimer: ReturnType<typeof setTimeout> | null = null;
	// Resolution the current session transmits at (null = native); "1280x720" on slow links.
	let sessionScale = $state<string | null>(null);
	let switching = false;
	// Touch lock: the board's own touch panel stops producing pointer events while it is on, so a
	// student standing at the screen cannot fight the remote control. Sent as a regular command
	// (audited) and turned back on when the session ends.
	let touchLocked = $state(false);
	let touchBusy = $state(false);
	let notifyBusy = $state(false);
	// The terminal docks next to the screen instead of covering it, so both stay usable at once.
	// noVNC resizes through a ResizeObserver on its own container, so the split rescales by itself.
	let terminalOpen = $state(false);
	let terminalPane = $state<HTMLDivElement>();

	// Below the split breakpoint the terminal stacks under the board: bring it into view.
	$effect(() => {
		if (!terminalOpen || !terminalPane) return;
		if (window.matchMedia('(max-width: 1023px)').matches) {
			terminalPane.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
		}
	});
	// Set when the retry budget runs out, so a returning network can revive the session.
	let revive: { viewOnly: boolean; lost: string } | null = null;

	const active = $derived(
		phase.name === 'connecting' || phase.name === 'connected' || phase.name === 'reconnecting'
	);

	// A new session starts at the resolution its mode implies. Auto always starts native; only an
	// automatic retry may start lower (see retry()).
	const startScale = $derived(
		qualityMode === 'auto' ? null : scaleForLevel(levelForMode(qualityMode, qualityLevel))
	);

	function applyQuality(client: RFB, level: number) {
		const settings = settingsForMode(qualityMode, level);
		client.qualityLevel = settings.quality;
		client.compressionLevel = settings.compression;
	}

	function setQualityMode(mode: string) {
		if (!isQualityMode(mode)) return;
		const previous = qualityMode;
		qualityMode = mode;
		try {
			localStorage.setItem(QUALITY_KEY, mode);
		} catch {
			// storage blocked: the choice just won't survive a reload
		}
		quality?.setMode(mode, performance.now());
		// x11vnc fixes the framebuffer scale at startup, so a fixed mode with a different scale
		// needs a fresh session. Auto never reopens on its own: it only tunes noVNC's encoders.
		if (phase.name === 'connected' && !switching) {
			const target = scaleForLevel(levelForMode(mode, qualityLevel));
			if (target !== sessionScale) void reopen(target, previous);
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

	// Drop the live noVNC client. Bumping the generation makes its late events inert.
	function closeSession() {
		generation++;
		if (stableTimer) clearTimeout(stableTimer);
		stableTimer = null;
		stopQuality();
		const old = rfb;
		rfb = null;
		old?.disconnect();
	}

	// Re-open the tunnel at a different transmitted resolution (a toolbar mode change). The new
	// session is requested first: if that fails, the current picture keeps running untouched.
	async function reopen(target: string | null, previous: QualityMode) {
		if (!active || switching || phase.name !== 'connected') return;
		switching = true;
		try {
			const r = await requestSession(localViewOnly, target);
			// The user may have disconnected (or the page may have navigated) while the action ran.
			if (phase.name !== 'connected') return;
			if (r === null) {
				qualityMode = previous;
				quality?.setMode(previous, performance.now());
				try {
					localStorage.setItem(QUALITY_KEY, previous);
				} catch {
					// storage blocked: nothing to roll back
				}
				return;
			}
			closeSession();
			if (r === 'offline') {
				revive = null;
				phase = { name: 'ended', reason: m.devices_rd_err_offline(), problem: true };
				return;
			}
			await connect(r.url, r.sessionId, r.viewOnly, target);
		} finally {
			switching = false;
		}
	}

	async function requestSession(
		viewOnly: boolean,
		scale: string | null
	): Promise<RemoteResult | 'offline' | null> {
		const body = new FormData();
		if (viewOnly) body.set('viewOnly', 'on');
		if (scale) body.set('scale', scale);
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
			releaseTouch();
			// Keep the intent around so a returning network can revive the session by itself.
			revive = { viewOnly, lost };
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
				const r = await requestSession(viewOnly, sessionScale);
				if (phase.name !== 'reconnecting') return;
				if (r === 'offline') {
					// The board's agent may be reconnecting: the device row flips offline for a moment.
					// Keep the retry budget going instead of asking the user to click reconnect.
					retry(viewOnly, m.devices_rd_err_offline());
				} else if (r) await connect(r.url, r.sessionId, r.viewOnly, sessionScale);
				else retry(viewOnly, lost);
			},
			RETRY_DELAYS_MS[retries - 1]
		);
	}

	async function connect(url: string, sessionId: string, viewOnly: boolean, scale: string | null) {
		closeSession();
		const gen = ++generation;
		closeInfo = null;
		phase = { name: 'connecting', sessionId };
		sessionViewOnly = viewOnly;
		localViewOnly = viewOnly;
		sessionScale = scale;
		let everConnected = false;

		// Load noVNC *before* opening the socket: if the socket closed while a dynamic import was
		// still running, noVNC would never see the close event and the UI would sit on "connecting".
		const mod = await import('@novnc/novnc').catch(() => null);
		if (gen !== generation || phase.name !== 'connecting') return;
		if (!mod || !screen) {
			phase = { name: 'ended', reason: m.devices_rd_err_start(), problem: true };
			return;
		}
		const RFBClass = mod.default;

		const ws = new WebSocket(url);
		ws.binaryType = 'arraybuffer';
		ws.addEventListener('close', (ev) => {
			if (gen === generation) closeInfo = { code: ev.code, reason: ev.reason };
		});

		let client: RFB;
		try {
			client = new RFBClass(screen, ws, { shared: true });
		} catch {
			ws.close();
			if (gen === generation) {
				phase = { name: 'ended', reason: m.devices_rd_err_start(), problem: true };
			}
			return;
		}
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
			if (gen !== generation) return;
			everConnected = true;
			revive = null;
			phase = { name: 'connected', sessionId };
			client.focus();
			if (stableTimer) clearTimeout(stableTimer);
			stableTimer = setTimeout(() => {
				stableTimer = null;
				if (gen === generation) retries = 0;
			}, STABLE_RESET_MS);
		});
		client.addEventListener('securityfailure', (ev) => {
			if (gen !== generation) return;
			const detail = (ev as CustomEvent<{ reason?: string }>).detail;
			closeInfo = { code: 4500, reason: detail?.reason ?? 'security failure' };
		});
		client.addEventListener('credentialsrequired', () => {
			if (gen !== generation) return;
			closeInfo = { code: 4500, reason: 'credentials required' };
			client.disconnect();
		});
		client.addEventListener('disconnect', () => {
			// A late event from a session we have already replaced is harmless.
			if (gen !== generation) return;
			rfb = null;
			if (stableTimer) {
				clearTimeout(stableTimer);
				stableTimer = null;
			}
			if (quality === ctl) stopQuality();
			if (switching || phase.name === 'ended') return;
			// The socket's close event can land just after RFB's disconnect.
			setTimeout(() => {
				if (gen !== generation || phase.name === 'ended') return;
				const info = closeInfo ?? { code: 1006, reason: '' };
				const { text, problem } = explain(info.code, info.reason, everConnected);
				if (isRetryableClose(info.code, info.reason)) {
					retry(viewOnly, text);
				} else {
					cancelRetry();
					revive = null;
					releaseTouch();
					phase = { name: 'ended', reason: text, problem };
				}
			}, 50);
		});
		rfb = client;
	}

	function disconnect() {
		cancelRetry();
		revive = null;
		closeSession();
		releaseTouch();
		phase = { name: 'ended', reason: m.devices_rd_ended(), problem: false };
	}

	/** Announce the session on the board. Nothing is shown automatically: the teacher only learns
	 *  about remote support when the technician asks for it. */
	async function announce() {
		if (notifyBusy) return;
		notifyBusy = true;
		try {
			const res = await fetch('/api/commands', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					kind: 'message',
					args: {
						title: m.devices_rd_notify_title(),
						body: m.devices_rd_notify_body(),
						style: 'toast',
						durationSec: 10
					},
					target: { deviceIds: [deviceId] }
				})
			});
			if (!res.ok) {
				toasts.push('error', m.cmd_error_toast({ error: await res.text() }));
				return;
			}
			toasts.push('success', m.devices_rd_notified());
		} catch {
			toasts.push('error', m.cmd_error_toast({ error: 'network' }));
		} finally {
			notifyBusy = false;
		}
	}

	/** Disable or re-enable the board's touch panel through a regular (audited) command. */
	async function setTouchLock(next: boolean) {
		if (touchBusy) return;
		touchBusy = true;
		try {
			const res = await fetch('/api/commands', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					kind: next ? 'touch_lock' : 'touch_unlock',
					args: {},
					target: { deviceIds: [deviceId] }
				})
			});
			if (!res.ok) {
				toasts.push('error', m.cmd_error_toast({ error: await res.text() }));
				return;
			}
			const { commandIds } = (await res.json()) as { commandIds: string[] };
			// Show the new state right away, then undo it if the board says it could not.
			touchLocked = next;
			const outcome = await commandOutcome(commandIds[0]);
			if (!outcome.ok) {
				touchLocked = !next;
				toasts.push('error', m.cmd_error_toast({ error: outcome.error ?? 'failed' }));
			}
		} catch {
			toasts.push('error', m.cmd_error_toast({ error: 'network' }));
		} finally {
			touchBusy = false;
		}
	}

	/** Poll a command briefly: the board answers in well under a second when it is online. */
	async function commandOutcome(commandId: string): Promise<{ ok: boolean; error?: string }> {
		for (let attempt = 0; attempt < 5; attempt++) {
			await new Promise((r) => setTimeout(r, 600));
			try {
				const res = await fetch(`/api/devices/${deviceId}/commands/${commandId}`);
				if (!res.ok) continue;
				const c = (await res.json()) as {
					status: string;
					result?: { error?: string | null } | null;
				};
				if (c.status === 'succeeded') return { ok: true };
				if (['failed', 'expired', 'cancelled'].includes(c.status))
					return { ok: false, error: c.result?.error ?? c.status };
			} catch {
				// transient: try again
			}
		}
		// Offline board: the command is queued and will apply when it connects.
		return { ok: true };
	}

	/**
	 * Give the panel back when the session ends. `keepalive` lets the request survive the
	 * navigation that is tearing this component down.
	 */
	function releaseTouch() {
		if (!touchLocked) return;
		touchLocked = false;
		void fetch('/api/commands', {
			method: 'POST',
			keepalive: true,
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				kind: 'touch_unlock',
				args: {},
				target: { deviceIds: [deviceId] }
			})
		}).catch(() => {});
	}

	function fullscreen() {
		if (document.fullscreenElement) document.exitFullscreen();
		else frame?.requestFullscreen().catch(() => {});
	}

	// Reopen the session by itself when the network, the tab or the board comes back after the
	// retry budget has run out.
	function kick() {
		if (!revive || phase.name !== 'ended') return;
		const { viewOnly, lost } = revive;
		revive = null;
		retries = 0;
		retry(viewOnly, lost);
	}

	$effect(() => {
		if (rfb) rfb.viewOnly = localViewOnly;
	});

	// A board whose agent reconnects after an outage can be reopened without a click.
	$effect(() => {
		if (online) untrack(kick);
	});

	$effect(() => {
		try {
			const saved = localStorage.getItem(QUALITY_KEY);
			if (isQualityMode(saved)) qualityMode = saved;
		} catch {
			// storage blocked: stay on auto
		}
	});

	// The gateway announces tunnel ends (agent closed, consent denied, …). The WebSocket's own
	// close event usually lands first; fill in the reason only when it has not.
	$effect(() =>
		live.on((e) => {
			if (e.type !== 'tunnel.closed' || closeInfo) return;
			if (
				(phase.name === 'connecting' || phase.name === 'connected') &&
				phase.sessionId === e.sessionId
			) {
				closeInfo = { code: 1006, reason: e.reason };
			}
		})
	);

	// After the retry budget is spent, a returning network (or a laptop/tab waking up) is a good
	// moment to try once more.
	$effect(() => {
		const onOnline = () => kick();
		const onVisible = () => {
			if (document.visibilityState === 'visible') kick();
		};
		window.addEventListener('online', onOnline);
		document.addEventListener('visibilitychange', onVisible);
		return () => {
			window.removeEventListener('online', onOnline);
			document.removeEventListener('visibilitychange', onVisible);
		};
	});

	// Always tear the session down when leaving the tab/page.
	$effect(() => () => {
		cancelRetry();
		closeSession();
		releaseTouch();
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
					{#if touchLocked}<span class="badge gap-1 badge-sm badge-warning"
							><PointerOff class="size-3" aria-hidden="true" />{m.devices_rd_touch_locked()}</span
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
					<label class="label text-sm text-base-content" title={m.devices_rd_touch_hint()}>
						<input
							type="checkbox"
							class="toggle toggle-sm"
							checked={touchLocked}
							disabled={touchBusy || phase.name !== 'connected'}
							onchange={(e) => void setTouchLock(e.currentTarget.checked)}
						/>
						<PointerOff class="size-4" aria-hidden="true" />
						{m.devices_rd_touch_lock()}
					</label>
					<button
						type="button"
						class="btn btn-sm"
						disabled={notifyBusy || phase.name !== 'connected'}
						onclick={announce}
					>
						<BellRing class="size-4" aria-hidden="true" />
						{m.devices_rd_notify()}
					</button>
					{#if canTerminal && hasPty}
						<button
							type="button"
							class="btn btn-sm"
							disabled={!online}
							onclick={() => (terminalOpen = true)}
						>
							<SquareTerminal class="size-4" aria-hidden="true" />
							{m.devices_term_start()}
						</button>
					{/if}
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
							revive = null;
							sessionScale = startScale;
							phase = { name: 'starting' };
							return async ({ result }) => {
								if (result.type === 'success' && result.data?.remote) {
									const r = result.data.remote as {
										url: string;
										sessionId: string;
										viewOnly: boolean;
									};
									await connect(r.url, r.sessionId, r.viewOnly, sessionScale);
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

		<!-- Split view: the board on the left, the terminal docked on the right. -->
		<div class="flex flex-col gap-3 lg:flex-row lg:items-start">
			<div class={['w-full min-w-0', terminalOpen && 'lg:flex-1']}>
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
				<p class="mt-1 text-xs text-base-content/70">
					{m.devices_rd_notice({ id: deviceId.slice(0, 8) })}
				</p>
			</div>

			{#if terminalOpen}
				<div bind:this={terminalPane} class="w-full min-w-0 lg:flex-1">
					<div class="mb-2 flex items-center justify-between gap-2">
						<h2 class="text-sm font-semibold">{m.devices_tab_terminal()} · {deviceName}</h2>
						<button
							type="button"
							class="btn btn-ghost btn-sm"
							onclick={() => (terminalOpen = false)}
						>
							{m.common_close()}
						</button>
					</div>
					<TerminalTab {deviceId} {deviceName} {online} {hasPty} {canTerminal} autoStart />
				</div>
			{/if}
		</div>
	</div>
{/if}
