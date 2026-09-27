<script lang="ts">
	import {
		BellOff,
		Check,
		CircleAlert,
		LogIn,
		LogOut,
		Power,
		PowerOff,
		Usb,
		Activity
	} from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { invalidate } from '$app/navigation';
	import SeverityBadge from '$lib/components/SeverityBadge.svelte';
	import { dateTime, relativeTime } from '$lib/format';
	import { m } from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import { live } from '$lib/realtime.svelte';
	import { toasts } from '$lib/toast.svelte';

	type EventRow = { id: number; ts: Date; kind: string; message: string };
	type AlertRow = {
		id: string;
		status: 'open' | 'acknowledged' | 'resolved';
		severity: string;
		message: string;
		openedAt: Date;
		acknowledgedAt: Date | null;
		acknowledgedBy: string | null;
		ruleName: string;
		ruleKind: string;
	};

	let {
		deviceId,
		events,
		alerts,
		canAck
	}: { deviceId: string; events: EventRow[]; alerts: AlertRow[]; canAck: boolean } = $props();

	const uid = $props.id();
	let timer: ReturnType<typeof setTimeout> | undefined;

	$effect(() =>
		live.on((e) => {
			if ((e.type === 'device.event' || e.type === 'alert') && e.deviceId === deviceId) {
				clearTimeout(timer);
				timer = setTimeout(() => invalidate((url) => url.pathname === `/devices/${deviceId}`), 500);
			}
		})
	);

	const eventLabel: Record<string, () => string> = {
		boot: m.devices_ev_boot,
		shutdown: m.devices_ev_shutdown,
		login: m.devices_ev_login,
		logout: m.devices_ev_logout,
		usb_insert: m.devices_ev_usb_insert,
		usb_remove: m.devices_ev_usb_remove,
		agent_error: m.devices_ev_agent_error
	};

	/** Group the timeline by calendar day, newest first. */
	const days = $derived.by(() => {
		const out: { day: string; items: EventRow[] }[] = [];
		const fmt = new Intl.DateTimeFormat(getLocale(), { dateStyle: 'full' });
		for (const e of events) {
			const day = fmt.format(new Date(e.ts));
			const last = out.at(-1);
			if (last && last.day === day) last.items.push(e);
			else out.push({ day, items: [e] });
		}
		return out;
	});

	function time(d: Date) {
		return new Intl.DateTimeFormat(getLocale(), { timeStyle: 'short' }).format(new Date(d));
	}
</script>

<div class="grid gap-4 lg:grid-cols-5">
	<section
		class="min-w-0 rounded-box border border-base-300 lg:col-span-2"
		aria-labelledby="{uid}-alerts"
	>
		<h2
			id="{uid}-alerts"
			class="flex items-center gap-2 border-b border-base-300 px-3 py-2 text-sm font-semibold"
		>
			{m.devices_alerts_title()}
			<span class="badge badge-ghost font-mono badge-sm tabular-nums">{alerts.length}</span>
		</h2>
		{#if alerts.length === 0}
			<div
				class="flex flex-col items-center gap-1 px-3 py-8 text-center text-sm text-base-content/70"
			>
				<BellOff class="size-6" aria-hidden="true" />
				{m.devices_alerts_none()}
			</div>
		{:else}
			<ul class="list">
				{#each alerts as a (a.id)}
					<li class="list-row items-start gap-2 px-3 py-2">
						<SeverityBadge severity={a.severity} />
						<div class="min-w-0">
							<div class="text-sm font-medium">{a.message}</div>
							<div class="text-xs text-base-content/70">
								{a.ruleName} · {m.devices_alert_opened({ when: relativeTime(a.openedAt) })}
							</div>
							{#if a.status === 'acknowledged'}
								<div class="mt-0.5 inline-flex items-center gap-1 text-xs text-base-content/80">
									<Check class="size-3.5" aria-hidden="true" />
									{m.devices_alert_acked_by({
										who: a.acknowledgedBy ?? '—',
										when: dateTime(a.acknowledgedAt)
									})}
								</div>
							{/if}
						</div>
						{#if canAck && a.status === 'open'}
							<form
								method="POST"
								action="?/ack"
								use:enhance={() =>
									async ({ result, update }) => {
										if (result.type === 'success') toasts.push('success', m.devices_alert_acked());
										else toasts.push('error', m.devices_alert_ack_failed());
										await update();
									}}
							>
								<input type="hidden" name="alertId" value={a.id} />
								<button class="btn btn-xs">{m.devices_alert_ack()}</button>
							</form>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
	</section>

	<section
		class="min-w-0 rounded-box border border-base-300 lg:col-span-3"
		aria-labelledby="{uid}-events"
	>
		<h2 id="{uid}-events" class="border-b border-base-300 px-3 py-2 text-sm font-semibold">
			{m.devices_events_title()}
		</h2>
		{#if events.length === 0}
			<div
				class="flex flex-col items-center gap-1 px-3 py-8 text-center text-sm text-base-content/70"
			>
				<Activity class="size-6" aria-hidden="true" />
				{m.devices_events_none()}
			</div>
		{:else}
			<div class="flex flex-col gap-3 p-3">
				{#each days as g (g.day)}
					<div>
						<h3 class="mb-1 text-xs font-semibold text-base-content/70">{g.day}</h3>
						<ul class="timeline timeline-vertical timeline-compact timeline-snap-icon">
							{#each g.items as e, i (e.id)}
								<li>
									{#if i > 0}<hr class="bg-base-300" />{/if}
									<div class="timeline-middle">
										{#if e.kind === 'boot'}<Power class="size-4" aria-hidden="true" />
										{:else if e.kind === 'shutdown'}<PowerOff class="size-4" aria-hidden="true" />
										{:else if e.kind === 'login'}<LogIn class="size-4" aria-hidden="true" />
										{:else if e.kind === 'logout'}<LogOut class="size-4" aria-hidden="true" />
										{:else if e.kind === 'usb_insert' || e.kind === 'usb_remove'}<Usb
												class="size-4"
												aria-hidden="true"
											/>
										{:else}<CircleAlert class="size-4 text-error" aria-hidden="true" />{/if}
									</div>
									<div class="timeline-end ms-2 mb-2 text-sm">
										<time
											class="font-mono text-xs text-base-content/70 tabular-nums"
											datetime={new Date(e.ts).toISOString()}>{time(e.ts)}</time
										>
										<span class="ms-1 font-medium">{eventLabel[e.kind]?.() ?? e.kind}</span>
										<div class="text-xs text-base-content/80">{e.message}</div>
									</div>
									{#if i < g.items.length - 1}<hr class="bg-base-300" />{/if}
								</li>
							{/each}
						</ul>
					</div>
				{/each}
			</div>
		{/if}
	</section>
</div>
