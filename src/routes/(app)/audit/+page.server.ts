import { asc, desc, eq, inArray, isNotNull, and, sql } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { auditLog, user, userSchool } from '$lib/server/db/schema';
import { authorize } from '$lib/server/rbac';
import { auditScope, auditWhere, parseFilters } from '$lib/server/core/audit-filter';
import type { PageServerLoad } from './$types';

const PAGE_SIZE = 50;

export const load: PageServerLoad = async ({ locals, url }) => {
	const scope = authorize(locals, 'audit');
	const filters = parseFilters(url);
	const page = Math.max(1, Number.parseInt(url.searchParams.get('page') ?? '1', 10) || 1);
	const where = auditWhere(scope, filters);
	const visible = auditScope(scope);

	const [entries, [strip], users, actions, targetTypes] = await Promise.all([
		db
			.select({
				id: auditLog.id,
				ts: auditLog.ts,
				userId: auditLog.userId,
				userEmail: auditLog.userEmail,
				userName: user.name,
				action: auditLog.action,
				targetType: auditLog.targetType,
				targetId: auditLog.targetId,
				details: auditLog.details,
				ip: auditLog.ip,
				fullCount: sql<number>`(count(*) over ())::int`
			})
			.from(auditLog)
			.leftJoin(user, eq(user.id, auditLog.userId))
			.where(where)
			.orderBy(desc(auditLog.ts), desc(auditLog.id))
			.limit(PAGE_SIZE)
			.offset((page - 1) * PAGE_SIZE),
		db
			.select({
				total: sql<number>`(count(*))::int`,
				last24h: sql<number>`(count(*) filter (where ${auditLog.ts} > now() - interval '24 hours'))::int`,
				actors: sql<number>`(count(distinct ${auditLog.userId}))::int`,
				first: sql<Date | null>`min(${auditLog.ts})`.mapWith(auditLog.ts)
			})
			.from(auditLog)
			.where(where),
		// People the viewer can filter by: everyone for superadmins, else colleagues of their schools.
		scope.schoolIds
			? db
					.selectDistinct({ id: user.id, name: user.name, email: user.email })
					.from(user)
					.innerJoin(userSchool, eq(userSchool.userId, user.id))
					.where(
						inArray(
							userSchool.schoolId,
							scope.schoolIds.length ? scope.schoolIds : ['00000000-0000-0000-0000-000000000000']
						)
					)
					.orderBy(asc(user.name))
			: db
					.select({ id: user.id, name: user.name, email: user.email })
					.from(user)
					.orderBy(asc(user.name)),
		db
			.selectDistinct({ prefix: sql<string>`split_part(${auditLog.action}, '.', 1)` })
			.from(auditLog)
			.where(visible)
			.orderBy(sql`1`),
		db
			.selectDistinct({ type: sql<string>`${auditLog.targetType}` })
			.from(auditLog)
			.where(and(visible, isNotNull(auditLog.targetType)))
			.orderBy(sql`1`)
	]);

	return {
		filters,
		scoped: scope.schoolIds !== null,
		page,
		pageSize: PAGE_SIZE,
		total: entries[0]?.fullCount ?? 0,
		strip: strip ?? { total: 0, last24h: 0, actors: 0, first: null },
		entries,
		options: {
			users,
			actions: actions.map((a) => a.prefix).filter(Boolean),
			targetTypes: targetTypes.map((t) => t.type)
		}
	};
};
