<script lang="ts">
	import { Activity, Fingerprint, Radio, Save, ScanEye, Timer } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { duration } from '$lib/format';
	import { m } from '$lib/paraglide/messages';
	import CopyField from './CopyField.svelte';
	import { settingsError } from './errors';
	import { submitWithToast } from './submit';
	import type { AgentData } from './types';

	let { agent }: { agent: AgentData } = $props();

	const uid = $props.id();
	let saving = $state(false);
	// svelte-ignore state_referenced_locally
	let heartbeat = $state(agent.settings.heartbeatSec);
	// svelte-ignore state_referenced_locally
	let telemetry = $state(agent.settings.telemetrySec);
	// svelte-ignore state_referenced_locally
	let inventory = $state(agent.settings.inventorySec);
	// svelte-ignore state_referenced_locally
	let consent = $state(agent.settings.remoteConsentRequired);

	const dirty = $derived(
		heartbeat !== agent.settings.heartbeatSec ||
			telemetry !== agent.settings.telemetrySec ||
			inventory !== agent.settings.inventorySec ||
			consent !== agent.settings.remoteConsentRequired
	);
	const b = $derived(agent.bounds);
</script>

<div class="grid gap-4 lg:grid-cols-12">
	<section
		class="min-w-0 rounded-box border border-base-300 lg:col-span-7"
		aria-labelledby="{uid}-intervals"
	>
		<div class="border-b border-base-300 px-4 py-2">
			<h2 id="{uid}-intervals" class="font-semibold">{m.settings_agent_title()}</h2>
			<p class="text-xs text-base-content/70">{m.settings_agent_scope()}</p>
		</div>
		<form
			method="POST"
			action="?/agent"
			class="flex flex-col gap-2 p-4"
			use:enhance={submitWithToast({
				success: () => m.settings_agent_saved(),
				error: settingsError,
				pending: (v) => (saving = v),
				reset: false
			})}
		>
			<div class="grid gap-x-4 sm:grid-cols-3">
				<fieldset class="fieldset">
					<label class="label" for="{uid}-hb"
						><Activity class="size-3.5" aria-hidden="true" />{m.settings_agent_heartbeat()}</label
					>
					<input
						id="{uid}-hb"
						name="heartbeatSec"
						type="number"
						class="validator input w-full font-mono tabular-nums input-sm"
						required
						min={b.heartbeatSec.min}
						max={b.heartbeatSec.max}
						bind:value={heartbeat}
					/>
					<p class="label whitespace-normal">
						{m.settings_agent_range({ min: b.heartbeatSec.min, max: b.heartbeatSec.max })} · {m.settings_agent_offline_after(
							{
								time: duration(heartbeat * 3)
							}
						)}
					</p>
				</fieldset>
				<fieldset class="fieldset">
					<label class="label" for="{uid}-tm"
						><Timer class="size-3.5" aria-hidden="true" />{m.settings_agent_telemetry()}</label
					>
					<input
						id="{uid}-tm"
						name="telemetrySec"
						type="number"
						class="validator input w-full font-mono tabular-nums input-sm"
						required
						min={b.telemetrySec.min}
						max={b.telemetrySec.max}
						bind:value={telemetry}
					/>
					<p class="label whitespace-normal">
						{m.settings_agent_range({ min: b.telemetrySec.min, max: b.telemetrySec.max })}
					</p>
				</fieldset>
				<fieldset class="fieldset">
					<label class="label" for="{uid}-inv"
						><ScanEye class="size-3.5" aria-hidden="true" />{m.settings_agent_inventory()}</label
					>
					<input
						id="{uid}-inv"
						name="inventorySec"
						type="number"
						step="60"
						class="validator input w-full font-mono tabular-nums input-sm"
						required
						min={b.inventorySec.min}
						max={b.inventorySec.max}
						bind:value={inventory}
					/>
					<p class="label whitespace-normal">
						{m.settings_agent_range({ min: b.inventorySec.min, max: b.inventorySec.max })} · {duration(
							inventory
						)}
					</p>
				</fieldset>
			</div>
			<p class="text-xs text-base-content/70">{m.settings_agent_interval_hint()}</p>

			<fieldset class="fieldset border-t border-base-300 pt-3">
				<legend class="fieldset-legend">{m.settings_agent_remote_title()}</legend>
				<label class="label text-base-content">
					<input
						type="checkbox"
						name="remoteConsentRequired"
						class="toggle toggle-sm"
						bind:checked={consent}
					/>
					{m.settings_agent_consent()}
				</label>
				<p class="label whitespace-normal">
					{consent ? m.settings_agent_consent_on() : m.settings_agent_consent_off()}
				</p>
			</fieldset>

			<div class="flex flex-wrap items-center gap-3 pt-2">
				<button class="btn btn-primary btn-sm" disabled={saving || !dirty}>
					{#if saving}<span class="loading loading-xs loading-spinner"></span>{:else}<Save
							class="size-4"
							aria-hidden="true"
						/>{/if}
					{m.settings_agent_save()}
				</button>
				{#if dirty}<span class="text-xs text-warning">{m.settings_unsaved()}</span>{/if}
			</div>
		</form>
	</section>

	<section
		class="min-w-0 rounded-box border border-base-300 lg:col-span-5"
		aria-labelledby="{uid}-conn"
	>
		<h2 id="{uid}-conn" class="border-b border-base-300 px-4 py-2 font-semibold">
			{m.settings_agent_connection()}
		</h2>
		<div class="flex flex-col gap-3 p-4">
			<div>
				<p class="mb-1 flex items-center gap-1.5 text-sm font-medium">
					<Radio class="size-4" aria-hidden="true" />{m.settings_agent_gateway()}
				</p>
				<CopyField value={agent.gatewayUrl} label={m.settings_agent_gateway()} />
				<p class="mt-1 text-xs text-base-content/70">{m.settings_agent_gateway_hint()}</p>
			</div>
			<div>
				<p class="mb-1 flex items-center gap-1.5 text-sm font-medium">
					<Fingerprint class="size-4" aria-hidden="true" />{m.settings_agent_fingerprint()}
				</p>
				<p class="font-mono text-sm break-all tabular-nums">{agent.fingerprint}</p>
				<p class="mt-2 mb-1 text-xs font-medium">{m.settings_agent_public_key()}</p>
				<CopyField value={agent.signingPublicKey} label={m.settings_agent_public_key()} />
				<p class="mt-1 text-xs text-base-content/70">{m.settings_agent_fingerprint_hint()}</p>
			</div>
		</div>
	</section>
</div>
