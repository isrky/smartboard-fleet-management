// User administration (superadmin only). Public sign-up is disabled, so accounts are
// created here the same way `scripts/seed.ts` does: better-auth hashPassword + user/account rows.
import { hashPassword } from 'better-auth/crypto';
import { and, asc, count, eq, gt, inArray, max } from 'drizzle-orm';
import { randomToken } from '../core/crypto';
import { db } from '../db';
import { account, roles, school, session, user, userSchool, type Role } from '../db/schema';
import { asRole, can, type Action, type Scope } from '../rbac';
import { guardAccountChange, type AccessChange, type GuardError, type NewUser } from './validation';

export const matrixActions: Action[] = [
	'view',
	'command',
	'remote',
	'terminal',
	'enroll',
	'manage_school',
	'manage_software',
	'manage_scripts',
	'manage_alerts',
	'manage_users',
	'audit'
];

/** Read-only view of the RBAC matrix, derived from `can()` so it never drifts from rbac.ts. */
export function permissionMatrix(): Record<Role, Record<Action, boolean>> {
	const out = {} as Record<Role, Record<Action, boolean>>;
	for (const role of roles) {
		const scope: Scope = { userId: '', email: '', role, schoolIds: null };
		out[role] = Object.fromEntries(matrixActions.map((a) => [a, can(scope, a)])) as Record<
			Action,
			boolean
		>;
	}
	return out;
}

export async function listUsers() {
	const now = new Date();
	const [users, links, sessions] = await Promise.all([
		db
			.select({
				id: user.id,
				name: user.name,
				email: user.email,
				role: user.role,
				createdAt: user.createdAt
			})
			.from(user)
			.orderBy(asc(user.name)),
		db
			.select({ userId: userSchool.userId, schoolId: school.id, schoolName: school.name })
			.from(userSchool)
			.innerJoin(school, eq(school.id, userSchool.schoolId))
			.orderBy(asc(school.name)),
		db
			.select({ userId: session.userId, active: count(), lastSeen: max(session.updatedAt) })
			.from(session)
			.where(gt(session.expiresAt, now))
			.groupBy(session.userId)
	]);
	return users.map((u) => {
		const s = sessions.find((x) => x.userId === u.id);
		return {
			...u,
			role: (roles as readonly string[]).includes(u.role) ? (u.role as Role) : ('viewer' as Role),
			schools: links
				.filter((l) => l.userId === u.id)
				.map((l) => ({ id: l.schoolId, name: l.schoolName })),
			activeSessions: s?.active ?? 0,
			lastSeenAt: s?.lastSeen ?? null
		};
	});
}

export async function superadminCount() {
	const [row] = await db.select({ n: count() }).from(user).where(eq(user.role, 'superadmin'));
	return row?.n ?? 0;
}

/** Transaction handle (inferred from drizzle) so guarded helpers share one connection. */
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Lock every superadmin row so two concurrent demotions cannot both observe count > 1. */
async function lockSuperadmins(tx: Tx) {
	await tx.select({ id: user.id }).from(user).where(eq(user.role, 'superadmin')).for('update');
}

async function superadminCountTx(tx: Tx) {
	const [row] = await tx.select({ n: count() }).from(user).where(eq(user.role, 'superadmin'));
	return row?.n ?? 0;
}

export async function getUser(id: string) {
	const [row] = await db
		.select({ id: user.id, email: user.email, role: user.role, name: user.name })
		.from(user)
		.where(eq(user.id, id));
	return row ?? null;
}

async function existingSchoolIds(ids: string[]) {
	if (!ids.length) return [];
	const rows = await db.select({ id: school.id }).from(school).where(inArray(school.id, ids));
	return rows.map((r) => r.id);
}

export async function emailTaken(email: string) {
	const [row] = await db.select({ id: user.id }).from(user).where(eq(user.email, email));
	return !!row;
}

/** Returns the new user id, or 'invalid_schools' when a school id does not exist. */
export async function createUser(input: NewUser): Promise<string | 'invalid_schools'> {
	const schoolIds = await existingSchoolIds(input.schoolIds);
	if (schoolIds.length !== input.schoolIds.length) return 'invalid_schools';
	const id = crypto.randomUUID();
	const password = await hashPassword(input.password);
	const now = new Date();
	await db.transaction(async (tx) => {
		await tx
			.insert(user)
			.values({ id, name: input.name, email: input.email, emailVerified: true, role: input.role });
		await tx.insert(account).values({
			id: crypto.randomUUID(),
			userId: id,
			accountId: id,
			providerId: 'credential',
			password,
			createdAt: now,
			updatedAt: now
		});
		if (schoolIds.length)
			await tx.insert(userSchool).values(schoolIds.map((schoolId) => ({ userId: id, schoolId })));
	});
	return id;
}

export async function updateAccess(
	actorId: string,
	change: AccessChange
): Promise<'ok' | 'invalid_schools' | 'not_found' | GuardError> {
	return db.transaction(async (tx) => {
		await lockSuperadmins(tx);
		const [target] = await tx
			.select({ id: user.id, role: user.role })
			.from(user)
			.where(eq(user.id, change.userId));
		if (!target) return 'not_found';
		const guard = guardAccountChange({
			actorId,
			targetId: target.id,
			targetRole: asRole(target.role),
			nextRole: change.role,
			superadminCount: await superadminCountTx(tx)
		});
		if (guard) return guard;
		const schoolIds = change.schoolIds.length
			? (
					await tx
						.select({ id: school.id })
						.from(school)
						.where(inArray(school.id, change.schoolIds))
				).map((r) => r.id)
			: [];
		if (schoolIds.length !== change.schoolIds.length) return 'invalid_schools';
		await tx.update(user).set({ role: change.role }).where(eq(user.id, change.userId));
		await tx.delete(userSchool).where(eq(userSchool.userId, change.userId));
		if (schoolIds.length)
			await tx
				.insert(userSchool)
				.values(schoolIds.map((schoolId) => ({ userId: change.userId, schoolId })));
		return 'ok';
	});
}

async function setPasswordIn(tx: Tx, userId: string, plain: string) {
	const password = await hashPassword(plain);
	const now = new Date();
	const updated = await tx
		.update(account)
		.set({ password, updatedAt: now })
		.where(and(eq(account.userId, userId), eq(account.providerId, 'credential')))
		.returning({ id: account.id });
	if (!updated.length) {
		await tx.insert(account).values({
			id: crypto.randomUUID(),
			userId,
			accountId: userId,
			providerId: 'credential',
			password,
			createdAt: now,
			updatedAt: now
		});
	}
	await tx.delete(session).where(eq(session.userId, userId));
}

/** Replace the credential password and sign the user out everywhere. */
export async function setPassword(userId: string, plain: string) {
	await db.transaction((tx) => setPasswordIn(tx, userId, plain));
}

/** Lock: end all sessions and replace the password with an unknown random one. */
export async function lockUser(
	actorId: string,
	userId: string
): Promise<'ok' | 'not_found' | GuardError> {
	return db.transaction(async (tx) => {
		await lockSuperadmins(tx);
		const [target] = await tx
			.select({ id: user.id, role: user.role })
			.from(user)
			.where(eq(user.id, userId));
		if (!target) return 'not_found';
		const guard = guardAccountChange({
			actorId,
			targetId: target.id,
			targetRole: asRole(target.role),
			nextRole: null,
			superadminCount: await superadminCountTx(tx)
		});
		if (guard) return guard;
		await setPasswordIn(tx, userId, randomToken(32));
		return 'ok';
	});
}

export async function deleteUser(
	actorId: string,
	userId: string
): Promise<'ok' | 'not_found' | GuardError> {
	return db.transaction(async (tx) => {
		await lockSuperadmins(tx);
		const [target] = await tx
			.select({ id: user.id, role: user.role })
			.from(user)
			.where(eq(user.id, userId));
		if (!target) return 'not_found';
		const guard = guardAccountChange({
			actorId,
			targetId: target.id,
			targetRole: asRole(target.role),
			nextRole: null,
			superadminCount: await superadminCountTx(tx)
		});
		if (guard) return guard;
		// sessions, accounts and user_school rows cascade
		await tx.delete(user).where(eq(user.id, userId));
		return 'ok';
	});
}
