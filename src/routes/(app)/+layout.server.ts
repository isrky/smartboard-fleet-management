import { and, asc, count, eq } from 'drizzle-orm';
import { themeFromCookie } from '$lib/theme';
import { selectedSchoolId } from '$lib/server/context';
import { db } from '$lib/server/db';
import { alert, device, school } from '$lib/server/db/schema';
import { authorize, can, schoolFilter } from '$lib/server/rbac';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals, cookies, depends }) => {
	depends('app:shell');
	const scope = authorize(locals, 'view');
	const [schools, [openAlerts]] = await Promise.all([
		db
			.select({ id: school.id, name: school.name })
			.from(school)
			.where(schoolFilter(scope, school.id))
			.orderBy(asc(school.name)),
		db
			.select({ n: count() })
			.from(alert)
			.innerJoin(device, eq(device.id, alert.deviceId))
			// Only unacknowledged alerts: acknowledging one clears it from the sidebar badge.
			.where(and(eq(alert.status, 'open'), schoolFilter(scope, device.schoolId)))
	]);
	return {
		user: { name: locals.user!.name, email: scope.email, role: scope.role },
		schools,
		selectedSchoolId: selectedSchoolId(cookies, scope),
		openAlerts: openAlerts?.n ?? 0,
		theme: themeFromCookie(cookies.get('theme')),
		permissions: {
			command: can(scope, 'command'),
			remote: can(scope, 'remote'),
			terminal: can(scope, 'terminal'),
			enroll: can(scope, 'enroll'),
			manageSchool: can(scope, 'manage_school'),
			manageSoftware: can(scope, 'manage_software'),
			manageScripts: can(scope, 'manage_scripts'),
			manageAlerts: can(scope, 'manage_alerts'),
			manageUsers: can(scope, 'manage_users'),
			audit: can(scope, 'audit')
		}
	};
};
