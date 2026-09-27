// Validation and shared mutations for the schools area (list + building view).
import { error, fail, type RequestEvent } from '@sveltejs/kit';
import { and, count, eq, ne } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '$lib/server/audit';
import { db } from '$lib/server/db';
import { device, school } from '$lib/server/db/schema';
import { authorize } from '$lib/server/rbac';
import type { SchoolFields } from '$lib/components/schools/model';

const optionalText = (max: number) =>
	z
		.string()
		.trim()
		.max(max, 'too_long')
		.transform((v) => v || null);

export const schoolSchema = z.object({
	name: z.string().trim().min(2, 'too_short').max(120, 'too_long'),
	/** MEB kurum kodu: 6–8 digits */
	code: z
		.string()
		.trim()
		.regex(/^(\d{6,8})?$/, 'code_format')
		.transform((v) => v || null),
	city: optionalText(60),
	district: optionalText(60),
	address: optionalText(300),
	contactName: optionalText(120),
	contactPhone: z
		.string()
		.trim()
		.regex(/^([+0-9 ()-]{7,20})?$/, 'phone_format')
		.transform((v) => v || null)
});

export const uuid = z.string().uuid();

type Parsed<T> = { ok: true; data: T } | { ok: false; errors: Record<string, string> };

/** Parse a FormData with a zod object schema; missing fields are treated as ''. */
export function parseForm<S extends z.ZodObject>(schema: S, form: FormData): Parsed<z.output<S>> {
	const raw: Record<string, string> = {};
	for (const key of Object.keys(schema.shape)) raw[key] = String(form.get(key) ?? '');
	const result = schema.safeParse(raw);
	if (result.success) return { ok: true, data: result.data };
	const errors: Record<string, string> = {};
	for (const issue of result.error.issues) {
		const key = String(issue.path[0] ?? 'form');
		errors[key] ??= issue.message;
	}
	return { ok: false, errors };
}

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
	await audit(event, 'school.delete', { type: 'school', id }, { name: row.name });
	return { id };
}
