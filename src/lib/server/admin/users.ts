// User administration for the settings page: `core/user-admin.ts` bound to the web database, plus the
// read-only permission matrix.
import { userAdmin } from '../core/user-admin';
import { db } from '../db';
import { roles, type Role } from '../db/schema';
import { can, type Action, type Scope } from '../rbac';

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

export const {
	listUsers,
	superadminCount,
	getUser,
	emailTaken,
	createUser,
	updateAccess,
	setPassword,
	lockUser,
	deleteUser
} = userAdmin(db);
