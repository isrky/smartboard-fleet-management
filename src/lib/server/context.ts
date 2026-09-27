import type { Cookies } from '@sveltejs/kit';
import type { Scope } from './rbac';

export const SCHOOL_COOKIE = 'school';

/**
 * The school chosen in the top-bar switcher (null = all schools the user can see).
 * Pages use this as their default school filter.
 */
export function selectedSchoolId(cookies: Cookies, scope: Scope): string | null {
	const id = cookies.get(SCHOOL_COOKIE);
	if (!id) return null;
	if (scope.schoolIds && !scope.schoolIds.includes(id)) return null;
	return id;
}
