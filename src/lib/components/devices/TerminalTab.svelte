<!--
  Web terminal: a root shell on the board over the gateway tunnel, like SSH. The web app signs a
  60 s ticket (form action ?/terminal), the browser opens wss://gateway/tunnel?ticket=… and
  xterm.js talks to the agent's PTY. Browser -> agent messages are typed (keystrokes / resize,
  see encodePtyInput/encodePtyResize); agent -> browser is raw terminal output.
-->
<script lang="ts">
	import { Maximize, PlugZap, ShieldAlert, SquareTerminal, Unplug } from '@lucide/svelte';
	import type { FitAddon } from '@xterm/addon-fit';
	import type { Terminal } from '@xterm/xterm';
	import '@xterm/xterm/css/xterm.css';
	import { enhance } from '$app/forms';
	import { m } from '$lib/paraglide/messages';
	import { encodePtyInput, encodePtyResize } from '$lib/protocol';
	import { live } from '$lib/realtime.svelte';
	import { explainTunnelClose } from './tunnel';

	let {
		deviceId,
		deviceName,
		online,
		hasPty,
		canTerminal,
		autoStart = false
	}: {
		deviceId: string;
		deviceName: string;
		online: boolean;
		hasPty: boolean;
		canTerminal: boolean;
		/** Start the shell as soon as the component can (used by the split view). */
		autoStart?: boolean;
	} = $props();

	type Phase =
		| { name: 'idle' }
		| { name: 'starting' }
		| { name: 'connecting'; sessionId: string }
		| { name: 'connected'; sessionId: string }
		| { name: 'ended'; reason: string; problem: boolean };

	let phase = $state<Phase>({ name: 'idle' });
	let frame = $state<HTMLDivElement>();
	let host = $state<HTMLDivElement>();
	// `$state.raw`: xterm's Terminal is a class instance and must not be proxied.
	let term = $state.raw<Terminal | null>(null);
	let startForm = $state<HTMLFormElement>();
	let fit: FitAddon | null = null;
	let ws: WebSocket | null = null;
	let closeInfo: { code: number; reason: string } | null = null;
	const utf8 = new TextEncoder();

	const active = $derived(phase.name === 'connecting' || phase.name === 'connected');

	function send(bytes: Uint8Array<ArrayBuffer>) {
		if (ws?.readyState === WebSocket.OPEN) ws.send(bytes);
	}

	/** xterm.js wants rgb/hex; daisyUI theme colours are oklch, so let a canvas convert them. */
	function cssColor(el: HTMLElement, variable: string, fallback: string): string {
		const value = getComputedStyle(el).getPropertyValue(variable).trim();
		const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
		if (!value || !ctx) return fallback;
		ctx.fillStyle = value;
		ctx.fillRect(0, 0, 1, 1);
		const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
		return `rgb(${r}, ${g}, ${b})`;
	}

	async function createTerminal(el: HTMLDivElement) {
		const [{ Terminal }, { FitAddon }] = await Promise.all([
			import('@xterm/xterm'),
			import('@xterm/addon-fit')
		]);
		const t = new Terminal({
			cursorBlink: true,
			disableStdin: true,
			fontFamily: getComputedStyle(el).fontFamily,
			fontSize: 14,
			scrollback: 5000,
			theme: {
				background: cssColor(el, '--color-neutral', '#1d232a'),
				foreground: cssColor(el, '--color-neutral-content', '#e5e7eb'),
				cursor: cssColor(el, '--color-primary', '#e5e7eb')
			}
		});
		const f = new FitAddon();
		t.loadAddon(f);
		t.open(el);
		f.fit();
		t.onData((d) => send(encodePtyInput(utf8.encode(d))));
		t.onBinary((d) => send(encodePtyInput(Uint8Array.from(d, (c) => c.charCodeAt(0) & 0xff))));
		t.onResize(({ cols, rows }) => send(encodePtyResize(cols, rows)));
		return { t, f };
	}

	// Create the terminal with its host element, keep it fitted, dispose it with the tab.
	$effect(() => {
		const el = host;
		if (!el) return;
		let disposed = false;
		let observer: ResizeObserver | null = null;
		void createTerminal(el).then(({ t, f }) => {
			if (disposed) return t.dispose();
			term = t;
			fit = f;
			observer = new ResizeObserver(() => fit?.fit());
			observer.observe(el);
		});
		return () => {
			disposed = true;
			observer?.disconnect();
			term?.dispose();
			term = fit = null;
		};
	});

	function connect(url: string, sessionId: string) {
		phase = { name: 'connecting', sessionId };
		closeInfo = null;
		let everConnected = false;

		const s = new WebSocket(url);
		s.binaryType = 'arraybuffer';
		ws = s;
		s.addEventListener('open', () => {
			everConnected = true;
			phase = { name: 'connected', sessionId };
			if (term) {
				term.options.disableStdin = false;
				term.focus();
			}
		});
		s.addEventListener('message', (ev) => {
			if (ev.data instanceof ArrayBuffer) term?.write(new Uint8Array(ev.data));
		});
		s.addEventListener('close', (ev) => {
			if (ws === s) ws = null;
			if (term) term.options.disableStdin = true;
			const info = closeInfo ?? { code: ev.code, reason: ev.reason };
			const { text, problem } = explainTunnelClose(info.code, info.reason, everConnected);
			phase = { name: 'ended', reason: text, problem };
		});
	}

	function disconnect() {
		closeInfo = { code: 1000, reason: 'user' };
		ws?.close(1000, 'user');
	}

	// The remote desktop's split view opens this component with autoStart: run the normal start
	// form once xterm exists, so one click gets the user a shell. Never restarts a failed/ended
	// session on its own.
	$effect(() => {
		if (!autoStart || phase.name !== 'idle') return;
		if (!online || !hasPty || !canTerminal) return;
		if (!term || !startForm) return;
		const t = setTimeout(() => startForm?.requestSubmit(), 50);
		return () => clearTimeout(t);
	});

	function fullscreen() {
		if (document.fullscreenElement) document.exitFullscreen();
		else frame?.requestFullscreen().catch(() => {});
		term?.focus();
	}

	// The gateway announces tunnel ends (agent refused, shell exited, …).
	$effect(() =>
		live.on((e) => {
			if (e.type !== 'tunnel.closed') return;
			if (
				(phase.name === 'connecting' || phase.name === 'connected') &&
				phase.sessionId === e.sessionId &&
				!closeInfo
			) {
				closeInfo = { code: 4500, reason: e.reason };
			}
		})
	);

	// Always end the shell when leaving the tab/page.
	$effect(() => () => {
		closeInfo = { code: 1000, reason: 'user' };
		ws?.close(1000, 'user');
		ws = null;
	});
</script>

{#if !canTerminal}
	<div role="alert" class="alert alert-soft">
		<ShieldAlert class="size-4" aria-hidden="true" />
		<span>{m.devices_term_no_permission()}</span>
	</div>
{:else if !hasPty}
	<div role="alert" class="alert alert-soft alert-warning">
		<SquareTerminal class="size-4" aria-hidden="true" />
		<span>{m.devices_term_no_pty()}</span>
	</div>
{:else}
	<div class="flex flex-col gap-2">
		<!-- toolbar -->
		<div class="flex flex-wrap items-center gap-2 rounded-box border border-base-300 px-3 py-2">
			<span class="inline-flex items-center gap-1.5 text-sm" role="status" aria-live="polite">
				{#if phase.name === 'connected'}
					<span class="status status-success" aria-hidden="true"></span>{m.devices_rd_connected()}
				{:else if phase.name === 'connecting' || phase.name === 'starting'}
					<span class="loading loading-xs loading-spinner" aria-hidden="true"
					></span>{m.devices_rd_connecting()}
				{:else if phase.name === 'ended'}
					<span
						class={['status', phase.problem ? 'status-error' : 'status-neutral']}
						aria-hidden="true"
					></span>
					{phase.problem ? m.devices_rd_failed() : phase.reason}
				{:else}
					<span class="status status-neutral" aria-hidden="true"></span>{m.devices_rd_idle()}
				{/if}
			</span>
			<span class="badge badge-soft font-mono badge-sm badge-warning">{m.devices_term_root()}</span>

			<div class="flex flex-wrap items-center gap-1.5 sm:ms-auto">
				{#if active}
					<button type="button" class="btn btn-sm" onclick={fullscreen}>
						<Maximize class="size-4" aria-hidden="true" />{m.devices_rd_fullscreen()}
					</button>
					<button type="button" class="btn btn-sm" onclick={disconnect}>
						<Unplug class="size-4" aria-hidden="true" />{m.devices_rd_disconnect()}
					</button>
				{:else}
					<form
						bind:this={startForm}
						method="POST"
						action="?/terminal"
						use:enhance={({ formData, cancel }) => {
							if (!term) return cancel();
							term.reset();
							fit?.fit();
							formData.set('cols', String(term.cols));
							formData.set('rows', String(term.rows));
							phase = { name: 'starting' };
							return async ({ result }) => {
								if (result.type === 'success' && result.data?.terminal) {
									const r = result.data.terminal as { url: string; sessionId: string };
									connect(r.url, r.sessionId);
								} else {
									const msg = result.type === 'failure' ? String(result.data?.message ?? '') : '';
									phase = {
										name: 'ended',
										problem: true,
										reason:
											msg === 'offline'
												? m.devices_rd_err_offline()
												: msg === 'no_pty'
													? m.devices_term_no_pty()
													: m.devices_term_err_start()
									};
								}
							};
						}}
					>
						<button class="btn btn-primary btn-sm" disabled={!online || phase.name === 'starting'}>
							<SquareTerminal class="size-4" aria-hidden="true" />
							{phase.name === 'ended' ? m.devices_rd_reconnect() : m.devices_term_start()}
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

		<div
			bind:this={frame}
			class="relative overflow-hidden rounded-box border border-base-300 bg-neutral p-2"
			role="region"
			aria-label={m.devices_term_screen({ name: deviceName })}
		>
			<div bind:this={host} class="h-[65vh] min-h-64 font-mono [:fullscreen_&]:h-full"></div>
			{#if phase.name === 'idle' || (!online && !active)}
				<div
					class="absolute inset-0 grid place-items-center bg-neutral/85 p-4 text-center text-sm text-neutral-content/80"
				>
					{online ? m.devices_term_hint() : m.devices_rd_err_offline()}
				</div>
			{/if}
		</div>
		<p class="text-xs text-base-content/70">
			{m.devices_term_notice({ id: deviceId.slice(0, 8) })}
		</p>
	</div>
{/if}
