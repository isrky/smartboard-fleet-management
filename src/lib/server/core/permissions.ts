// RBAC matrix and scope rules. Free of SvelteKit imports so the web console and the mobile API
// (mobile/server) share one definition instead of two copies that drift apart.
import { roles, type Role } from '../db/schema/fleet';

export type Action =
	| 'view'
	| 'command' // send commands, run jobs
	| 'remote' // remote desktop
	| 'terminal' // web terminal (root shell on the board)
	| 'enroll' // create enrollment tokens
	| 'manage_school' // rooms, groups, device metadata
	| 'manage_software' // package policies, installs/removals
	| 'manage_scripts' // script library (runs as root on the boards)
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

export function can(scope: Scope, action: Action, schoolId?: string | null): boolean {
	if (!matrix[scope.role].includes(action)) return false;
	if (schoolId && scope.schoolIds && !scope.schoolIds.includes(schoolId)) return false;
	return true;
}

/** Everything the role may do, for clients that hide controls the server would refuse. */
export function actionsOf(role: Role): Action[] {
	return [...matrix[role]];
}

/**
 * May the user manage an object scoped to `schoolId`? Organisation-wide objects (null school)
 * need an unrestricted (superadmin) scope; school objects need manage_alerts on that school.
 */
export function canManageFor(scope: Scope, schoolId: string | null): boolean {
	if (!can(scope, 'manage_alerts')) return false;
	return schoolId ? can(scope, 'manage_alerts', schoolId) : scope.schoolIds === null;
}

/** Can the user see an object scoped to `schoolId` (null = organisation-wide, visible to all)? */
export function canSee(scope: Scope, schoolId: string | null): boolean {
	return !schoolId || !scope.schoolIds || scope.schoolIds.includes(schoolId);
}
