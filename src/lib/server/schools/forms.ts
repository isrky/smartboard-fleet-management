// Validation for schools, rooms and groups. No DB or SvelteKit imports, so the web pages and the
// mobile API accept exactly the same values.
import { z } from 'zod';
import { groupColors } from '../../components/schools/colors';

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

export const roomSchema = z.object({
	name: z.string().trim().min(1, 'required').max(60, 'too_long'),
	block: z
		.string()
		.trim()
		.max(30, 'too_long')
		.transform((v) => v || null),
	floor: z
		.string()
		.trim()
		.regex(/^(-?\d{1,2})?$/, 'floor_format')
		.transform((v) => (v === '' ? null : Number(v)))
});

export const groupSchema = z.object({
	name: z.string().trim().min(1, 'required').max(60, 'too_long'),
	color: z.enum(groupColors, 'required')
});
