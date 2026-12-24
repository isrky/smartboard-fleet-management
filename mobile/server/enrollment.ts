// Enrollment tokens and the install one-liner (web: /enrollment).
import { and, asc, count, desc, eq, gt, gte, isNull, lt, sql as dsql } from 'drizzle-orm';
import { renderInstallScript } from '../../src/lib/server/admin/install-script';
import { installCommand, parseTokenForm } from '../../src/lib/server/admin/validation';
import { enrollCode, normalizeEnrollToken, sha256Hex } from '../../src/lib/server/core/crypto';
import { audit, can, db, requireAction, schema } from './context';
import { env } from './env';
import { fail, schoolWhere, toForm } from './http';
import { deviceWhere, schoolOptions } from './queries';
import { route, type Ctx, type Route } from './router';

const { agentRelease, agentReleaseFile, device, enrollmentToken, room, school, user } = schema;

/** What the install one-liner downloads: the newest stable .deb, else the newest .deb. */
async function latestRelease(): Promise<string | null> {
	const rows = await db
		.select({ version: agentRelease.version, channel: agentRelease.channel })
		.from(agentRelease)
		.innerJoin(
			agentReleaseFile,
			and(eq(agentReleaseFile.version, agentRelease.version), eq(agentReleaseFile.kind, 'deb'))
		)
		.orderBy(desc(agentRelease.uploadedAt));
	return (rows.find((r) => r.channel === 'stable') ?? rows[0])?.version ?? null;
}

async function overview({ scope }: Ctx) {
	const now = new Date();
	const weekAgo = new Date(now.getTime() - 7 * 86_400_000);
	const [rooms, tokens, recent, [week], latest, schools, boards] = await Promise.all([
		db
			.select({
				id: room.id,
				schoolId: room.schoolId,
				name: room.name,
				block: room.block,
				floor: room.floor
			})
			.from(room)
			.where(schoolWhere(scope, room.schoolId))
			.orderBy(asc(room.block), asc(room.floor), asc(room.name)),
		db
			.select({
				id: enrollmentToken.id,
				label: enrollmentToken.label,
				schoolId: enrollmentToken.schoolId,
				schoolName: school.name,
				roomName: room.name,
				uses: enrollmentToken.uses,
				maxUses: enrollmentToken.maxUses,
				expiresAt: enrollmentToken.expiresAt,
				createdAt: enrollmentToken.createdAt,
				createdBy: user.name
			})
			.from(enrollmentToken)
			.innerJoin(school, eq(school.id, enrollmentToken.schoolId))
			.leftJoin(room, eq(room.id, enrollmentToken.roomId))
			.leftJoin(user, eq(user.id, enrollmentToken.createdBy))
			.where(
				and(
					isNull(enrollmentToken.revokedAt),
					gt(enrollmentToken.expiresAt, now),
					lt(enrollmentToken.uses, enrollmentToken.maxUses),
					schoolWhere(scope, enrollmentToken.schoolId)
				)
			)
			.orderBy(asc(enrollmentToken.expiresAt)),
		db
			.select({
				id: device.id,
				name: device.name,
				hostname: device.hostname,
				serial: device.serial,
				status: device.status,
				agentVersion: device.agentVersion,
				enrolledAt: device.enrolledAt,
				schoolName: school.name,
				roomName: room.name
			})
			.from(device)
			.innerJoin(school, eq(school.id, device.schoolId))
			.leftJoin(room, eq(room.id, device.roomId))
			.where(deviceWhere(scope))
			.orderBy(desc(device.enrolledAt))
			.limit(20),
		db
			.select({ n: count() })
			.from(device)
			.where(and(deviceWhere(scope), gte(device.enrolledAt, weekAgo))),
		latestRelease(),
		schoolOptions(scope),
		// Boards per live token, so the installer sees each board appear after running the command.
		db
			.select({
				id: device.id,
				tokenId: device.enrollmentTokenId,
				name: device.name,
				hostname: device.hostname,
				status: device.status,
				roomName: room.name,
				enrolledAt: device.enrolledAt
			})
			.from(device)
			.innerJoin(enrollmentToken, eq(enrollmentToken.id, device.enrollmentTokenId))
			.leftJoin(room, eq(room.id, device.roomId))
			.where(
				and(
					deviceWhere(scope),
					isNull(enrollmentToken.revokedAt),
					gt(enrollmentToken.expiresAt, now)
				)
			)
			.orderBy(desc(device.enrolledAt))
			.limit(500)
	]);
	return {
		rooms,
		tokens,
		recent,
		boards,
		enrolledWeek: week.n,
		latestRelease: latest,
		canManageReleases: can(scope, 'manage_users'),
		schools
	};
}

async function create({ scope, ip, input }: Ctx) {
	const parsed = parseTokenForm(toForm(input));
	if (!parsed.ok) return fail(400, `enrollment.${parsed.error}`);
	const { label, schoolId, roomId, maxUses, expiresAt } = parsed.value;
	requireAction(scope, 'enroll', schoolId);
	const [s] = await db.select({ id: school.id }).from(school).where(eq(school.id, schoolId));
	if (!s) fail(400, 'enrollment.invalid_school');
	if (roomId) {
		const [r] = await db
			.select({ id: room.id })
			.from(room)
			.where(and(eq(room.id, roomId), eq(room.schoolId, schoolId)));
		if (!r) fail(400, 'enrollment.invalid_room');
	}
	const token = enrollCode();
	const [row] = await db
		.insert(enrollmentToken)
		.values({
			tokenHash: sha256Hex(normalizeEnrollToken(token)),
			label,
			schoolId,
			roomId,
			maxUses,
			expiresAt,
			createdBy: scope.userId
		})
		.returning({ id: enrollmentToken.id });
	await audit(
		scope,
		ip,
		'enrollment_token.create',
		{ type: 'enrollment_token', id: row.id },
		{ label, schoolId, roomId, maxUses, expiresAt: expiresAt.toISOString() }
	);
	// The plain token only ever lives in this response; the database keeps its hash.
	return {
		id: row.id,
		label,
		token,
		command: installCommand(env.webOrigin, token),
		script: renderInstallScript({ origin: env.webOrigin, token }),
		maxUses,
		expiresAt
	};
}

async function revoke({ scope, ip, p }: Ctx) {
	const [t] = await db.select().from(enrollmentToken).where(eq(enrollmentToken.id, p.id));
	if (!t) return fail(404, 'not_found');
	requireAction(scope, 'enroll', t.schoolId);
	await db
		.update(enrollmentToken)
		.set({ revokedAt: dsql`coalesce(${enrollmentToken.revokedAt}, now())` })
		.where(eq(enrollmentToken.id, t.id));
	await audit(
		scope,
		ip,
		'enrollment_token.revoke',
		{ type: 'enrollment_token', id: t.id },
		{ label: t.label }
	);
	return { id: t.id };
}

export const enrollmentRoutes: Route[] = [
	route('GET', '/api/v1/enrollment', 'enroll', overview),
	route('POST', '/api/v1/enrollment', 'enroll', create),
	route('POST', '/api/v1/enrollment/:id/revoke', 'enroll', revoke)
];
