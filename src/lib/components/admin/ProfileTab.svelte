<script lang="ts">
	import { KeyRound, Save, School, UserRound } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { roleLabel, label } from '$lib/labels';
	import { m } from '$lib/paraglide/messages';
	import { getLocale, setLocale } from '$lib/paraglide/runtime';
	import { settingsError } from './errors';
	import { submitWithToast } from './submit';
	import type { Profile } from './types';

	let { profile }: { profile: Profile } = $props();

	const uid = $props.id();
	let savingProfile = $state(false);
	let savingPassword = $state(false);
	// svelte-ignore state_referenced_locally
	let locale = $state(profile.locale);
</script>

<div class="grid gap-4 lg:grid-cols-2">
	<section class="min-w-0 rounded-box border border-base-300" aria-labelledby="{uid}-account">
		<h2
			id="{uid}-account"
			class="flex items-center gap-2 border-b border-base-300 px-4 py-2 font-semibold"
		>
			<UserRound class="size-4" aria-hidden="true" />
			{m.settings_profile_account()}
		</h2>
		<form
			method="POST"
			action="?/profile"
			class="flex flex-col gap-1 p-4"
			use:enhance={submitWithToast({
				success: () => m.settings_profile_saved(),
				error: settingsError,
				pending: (b) => (savingProfile = b),
				reset: false,
				onSuccess: () => {
					if (locale !== getLocale()) setLocale(locale);
				}
			})}
		>
			<fieldset class="fieldset">
				<label class="label" for="{uid}-name">{m.settings_field_name()}</label>
				<input
					id="{uid}-name"
					name="name"
					class="validator input w-full input-sm"
					required
					minlength="2"
					maxlength="100"
					value={profile.name}
				/>
				<p class="validator-hint hidden">{m.settings_error_name()}</p>

				<label class="label" for="{uid}-email">{m.settings_field_email()}</label>
				<input
					id="{uid}-email"
					class="input w-full font-mono input-sm"
					value={profile.email}
					readonly
				/>
				<p class="label">{m.settings_profile_email_hint()}</p>

				<label class="label" for="{uid}-locale">{m.settings_field_locale()}</label>
				<select id="{uid}-locale" name="locale" class="select w-full select-sm" bind:value={locale}>
					<option value="tr">Türkçe</option>
					<option value="en">English</option>
				</select>
			</fieldset>

			<dl
				class="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 border-t border-base-300 pt-3 text-sm"
			>
				<dt class="text-base-content/70">{m.settings_field_role()}</dt>
				<dd><span class="badge badge-ghost badge-sm">{label(roleLabel, profile.role)}</span></dd>
				<dt class="text-base-content/70">{m.settings_field_schools()}</dt>
				<dd class="flex flex-wrap gap-1">
					{#if profile.schools === null}
						{m.settings_all_schools()}
					{:else if profile.schools.length === 0}
						<span class="text-warning">{m.settings_no_schools()}</span>
					{:else}
						{#each profile.schools as s (s.id)}
							<span class="badge badge-ghost badge-sm"
								><School class="size-3" aria-hidden="true" />{s.name}</span
							>
						{/each}
					{/if}
				</dd>
			</dl>
			<p class="text-xs text-base-content/70">{m.settings_profile_role_hint()}</p>

			<div class="pt-2">
				<button class="btn btn-primary btn-sm" disabled={savingProfile}>
					{#if savingProfile}<span class="loading loading-xs loading-spinner"></span>{:else}<Save
							class="size-4"
							aria-hidden="true"
						/>{/if}
					{m.common_save()}
				</button>
			</div>
		</form>
	</section>

	<section class="min-w-0 rounded-box border border-base-300" aria-labelledby="{uid}-pw">
		<h2
			id="{uid}-pw"
			class="flex items-center gap-2 border-b border-base-300 px-4 py-2 font-semibold"
		>
			<KeyRound class="size-4" aria-hidden="true" />
			{m.settings_password_title()}
		</h2>
		<form
			method="POST"
			action="?/password"
			class="flex flex-col gap-1 p-4"
			use:enhance={submitWithToast({
				success: () => m.settings_password_changed(),
				error: settingsError,
				pending: (b) => (savingPassword = b)
			})}
		>
			<fieldset class="fieldset">
				<label class="label" for="{uid}-cur">{m.settings_field_current_password()}</label>
				<input
					id="{uid}-cur"
					name="currentPassword"
					type="password"
					autocomplete="current-password"
					class="input w-full input-sm"
					required
				/>

				<label class="label" for="{uid}-new">{m.settings_field_new_password()}</label>
				<input
					id="{uid}-new"
					name="newPassword"
					type="password"
					autocomplete="new-password"
					class="validator input w-full input-sm"
					required
					minlength="8"
					maxlength="128"
				/>
				<p class="validator-hint hidden">{m.settings_error_password()}</p>

				<label class="label" for="{uid}-confirm">{m.settings_field_confirm_password()}</label>
				<input
					id="{uid}-confirm"
					name="confirmPassword"
					type="password"
					autocomplete="new-password"
					class="input w-full input-sm"
					required
					minlength="8"
					maxlength="128"
				/>
				<p class="label whitespace-normal">{m.settings_password_hint()}</p>
			</fieldset>
			<div class="pt-2">
				<button class="btn btn-sm" disabled={savingPassword}>
					{#if savingPassword}<span class="loading loading-xs loading-spinner"
						></span>{:else}<KeyRound class="size-4" aria-hidden="true" />{/if}
					{m.settings_password_submit()}
				</button>
			</div>
		</form>
	</section>
</div>
