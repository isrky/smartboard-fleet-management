// Validation and shared mutations for the schools area (list + building view).
import { error, fail, type RequestEvent } from '@sveltejs/kit';
import { and, count, eq, ne } from 'drizzle-orm';
import { audit } from '$lib/server/audit';
import { db } from '$lib/server/db';
import { device, school } from '$lib/server/db/schema';
import { authorize } from '$lib/server/rbac';
import { parseForm, schoolSchema, uuid } from '$lib/server/schools/forms';
import type { SchoolFields } from '$lib/components/schools/model';

export { parseForm, schoolSchema, uuid };

/** Form field that must be a uuid; 400 otherwise. */
export function formId(form: FormData, key: string): string {
	const parsed = uuid.safeParse(String(form.get(key) ?? ''));
	if (!parsed.success) error(400, 'invalid id');
	return parsed.data;
}

/** All uuid values of a repeated form field (e.g. deviceId). */
export function formIds(form: FormData, key: string): string[] {
	const ids = form.getAll(key).map(String);
	if (ids.some((id) => !uuid.safeParse(id).success)) error(400, 'invalid id');
	return [...new Set(ids)];
}

async function codeTaken(code: string, exceptId?: string) {
	const [row] = await db
		.select({ id: school.id })
		.from(school)
		.where(and(eq(school.code, code), exceptId ? ne(school.id, exceptId) : undefined));
	return !!row;
}

export async function createSchool(event: RequestEvent, form: FormData) {
	authorize(event.locals, 'manage_users');
	const parsed = parseForm(schoolSchema, form);
	if (!parsed.ok) return fail(400, { errors: parsed.errors });
	const data: SchoolFields = parsed.data;
	if (data.code && (await codeTaken(data.code)))
		return fail(400, { errors: { code: 'code_taken' } });
	const [row] = await db.insert(school).values(data).returning({ id: school.id });
	await audit(
		event,
		'school.create',
		{ type: 'school', id: row.id },
		{ name: data.name, code: data.code }
	);
	return { id: row.id };
}

export async function updateSchool(event: RequestEvent, id: string, form: FormData) {
	authorize(event.locals, 'manage_school', id);
	const parsed = parseForm(schoolSchema, form);
	if (!parsed.ok) return fail(400, { errors: parsed.errors });
	const data: SchoolFields = parsed.data;
	const [before] = await db.select().from(school).where(eq(school.id, id));
	if (!before) return fail(404, { message: 'not_found' });
	if (data.code && (await codeTaken(data.code, id)))
		return fail(400, { errors: { code: 'code_taken' } });
	await db.update(school).set(data).where(eq(school.id, id));
	const changed = (Object.keys(data) as (keyof SchoolFields)[]).filter(
		(k) => before[k] !== data[k]
	);
	await audit(event, 'school.update', { type: 'school', id }, { name: data.name, changed });
	return { id };
}

export async function deleteSchool(event: RequestEvent, id: string) {
	authorize(event.locals, 'manage_users');
	const [row] = await db.select({ name: school.name }).from(school).where(eq(school.id, id));
	if (!row) return fail(404, { message: 'not_found' });
	// Includes revoked boards: the FK is `restrict`, so any device row blocks deletion.
	const [{ n }] = await db.select({ n: count() }).from(device).where(eq(device.schoolId, id));
	if (n > 0) return fail(409, { message: 'has_devices', count: n });
	await db.delete(school).where(eq(school.id, id));
	// The entry cannot point at a school row that no longer exists.
	await audit(event, 'school.delete', { type: 'school', id, schoolId: null }, { name: row.name });
	return { id };
}
