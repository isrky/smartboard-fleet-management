// Scope rules shared by alert rules, channels and power schedules.
import { error } from '@sveltejs/kit';
import { canManageFor, canSee, type Scope } from '../core/permissions';

export { canManageFor, canSee };

export function requireManageFor(scope: Scope, schoolId: string | null) {
	if (!canManageFor(scope, schoolId)) error(403, 'Forbidden');
}
