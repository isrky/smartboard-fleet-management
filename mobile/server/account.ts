// Sign-in, profile, users, agent settings and the audit log (web: /login, /settings, /audit).
import { APIError } from 'better-auth/api';
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, sql as dsql } from 'drizzle-orm';
import {
	formatFingerprint,
	parseAccessForm,
	parseAgentSettingsForm,
	parseLocale,
	parseNewUserForm,
	validateName,
	validatePassword
} from '../../src/lib/server/admin/validation';
import { auditScope, auditWhere, parseFilters } from '../../src/lib/server/core/audit-filter';
import { schoolForUser } from '../../src/lib/server/core/audit-school';
import { sha256Hex } from '../../src/lib/server/core/crypto';
import { getAgentSettings, setAgentSettings } from '../../src/lib/server/core/settings';
import { users } from './commands';
import { actionsOf, audit, auth, can, db, pushConfig, schema, secrets } from './context';
import { env } from './env';
import { clientIp, fail, HttpError, json, schoolWhere, text, toForm, type Input } from './http';
import { AttemptLimiter } from './limiter';
import { waitText } from './messages';
import { PAGE_SIZE, pageParam, schoolOptions } from './queries';
import { route, type Ctx, type Route } from './router';

const { agentRelease, auditLog, device, school, session, user, userSchool } = schema;

// ---------------------------------------------------------------------------
// Sign-in

const WINDOW_MS = 10 * 60_000;
/** Wrong passwords for one account from one address. */
const perAccount = new AttemptLimiter(8, WINDOW_MS);
/** Wrong passwords from one address. Generous, because a school shares one public address. */
const perAddress = new AttemptLimiter(60, WINDOW_MS);

function throttle(limiter: AttemptLimiter, key: string) {
	const wait = limiter.take(key);
	if (wait) throw new HttpError(429, 'too_many_attempts', waitText(wait), wait);
}

export async function login(req: Request, input: Input): Promise<Response> {
	const email = text(input.email).toLowerCase();
	// Never trimmed: spaces are valid in a password.
	const password = typeof input.password === 'string' ? input.password : '';
	if (!email || !password) fail(400, 'credentials_required');
	const ip = clientIp(req);
	const addressKey = ip ?? 'unknown';
	const accountKey = `${addressKey}|${email}`;
	throttle(perAddress, addressKey);
	try {
		throttle(perAccount, accountKey);
	} catch (err) {
		perAddress.release(addressKey);
		throw err;
	}

	const res = await auth.api.signInEmail({
		body: { email, password },
		headers: req.headers,
		asResponse: true
	});
	if (!res.ok) {
		if (res.status >= 500) fail(500, 'internal');
		// Same answer for an unknown address and a wrong password.
		fail(401, 'invalid_credentials');
	}
	const token = res.headers.get('set-auth-token');
	const payload = (await res.json()) as {
		user: { id: string; name: string; email: string; role?: string; locale?: string };
	};
	if (!token) fail(500, 'internal');
	// Only failures count.
	perAddress.release(addressKey);
	perAccount.clear(accountKey);
	await db.insert(auditLog).values({
		userId: payload.user.id,
		userEmail: payload.user.email,
		action: 'auth.login',
		schoolId: await schoolForUser(db, payload.user.id),
		ip
	});
	return json({ token, user: payload.user });
}

/** Ends the session on the server, so a copied token stops working too. */
async function logout({ scope }: Ctx) {
	await db.delete(session).where(eq(session.id, scope.sessionId));
	return { ok: true };
}

async function me({ scope }: Ctx) {
	const schools = await db
		.select({ id: school.id, name: school.name, city: school.city })
		.from(school)
		.where(schoolWhere(scope, school.id))
		.orderBy(asc(school.name));
	return {
		user: {
			id: scope.userId,
			name: scope.name,
			email: scope.email,
			role: scope.role,
			locale: scope.locale
		},
		permissions: actionsOf(scope.role),
		schools,
		canManageGlobal: scope.schoolIds === null,
		webOrigin: env.webOrigin,
		gateway: env.gateway,
		/** Short id of the key that signs scripts, as shown on the web's script page. */
		scriptKey: sha256Hex(secrets.signer.publicKeyBase64).slice(0, 16)
	};
}

// ---------------------------------------------------------------------------
// Settings

async function settings({ scope }: Ctx) {
	const admin = can(scope, 'manage_users');
	const [list, agent, releases, schools, versions] = await Promise.all([
		admin ? users.listUsers() : null,
		admin ? getAgentSettings(db) : null,
		admin
			? db
					.select({
						version: agentRelease.version,
						channel: agentRelease.channel,
						notes: agentRelease.notes,
						uploadedAt: agentRelease.uploadedAt,
						source: agentRelease.source
					})
					.from(agentRelease)
					.orderBy(desc(agentRelease.uploadedAt))
			: null,
		schoolOptions(scope),
		admin
			? db
					.select({ version: device.agentVersion, boards: count() })
					.from(device)
					.where(isNull(device.revokedAt))
					.groupBy(device.agentVersion)
			: []
	]);
	const boardsOn = new Map(versions.map((v) => [v.version, v.boards]));
	const publicKey = secrets.signer.publicKeyBase64;
	return {
		profile: {
			id: scope.userId,
			name: scope.name,
			email: scope.email,
			locale: scope.locale,
			role: scope.role
		},
		admin,
		users: list,
		agent,
		releases: releases?.map((r) => ({ ...r, boards: boardsOn.get(r.version) ?? 0 })) ?? null,
		/** Same notation as the web's agent settings, to compare with what a board shows. */
		signingFingerprint: admin
			? formatFingerprint(sha256Hex(Buffer.from(publicKey, 'base64')))
			: null,
		schools,
		canManageReleases: admin
	};
}

async function updateProfile({ scope, ip, input }: Ctx) {
	const name = validateName(text(input.name));
	if (!name.ok) return fail(400, `user.${name.error}`);
	const locale = parseLocale(text(input.locale));
	if (!locale.ok) return fail(400, `user.${locale.error}`);
	await db
		.update(user)
		.set({ name: name.value, locale: locale.value })
		.where(eq(user.id, scope.userId));
	await audit(
		scope,
		ip,
		'user.profile_update',
		{ type: 'user', id: scope.userId },
		{ locale: locale.value }
	);
	return { ok: true };
}

const raw = (value: unknown) => (typeof value === 'string' ? value : '');

async function changePassword({ req, scope, ip, input }: Ctx) {
	const next = validatePassword(raw(input.newPassword));
	if (!next.ok) return fail(400, `user.${next.error}`);
	if (next.value !== raw(input.confirmPassword)) fail(400, 'user.password_mismatch');
	throttle(perAccount, `password|${scope.userId}`);
	let token: string | null;
	try {
		// Ends every session, this one included, and opens a new one for this device.
		const result = await auth.api.changePassword({
			body: {
				currentPassword: raw(input.currentPassword),
				newPassword: next.value,
				revokeOtherSessions: true
			},
			headers: req.headers
		});
		token = result.token;
	} catch (err) {
		if (err instanceof APIError) return fail(400, 'user.wrong_password');
		throw err;
	}
	perAccount.clear(`password|${scope.userId}`);
	await audit(scope, ip, 'user.password_change', { type: 'user', id: scope.userId });
	return { ok: true, token };
}

async function saveAgentSettings({ scope, ip, input }: Ctx) {
	const parsed = parseAgentSettingsForm(toForm(input));
	if (!parsed.ok) return fail(400, `agent.${parsed.error}`);
	const before = await getAgentSettings(db);
	await setAgentSettings(db, parsed.value);
	await pushConfig();
	await audit(
		scope,
		ip,
		'settings.agent_update',
		{ type: 'setting', id: 'agent' },
		{ before, after: parsed.value }
	);
	return { ok: true };
}

// ---------------------------------------------------------------------------
// Users

async function listUsers() {
	return (await users.listUsers()).map((u) => ({ ...u, schoolIds: u.schools.map((s) => s.id) }));
}

const loadUser = async (id: string) => (await users.getUser(id)) ?? fail(404, 'user.not_found');

async function createUser({ scope, ip, input }: Ctx) {
	const parsed = parseNewUserForm(toForm(input));
	if (!parsed.ok) return fail(400, `user.${parsed.error}`);
	const { email, role, schoolIds } = parsed.value;
	if (await users.emailTaken(email)) fail(409, 'user.email_taken');
	const id = await users.createUser(parsed.value);
	if (id === 'invalid_schools') fail(400, 'user.invalid_schools');
	await audit(scope, ip, 'user.create', { type: 'user', id }, { email, role, schoolIds });
	return { id };
}

async function updateUser({ scope, ip, input, p }: Ctx) {
	const target = await loadUser(p.userId);
	const parsed = parseAccessForm(toForm({ ...input, userId: target.id }));
	if (!parsed.ok) return fail(400, `user.${parsed.error}`);
	const result = await users.updateAccess(scope.userId, parsed.value);
	if (result !== 'ok') fail(400, `user.${result}`);
	await audit(
		scope,
		ip,
		'user.access_update',
		{ type: 'user', id: target.id },
		{
			email: target.email,
			from: target.role,
			role: parsed.value.role,
			schoolIds: parsed.value.schoolIds
		}
	);
	return { id: target.id };
}

async function resetPassword({ scope, ip, input, p }: Ctx) {
	const target = await loadUser(p.userId);
	const password = validatePassword(raw(input.password));
	if (!password.ok) return fail(400, `user.${password.error}`);
	await users.setPassword(target.id, password.value);
	await audit(
		scope,
		ip,
		'user.password_reset',
		{ type: 'user', id: target.id },
		{ email: target.email }
	);
	return { ok: true };
}

async function lockUser({ scope, ip, p }: Ctx) {
	const target = await loadUser(p.userId);
	const result = await users.lockUser(scope.userId, target.id);
	if (result !== 'ok') fail(400, `user.${result}`);
	await audit(scope, ip, 'user.lock', { type: 'user', id: target.id }, { email: target.email });
	return { ok: true };
}

async function deleteUser({ scope, ip, p }: Ctx) {
	const target = await loadUser(p.userId);
	const result = await users.deleteUser(scope.userId, target.id);
	if (result !== 'ok') fail(400, `user.${result}`);
	await audit(
		scope,
		ip,
		'user.delete',
		{ type: 'user', id: target.id },
		{ email: target.email, role: target.role }
	);
	return { ok: true };
}

// ---------------------------------------------------------------------------
// Audit log

async function auditEntries({ scope, url }: Ctx) {
	const page = pageParam(url);
	// School admins see the entries of their own schools; organisation-wide ones are not theirs.
	const where = auditWhere(scope, parseFilters(url));
	const visible = auditScope(scope);
	const [[strip], items, users, actions, targets] = await Promise.all([
		db
			.select({
				total: count(),
				last24h:
					dsql<number>`count(*) filter (where ${auditLog.ts} > now() - interval '24 hours')`.mapWith(
						Number
					),
				actors: dsql<number>`count(distinct ${auditLog.userId})`.mapWith(Number)
			})
			.from(auditLog)
			.where(where),
		db
			.select()
			.from(auditLog)
			.where(where)
			.orderBy(desc(auditLog.ts), desc(auditLog.id))
			.limit(PAGE_SIZE)
			.offset((page - 1) * PAGE_SIZE),
		// Everyone for superadmins, else colleagues of the caller's schools.
		db
			.select({ id: user.id, name: user.name, email: user.email })
			.from(user)
			.where(
				scope.schoolIds
					? inArray(
							user.id,
							db
								.select({ id: userSchool.userId })
								.from(userSchool)
								.where(schoolWhere(scope, userSchool.schoolId))
						)
					: undefined
			)
			.orderBy(asc(user.name)),
		db
			.selectDistinct({ prefix: dsql<string>`split_part(${auditLog.action}, '.', 1)` })
			.from(auditLog)
			.where(visible)
			.orderBy(dsql`1`),
		db
			.selectDistinct({ type: dsql<string>`${auditLog.targetType}` })
			.from(auditLog)
			.where(and(visible, isNotNull(auditLog.targetType)))
			.orderBy(dsql`1`)
	]);
	return {
		items,
		total: strip.total,
		page,
		pageSize: PAGE_SIZE,
		strip,
		options: {
			users,
			actions: actions.map((a) => a.prefix).filter(Boolean),
			targetTypes: targets.map((t) => t.type)
		}
	};
}

// User ids come from better-auth and are not always uuids.
export const accountRoutes: Route[] = [
	route('POST', '/api/v1/logout', 'view', logout),
	route('GET', '/api/v1/me', 'view', me),
	route('GET', '/api/v1/settings', 'view', settings),
	route('PATCH', '/api/v1/settings/profile', 'view', updateProfile),
	route('POST', '/api/v1/settings/password', 'view', changePassword),
	route('PATCH', '/api/v1/settings/agent', 'manage_users', saveAgentSettings),
	route('GET', '/api/v1/users', 'manage_users', listUsers),
	route('POST', '/api/v1/users', 'manage_users', createUser),
	route('SAVE', '/api/v1/users/:~userId', 'manage_users', updateUser),
	route('DELETE', '/api/v1/users/:~userId', 'manage_users', deleteUser),
	route('POST', '/api/v1/users/:~userId/reset-password', 'manage_users', resetPassword),
	route('POST', '/api/v1/users/:~userId/lock', 'manage_users', lockUser),
	route('GET', '/api/v1/audit', 'audit', auditEntries)
];
