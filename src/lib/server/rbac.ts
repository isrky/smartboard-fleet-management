import { error, redirect } from '@sveltejs/kit';
import { eq, inArray, type AnyColumn, type SQL } from 'drizzle-orm';
import { db } from './db';
import { roles, userSchool, type Role } from './db/schema';

export type Action =
	| 'view'
	| 'command' // send commands, run jobs
	| 'remote' // remote desktop
	| 'terminal' // web terminal (root shell on the board, so superadmin only)
	| 'enroll' // create enrollment tokens
	| 'manage_school' // rooms, groups, device metadata
	| 'manage_software' // package policies, installs/removals
	| 'manage_scripts' // script library (runs as root fleet-wide, so superadmin only)
	| 'manage_alerts' // rules, channels, schedules
	| 'manage_users' // users, global settings
	| 'audit';

const matrix: Record<Role, Action[]> = {
	viewer: ['view'],
	technician: ['view', 'command', 'remote', 'enroll'],
	school_admin: [
		'view',
		'command',
		'remote',
		// Terminal and scripts are scoped to the admin's own schools: the shell/script runs on a
		// board the admin already controls, and edit rights stay with the author (see scripts/*).
		'terminal',
		'enroll',
		'manage_school',
		'manage_software',
		'manage_scripts',
		'manage_alerts',
		'audit'
	],
	superadmin: [
		'view',
		'command',
		'remote',
		'enroll',
		'manage_school',
		'manage_software',
		'manage_alerts',
		'manage_scripts',
		'terminal',
		'manage_users',
		'audit'
	]
};

export type Scope = {
	userId: string;
	email: string;
	role: Role;
	/** null = all schools (superadmin) */
	schoolIds: string[] | null;
};

export function asRole(value: unknown): Role {
	return roles.includes(value as Role) ? (value as Role) : 'viewer';
}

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

export function can(scope: Scope, action: Action, schoolId?: string | null): boolean {
	if (!matrix[scope.role].includes(action)) return false;
	if (schoolId && scope.schoolIds && !scope.schoolIds.includes(schoolId)) return false;
	return true;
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
