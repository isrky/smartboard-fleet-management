// Form parsing/validation for alert rules and notification channels. No DB access (unit-tested).
import { z } from 'zod';
import { alertKinds, severities } from '../db/schema/fleet';
import { kindMeta } from '../../components/alerts/rule-kinds';

const uuid = z.uuid();
const optionalUuid = z
	.string()
	.trim()
	.transform((v) => (v === '' ? null : v))
	.pipe(uuid.nullable());

const ruleBase = z.object({
	name: z.string().trim().min(1).max(120),
	kind: z.enum(alertKinds),
	threshold: z.coerce.number().finite(),
	durationMin: z.coerce.number().int().min(1).max(1440),
	severity: z.enum(severities),
	schoolId: optionalUuid,
	channelIds: z.array(uuid).max(20),
	enabled: z.boolean()
});

export type RuleInput = z.infer<typeof ruleBase>;

export const ruleInput = ruleBase.superRefine((r, ctx) => {
	const meta = kindMeta[r.kind];
	if (meta.unit && (r.threshold < meta.min || r.threshold > meta.max)) {
		ctx.addIssue({ code: 'custom', path: ['threshold'], message: `${meta.min}–${meta.max}` });
	}
});

export type FieldErrors = Partial<Record<string, string>>;

function flatten(err: z.ZodError): FieldErrors {
	const out: FieldErrors = {};
	for (const i of err.issues) {
		const key = String(i.path[0] ?? '_');
		out[key] ??= i.message;
	}
	return out;
}

export function parseRuleForm(
	fd: FormData
): { ok: true; value: RuleInput } | { ok: false; errors: FieldErrors } {
	const kind = String(fd.get('kind') ?? '');
	const meta = (kindMeta as Record<string, (typeof kindMeta)[keyof typeof kindMeta] | undefined>)[
		kind
	];
	const res = ruleInput.safeParse({
		name: fd.get('name') ?? '',
		kind,
		// Kinds without a threshold/duration store the defaults so the row stays well-formed.
		threshold: meta && !meta.unit ? 0 : (fd.get('threshold') ?? ''),
		durationMin: meta && !meta.usesDuration ? meta.defaultDuration : (fd.get('durationMin') ?? ''),
		severity: fd.get('severity') ?? '',
		schoolId: fd.get('schoolId') ?? '',
		channelIds: fd.getAll('channelIds').map(String).filter(Boolean),
		enabled: fd.get('enabled') === 'on' || fd.get('enabled') === 'true'
	});
	return res.success ? { ok: true, value: res.data } : { ok: false, errors: flatten(res.error) };
}

// ---------------------------------------------------------------------------
// Channels
// ---------------------------------------------------------------------------

export const channelKinds = ['email', 'telegram', 'webhook'] as const;
export type ChannelKind = (typeof channelKinds)[number];

export type ChannelConfig =
	| { kind: 'email'; config: { to: string[] } }
	| { kind: 'telegram'; config: { chatId: string } }
	| { kind: 'webhook'; config: { url: string } };

export type ChannelInput = { name: string; enabled: boolean } & ChannelConfig;

const email = z.email();

/** Split a free-form recipient list (commas, semicolons, whitespace, newlines). */
export function splitRecipients(raw: string): string[] {
	return [
		...new Set(
			raw
				.split(/[\s,;]+/)
				.map((s) => s.trim().toLowerCase())
				.filter(Boolean)
		)
	];
}

export function parseChannelForm(
	fd: FormData
): { ok: true; value: ChannelInput } | { ok: false; errors: FieldErrors } {
	const errors: FieldErrors = {};
	const name = String(fd.get('name') ?? '').trim();
	if (!name || name.length > 120) errors.name = 'required';
	const enabled = fd.get('enabled') === 'on' || fd.get('enabled') === 'true';
	const kind = String(fd.get('kind') ?? '');

	let cfg: ChannelConfig | null = null;
	if (kind === 'email') {
		const to = splitRecipients(String(fd.get('to') ?? ''));
		if (to.length === 0 || to.length > 50) errors.to = 'required';
		else if (to.some((a) => !email.safeParse(a).success)) errors.to = 'email';
		else cfg = { kind, config: { to } };
	} else if (kind === 'telegram') {
		const chatId = String(fd.get('chatId') ?? '').trim();
		// Numeric chat id (groups are negative) or a public @channel username.
		if (!/^(-?\d{1,20}|@[A-Za-z0-9_]{5,32})$/.test(chatId)) errors.chatId = 'format';
		else cfg = { kind, config: { chatId } };
	} else if (kind === 'webhook') {
		const url = String(fd.get('url') ?? '').trim();
		let ok: boolean;
		try {
			const u = new URL(url);
			ok = (u.protocol === 'https:' || u.protocol === 'http:') && url.length <= 2000;
		} catch {
			ok = false;
		}
		if (!ok) errors.url = 'format';
		else cfg = { kind, config: { url } };
	} else {
		errors.kind = 'required';
	}

	if (Object.keys(errors).length || !cfg) return { ok: false, errors };
	return { ok: true, value: { name, enabled, ...cfg } };
}

/** Read a stored channel config defensively (jsonb is untyped). */
export function readChannelConfig(
	kind: string,
	config: Record<string, unknown>
): { to: string[]; chatId: string; url: string } {
	return {
		to:
			kind === 'email' && Array.isArray(config.to)
				? config.to.filter((x): x is string => typeof x === 'string')
				: [],
		chatId: kind === 'telegram' && config.chatId != null ? String(config.chatId) : '',
		url: kind === 'webhook' && typeof config.url === 'string' ? config.url : ''
	};
}
