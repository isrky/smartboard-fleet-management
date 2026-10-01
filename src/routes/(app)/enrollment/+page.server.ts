import { error, fail } from '@sveltejs/kit';
import { and, asc, count, desc, eq, gt, gte, isNull, lt, sql as dsql } from 'drizzle-orm';
import { renderInstallScript } from '$lib/server/admin/install-script';
import { installCommand, parseTokenForm } from '$lib/server/admin/validation';
import { audit } from '$lib/server/audit';
import { selectedSchoolId } from '$lib/server/context';
import { enrollCode, normalizeEnrollToken, sha256Hex } from '$lib/server/core/crypto';
import { db } from '$lib/server/db';
import { device, enrollmentToken, room, school, user } from '$lib/server/db/schema';
import { authorize, can, schoolFilter } from '$lib/server/rbac';
import { findReleaseFile } from '$lib/server/releases';
import type { Actions, PageServerLoad } from './$types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const load: PageServerLoad = async ({ locals, cookies }) => {
	const scope = authorize(locals, 'enroll');
	const now = new Date();
	const weekAgo = new Date(now.getTime() - 7 * 86_400_000);

	const [rooms, tokens, recent, [enrolledWeek], latest, boards] = await Promise.all([
		db
			.select({
				id: room.id,
				schoolId: room.schoolId,
				name: room.name,
				block: room.block,
				floor: room.floor
			})
			.from(room)
			.where(schoolFilter(scope, room.schoolId))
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
					schoolFilter(scope, enrollmentToken.schoolId)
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
			.where(and(isNull(device.revokedAt), schoolFilter(scope, device.schoolId)))
			.orderBy(desc(device.enrolledAt))
			.limit(20),
		db
			.select({ n: count() })
			.from(device)
			.where(
				and(
					isNull(device.revokedAt),
					gte(device.enrolledAt, weekAgo),
					schoolFilter(scope, device.schoolId)
				)
			),
		// What the install one-liner will actually download.
		findReleaseFile('latest', 'deb'),
		// Boards per recent token: the live rollout list and the per-token breakdown.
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
					isNull(device.revokedAt),
					isNull(enrollmentToken.revokedAt),
					gt(enrollmentToken.expiresAt, now),
					schoolFilter(scope, device.schoolId)
				)
			)
			.orderBy(desc(device.enrolledAt))
			.limit(2000)
	]);

	return {
		rooms,
		tokens,
		recent,
		boards,
		enrolledWeek: enrolledWeek?.n ?? 0,
		latestRelease: latest?.version ?? null,
		canManageReleases: can(scope, 'manage_users'),
		defaultSchoolId: selectedSchoolId(cookies, scope)
	};
};

export const actions: Actions = {
	create: async (event) => {
		const { locals, request, url } = event;
		authorize(locals, 'enroll');
		const parsed = parseTokenForm(await request.formData());
		if (!parsed.ok) return fail(400, { action: 'create' as const, error: parsed.error });
		const input = parsed.value;
		// Authorize against the school actually being enrolled into (never trust the form).
		authorize(locals, 'enroll', input.schoolId);

		const [s] = await db
			.select({ id: school.id })
			.from(school)
			.where(eq(school.id, input.schoolId));
		if (!s) return fail(400, { action: 'create' as const, error: 'invalid_school' as const });
		if (input.roomId) {
			const [r] = await db
				.select({ id: room.id })
				.from(room)
				.where(and(eq(room.id, input.roomId), eq(room.schoolId, input.schoolId)));
			if (!r) return fail(400, { action: 'create' as const, error: 'invalid_room' as const });
		}

		const token = enrollCode();
		const [row] = await db
			.insert(enrollmentToken)
			.values({
				tokenHash: sha256Hex(normalizeEnrollToken(token)),
				label: input.label,
				schoolId: input.schoolId,
				roomId: input.roomId,
				maxUses: input.maxUses,
				expiresAt: input.expiresAt,
				createdBy: locals.scope!.userId
			})
			.returning({ id: enrollmentToken.id });
		await audit(
			event,
			'enrollment_token.create',
			{ type: 'enrollment_token', id: row.id },
			{
				label: input.label,
				schoolId: input.schoolId,
				roomId: input.roomId,
				maxUses: input.maxUses,
				expiresAt: input.expiresAt.toISOString()
			}
		);

		// The plain token only ever lives in this response; the DB keeps its sha256.
		return {
			action: 'create' as const,
			created: {
				id: row.id,
				label: input.label,
				token,
				command: installCommand(url.origin, token),
				// Saved as kur.sh next to the .deb on a USB stick.
				script: renderInstallScript({ origin: url.origin, token }),
				maxUses: input.maxUses,
				expiresAt: input.expiresAt
			}
		};
	},

	revoke: async (event) => {
		const { locals, request } = event;
		authorize(locals, 'enroll');
		const id = String((await request.formData()).get('id') ?? '');
		if (!UUID.test(id))
			return fail(400, { action: 'revoke' as const, error: 'not_found' as const });
		const [t] = await db
			.select({
				id: enrollmentToken.id,
				schoolId: enrollmentToken.schoolId,
				label: enrollmentToken.label
			})
			.from(enrollmentToken)
			.where(eq(enrollmentToken.id, id));
		if (!t) error(404, 'Token not found');
		authorize(locals, 'enroll', t.schoolId);
		await db
			.update(enrollmentToken)
			.set({ revokedAt: dsql`coalesce(${enrollmentToken.revokedAt}, now())` })
			.where(eq(enrollmentToken.id, t.id));
		await audit(
			event,
			'enrollment_token.revoke',
			{ type: 'enrollment_token', id: t.id },
			{ label: t.label }
		);
		return { action: 'revoke' as const, revoked: t.label };
	}
};
