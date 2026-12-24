import { error, redirect } from '@sveltejs/kit';
import { eq, inArray, type AnyColumn, type SQL } from 'drizzle-orm';
import { asRole, can, type Action, type Scope } from './core/permissions';
import { db } from './db';
import { userSchool } from './db/schema';

export { asRole, can };
export type { Action, Scope };

export async function loadScope(user: {
	id: string;
	email: string;
	role?: unknown;
}): Promise<Scope> {
	const role = asRole(user.role);
	const schoolIds =
		role === 'superadmin'
			? null
			: (
					await db
						.select({ id: userSchool.schoolId })
						.from(userSchool)
						.where(eq(userSchool.userId, user.id))
				).map((r) => r.id);
	return { userId: user.id, email: user.email, role, schoolIds };
}

/** Returns the scope or throws 401/403. Pass `schoolId` when acting on a specific school's data. */
export function authorize(locals: App.Locals, action: Action, schoolId?: string | null): Scope {
	const scope = locals.scope;
	if (!scope) redirect(303, '/login');
	if (!can(scope, action, schoolId)) error(403, 'Forbidden');
	return scope;
}

/** WHERE clause restricting `column` (a school id column) to the scope's schools. */
export function schoolFilter(scope: Scope, column: AnyColumn): SQL | undefined {
	if (!scope.schoolIds) return undefined;
	// No schools assigned: match nothing.
	if (scope.schoolIds.length === 0)
		return inArray(column, ['00000000-0000-0000-0000-000000000000']);
	return inArray(column, scope.schoolIds);
}
