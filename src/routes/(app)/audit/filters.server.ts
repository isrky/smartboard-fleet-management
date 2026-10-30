// Shared by the audit page and its CSV export so both honour exactly the same filters and scope.
import { and, eq, gte, ilike, inArray, lt, or, sql, type SQL } from 'drizzle-orm';
import { auditLog } from '$lib/server/db/schema';
import type { Scope } from '$lib/server/rbac';

export type AuditFilters = {
	q: string;
	userId: string | null;
	action: string | null;
	targetType: string | null;
	from: string | null;
	to: string | null;
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function parseFilters(url: URL): AuditFilters {
	const get = (k: string) => url.searchParams.get(k)?.trim() || null;
	const from = get('from');
	const to = get('to');
	return {
		q: (get('q') ?? '').slice(0, 200),
		userId: get('user'),
		action: get('action')?.slice(0, 100) ?? null,
		targetType: get('target')?.slice(0, 50) ?? null,
		from: from && DATE.test(from) ? from : null,
		to: to && DATE.test(to) ? to : null
	};
}

/** Escape LIKE wildcards in user input. */
function like(value: string) {
	return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/**
 * Which audit entries a user may see.
 *
 * Superadmins see everything. Everyone else sees only the entries recorded for one of their
 * schools — the same rule that scopes boards and rooms. Entries with no school (organisation-
 * wide actions such as user management or settings) stay superadmin-only.
 */
export function auditScope(scope: Scope): SQL | undefined {
	if (!scope.schoolIds) return undefined;
	if (scope.schoolIds.length === 0) return sql`false`;
	return inArray(auditLog.schoolId, scope.schoolIds);
}

export function auditWhere(scope: Scope, f: AuditFilters): SQL | undefined {
	const q = f.q ? `%${like(f.q)}%` : null;
	return and(
		auditScope(scope),
		f.userId ? eq(auditLog.userId, f.userId) : undefined,
		// Action filter is a prefix: "command" matches command.create, command.cancel …
		f.action ? ilike(auditLog.action, `${like(f.action)}%`) : undefined,
		f.targetType ? eq(auditLog.targetType, f.targetType) : undefined,
		f.from ? gte(auditLog.ts, new Date(`${f.from}T00:00:00`)) : undefined,
		f.to
			? lt(auditLog.ts, new Date(new Date(`${f.to}T00:00:00`).getTime() + 86_400_000))
			: undefined,
		q
			? or(
					ilike(auditLog.action, q),
					ilike(auditLog.userEmail, q),
					ilike(auditLog.targetId, q),
					ilike(auditLog.ip, q),
					sql`${auditLog.details}::text ilike ${q}`
				)
			: undefined
	);
}
