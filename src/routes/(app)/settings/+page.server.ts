import { fail } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { APIError } from 'better-auth/api';
import { and, asc, count, eq, isNull } from 'drizzle-orm';
import {
	listReleases,
	releaseExists,
	saveRelease,
	type ReleaseUpload
} from '$lib/server/admin/releases';
import {
	createUser,
	deleteUser,
	emailTaken,
	getUser,
	listUsers,
	lockUser,
	matrixActions,
	permissionMatrix,
	setPassword,
	superadminCount,
	updateAccess
} from '$lib/server/admin/users';
import {
	checkReleaseFile,
	formatFingerprint,
	guardAccountChange,
	intervalBounds,
	MAX_RELEASE_BYTES,
	parseAccessForm,
	parseAgentSettingsForm,
	parseLocale,
	parseNewUserForm,
	parseRole,
	validateName,
	validatePassword,
	validateVersion
} from '$lib/server/admin/validation';
import { audit } from '$lib/server/audit';
import { auth } from '$lib/server/auth';
import { sha256Hex } from '$lib/server/core/crypto';
import { getAgentSettings, setAgentSettings } from '$lib/server/core/settings';
import { db } from '$lib/server/db';
import { device, school, user, userSchool } from '$lib/server/db/schema';
import { authorize, can } from '$lib/server/rbac';
import { control } from '$lib/server/realtime';
import { gatewayUrl, secrets } from '$lib/server/secrets';
import type { Actions, PageServerLoad } from './$types';

const tabs = ['profile', 'users', 'agent', 'releases'] as const;
type Tab = (typeof tabs)[number];

export const load: PageServerLoad = async ({ locals, url }) => {
	const scope = authorize(locals, 'view');
	const admin = can(scope, 'manage_users');
	const requested = url.searchParams.get('tab') as Tab | null;
	const tab: Tab =
		requested && tabs.includes(requested) && (requested === 'profile' || admin)
			? requested
			: 'profile';

	const [me] = await db
		.select({ name: user.name, email: user.email, locale: user.locale })
		.from(user)
		.where(eq(user.id, scope.userId));
	const mySchools = scope.schoolIds
		? await db
				.select({ id: school.id, name: school.name })
				.from(userSchool)
				.innerJoin(school, eq(school.id, userSchool.schoolId))
				.where(eq(userSchool.userId, scope.userId))
				.orderBy(asc(school.name))
		: null;

	const profile = {
		name: me?.name ?? '',
		email: me?.email ?? scope.email,
		locale: me?.locale === 'en' ? ('en' as const) : ('tr' as const),
		role: scope.role,
		schools: mySchools
	};

	if (!admin || tab === 'profile')
		return { tab, admin, profile, users: null, agent: null, releases: null };

	if (tab === 'users') {
		const users = await listUsers();
		return {
			tab,
			admin,
			profile,
			users: {
				list: users,
				matrix: permissionMatrix(),
				actions: matrixActions,
				selfId: scope.userId
			},
			agent: null,
			releases: null
		};
	}

	if (tab === 'agent') {
		const settings = await getAgentSettings(db);
		const publicKey = secrets.signer.publicKeyBase64;
		return {
			tab,
			admin,
			profile,
			users: null,
			agent: {
				settings,
				bounds: intervalBounds,
				gatewayUrl: gatewayUrl('/agent'),
				signingPublicKey: publicKey,
				fingerprint: formatFingerprint(sha256Hex(Buffer.from(publicKey, 'base64')))
			},
			releases: null
		};
	}

	const [list, versions, perSchool] = await Promise.all([
		listReleases(),
		db
			.select({ version: device.agentVersion, n: count() })
			.from(device)
			.where(isNull(device.revokedAt))
			.groupBy(device.agentVersion),
		db
			.select({ id: school.id, name: school.name, boards: count(device.id) })
			.from(school)
			.leftJoin(device, and(eq(device.schoolId, school.id), isNull(device.revokedAt)))
			.groupBy(school.id, school.name)
			.orderBy(asc(school.name))
	]);
	return {
		tab,
		admin,
		profile,
		users: null,
		agent: null,
		releases: {
			list,
			versions: Object.fromEntries(versions.map((v) => [v.version ?? '', v.n])) as Record<
				string,
				number
			>,
			schools: perSchool,
			maxBytes: MAX_RELEASE_BYTES,
			ciEnabled: !!env.AGENT_RELEASE_TOKEN
		}
	};
};

const failWith = (action: string, error: string, status = 400) => fail(status, { action, error });

export const actions: Actions = {
	// --- Profile (everyone, own account only) -------------------------------------------
	profile: async (event) => {
		const scope = authorize(event.locals, 'view');
		const form = await event.request.formData();
		const name = validateName(String(form.get('name') ?? ''));
		if (!name.ok) return failWith('profile', name.error);
		const locale = parseLocale(String(form.get('locale') ?? ''));
		if (!locale.ok) return failWith('profile', locale.error);
		await db
			.update(user)
			.set({ name: name.value, locale: locale.value })
			.where(eq(user.id, scope.userId));
		// Apply the language right away (Paraglide reads this cookie).
		event.cookies.set('PARAGLIDE_LOCALE', locale.value, {
			path: '/',
			maxAge: 34_560_000,
			httpOnly: false,
			sameSite: 'lax'
		});
		await audit(
			event,
			'user.profile_update',
			{ type: 'user', id: scope.userId },
			{ locale: locale.value }
		);
		return { action: 'profile', ok: true };
	},

	password: async (event) => {
		const scope = authorize(event.locals, 'view');
		const form = await event.request.formData();
		const current = String(form.get('currentPassword') ?? '');
		const next = validatePassword(String(form.get('newPassword') ?? ''));
		if (!next.ok) return failWith('password', next.error);
		if (next.value !== String(form.get('confirmPassword') ?? ''))
			return failWith('password', 'password_mismatch');
		try {
			await auth.api.changePassword({
				body: { currentPassword: current, newPassword: next.value, revokeOtherSessions: true },
				headers: event.request.headers
			});
		} catch (e) {
			if (e instanceof APIError) return failWith('password', 'wrong_password');
			throw e;
		}
		await audit(event, 'user.password_change', { type: 'user', id: scope.userId });
		return { action: 'password', ok: true };
	},

	// --- Users (superadmin) ---------------------------------------------------------------
	createUser: async (event) => {
		authorize(event.locals, 'manage_users');
		const parsed = parseNewUserForm(await event.request.formData());
		if (!parsed.ok) return failWith('createUser', parsed.error);
		if (await emailTaken(parsed.value.email)) return failWith('createUser', 'email_taken');
		const id = await createUser(parsed.value);
		if (id === 'invalid_schools') return failWith('createUser', 'invalid_schools');
		await audit(
			event,
			'user.create',
			{ type: 'user', id },
			{
				email: parsed.value.email,
				role: parsed.value.role,
				schoolIds: parsed.value.schoolIds
			}
		);
		return { action: 'createUser', ok: true };
	},

	updateUser: async (event) => {
		const scope = authorize(event.locals, 'manage_users');
		const parsed = parseAccessForm(await event.request.formData());
		if (!parsed.ok) return failWith('updateUser', parsed.error);
		const target = await getUser(parsed.value.userId);
		if (!target) return failWith('updateUser', 'not_found', 404);
		const targetRole = parseRole(target.role);
		const guard = guardAccountChange({
			actorId: scope.userId,
			targetId: target.id,
			targetRole: targetRole.ok ? targetRole.value : 'viewer',
			nextRole: parsed.value.role,
			superadminCount: await superadminCount()
		});
		if (guard) return failWith('updateUser', guard);
		const res = await updateAccess(parsed.value);
		if (res !== 'ok') return failWith('updateUser', res);
		await audit(
			event,
			'user.access_update',
			{ type: 'user', id: target.id },
			{
				email: target.email,
				from: target.role,
				role: parsed.value.role,
				schoolIds: parsed.value.schoolIds
			}
		);
		return { action: 'updateUser', ok: true };
	},

	resetPassword: async (event) => {
		authorize(event.locals, 'manage_users');
		const form = await event.request.formData();
		const target = await getUser(String(form.get('userId') ?? ''));
		if (!target) return failWith('resetPassword', 'not_found', 404);
		const pw = validatePassword(String(form.get('password') ?? ''));
		if (!pw.ok) return failWith('resetPassword', pw.error);
		await setPassword(target.id, pw.value);
		await audit(
			event,
			'user.password_reset',
			{ type: 'user', id: target.id },
			{ email: target.email }
		);
		return { action: 'resetPassword', ok: true };
	},

	lockUser: async (event) => {
		const scope = authorize(event.locals, 'manage_users');
		const form = await event.request.formData();
		const target = await getUser(String(form.get('userId') ?? ''));
		if (!target) return failWith('lockUser', 'not_found', 404);
		const role = parseRole(target.role);
		const guard = guardAccountChange({
			actorId: scope.userId,
			targetId: target.id,
			targetRole: role.ok ? role.value : 'viewer',
			nextRole: null,
			superadminCount: await superadminCount()
		});
		if (guard) return failWith('lockUser', guard);
		await lockUser(target.id);
		await audit(event, 'user.lock', { type: 'user', id: target.id }, { email: target.email });
		return { action: 'lockUser', ok: true };
	},

	deleteUser: async (event) => {
		const scope = authorize(event.locals, 'manage_users');
		const form = await event.request.formData();
		const target = await getUser(String(form.get('userId') ?? ''));
		if (!target) return failWith('deleteUser', 'not_found', 404);
		const role = parseRole(target.role);
		const guard = guardAccountChange({
			actorId: scope.userId,
			targetId: target.id,
			targetRole: role.ok ? role.value : 'viewer',
			nextRole: null,
			superadminCount: await superadminCount()
		});
		if (guard) return failWith('deleteUser', guard);
		await deleteUser(target.id);
		await audit(
			event,
			'user.delete',
			{ type: 'user', id: target.id },
			{ email: target.email, role: target.role }
		);
		return { action: 'deleteUser', ok: true };
	},

	// --- Agent settings (superadmin) ------------------------------------------------------
	agent: async (event) => {
		authorize(event.locals, 'manage_users');
		const parsed = parseAgentSettingsForm(await event.request.formData());
		if (!parsed.ok) return failWith('agent', parsed.error);
		const before = await getAgentSettings(db);
		await setAgentSettings(db, parsed.value);
		await control({ type: 'config' });
		await audit(
			event,
			'settings.agent_update',
			{ type: 'setting', id: 'agent' },
			{ before, after: parsed.value }
		);
		return { action: 'agent', ok: true };
	},

	// --- Agent releases (superadmin) ------------------------------------------------------
	uploadRelease: async (event) => {
		authorize(event.locals, 'manage_users');
		const form = await event.request.formData();
		const version = validateVersion(String(form.get('version') ?? '').trim());
		if (!version.ok) return failWith('uploadRelease', version.error);
		const notesRaw = String(form.get('notes') ?? '').trim();
		if (notesRaw.length > 2000) return failWith('uploadRelease', 'notes_too_long');
		// One .deb and/or one raw binary; the kind comes from the magic bytes, not the name.
		const picked = form.getAll('file').filter((f): f is File => f instanceof File && f.size > 0);
		if (picked.length === 0 || picked.length > 2) return failWith('uploadRelease', 'file_missing');
		if (picked.some((f) => f.size > MAX_RELEASE_BYTES))
			return failWith('uploadRelease', 'file_too_large', 413);
		if (await releaseExists(version.value)) return failWith('uploadRelease', 'version_exists', 409);
		const files: ReleaseUpload[] = [];
		for (const f of picked) {
			const bytes = new Uint8Array(await f.arrayBuffer());
			const kind = checkReleaseFile(bytes.byteLength, bytes.subarray(0, 32));
			if (!kind.ok) return failWith('uploadRelease', kind.error);
			if (files.some((x) => x.kind === kind.value))
				return failWith('uploadRelease', 'duplicate_kind');
			files.push({ kind: kind.value, bytes });
		}
		const saved = await saveRelease({
			version: version.value,
			files,
			notes: notesRaw || null
		});
		await audit(
			event,
			'agent_release.upload',
			{ type: 'agent_release', id: version.value },
			{ files: saved }
		);
		return { action: 'uploadRelease', ok: true, version: version.value };
	}
};
