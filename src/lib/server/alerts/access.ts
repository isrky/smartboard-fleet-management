// Scope rules shared by alert rules, channels and power schedules.
import { error } from '@sveltejs/kit';
import { can, type Scope } from '../rbac';

/**
 * May the user manage an object scoped to `schoolId`? Organisation-wide objects (null school)
 * need an unrestricted (superadmin) scope; school objects need manage_alerts on that school.
 */
export function canManageFor(scope: Scope, schoolId: string | null): boolean {
	if (!can(scope, 'manage_alerts')) return false;
	return schoolId ? can(scope, 'manage_alerts', schoolId) : scope.schoolIds === null;
}

export function requireManageFor(scope: Scope, schoolId: string | null) {
	if (!canManageFor(scope, schoolId)) error(403, 'Forbidden');
}

/** Can the user see an object scoped to `schoolId` (null = organisation-wide, visible to all)? */
export function canSee(scope: Scope, schoolId: string | null): boolean {
	return !schoolId || !scope.schoolIds || scope.schoolIds.includes(schoolId);
}
