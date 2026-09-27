<!--
  Remote desktop over the gateway tunnel. The web app signs a 60 s ticket (form action ?/remote),
  the browser opens wss://gateway/tunnel?ticket=…, and noVNC speaks RFB over that socket.
-->
<script lang="ts">
	import {
		Eye,
		Keyboard,
		Maximize,
		MonitorOff,
		MonitorPlay,
		PlugZap,
		ShieldAlert,
		Unplug
	} from '@lucide/svelte';
	import type RFB from '@novnc/novnc';
	import { enhance } from '$app/forms';
	import { m } from '$lib/paraglide/messages';
	import { live } from '$lib/realtime.svelte';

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
		| { name: 'ended'; reason: string; problem: boolean };

	const uid = $props.id();
	let phase = $state<Phase>({ name: 'idle' });
	let startViewOnly = $state(false);
	let sessionViewOnly = $state(false);
	let localViewOnly = $state(false);
	let frame = $state<HTMLDivElement>();
	let screen = $state<HTMLDivElement>();
	let rfb: RFB | null = null;
	let closeInfo: { code: number; reason: string } | null = null;

	const active = $derived(phase.name === 'connecting' || phase.name === 'connected');

	/** Map gateway/agent close codes and reasons to something a technician can act on. */
	function explain(
		code: number,
		reason: string,
		everConnected: boolean
	): { text: string; problem: boolean } {
		if (code === 1000 && !reason) return { text: m.devices_rd_ended(), problem: false };
		if (reason === 'browser_closed' || reason === 'user')
			return { text: m.devices_rd_ended(), problem: false };
		if (code === 4404 || reason === 'device offline')
			return { text: m.devices_rd_err_offline(), problem: true };
		if (code === 4409) return { text: m.devices_rd_err_busy(), problem: true };
		if (reason.includes('wayland_unsupported'))
			return { text: m.devices_rd_err_wayland(), problem: true };
		if (code === 4500 || reason.includes('refused') || reason.includes('denied'))
			return { text: m.devices_rd_err_refused({ reason: reason || '—' }), problem: true };
		if (code === 4401 || code === 4403) return { text: m.devices_rd_err_ticket(), problem: true };
		if (!everConnected) return { text: m.devices_rd_err_unreachable(), problem: true };
		return { text: m.devices_rd_err_lost({ reason: reason || String(code) }), problem: true };
	}

	async function connect(url: string, sessionId: string, viewOnly: boolean) {
		phase = { name: 'connecting', sessionId };
		sessionViewOnly = viewOnly;
		localViewOnly = viewOnly;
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
		client.addEventListener('connect', () => {
			everConnected = true;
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
			if (phase.name === 'ended') return;
			// The socket's close event can land just after RFB's disconnect.
			setTimeout(() => {
				if (phase.name === 'ended') return;
				const info = closeInfo ?? { code: 1006, reason: '' };
				const { text, problem } = explain(info.code, info.reason, everConnected);
				phase = { name: 'ended', reason: text, problem };
			}, 50);
		});
		rfb = client;
	}

	function disconnect() {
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
						<Unplug class="size-4" aria-hidden="true" />{m.devices_rd_disconnect()}
					</button>
				{:else}
					<form
						method="POST"
						action="?/remote"
						class="flex flex-wrap items-center gap-2"
						use:enhance={() => {
							phase = { name: 'starting' };
							return async ({ result }) => {
								if (result.type === 'success' && result.data?.remote) {
									const r = result.data.remote as {
										url: string;
										sessionId: string;
										viewOnly: boolean;
									};
									await connect(r.url, r.sessionId, r.viewOnly);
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
				{#if !active}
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
