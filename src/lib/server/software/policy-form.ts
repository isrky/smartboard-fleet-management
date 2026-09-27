// Parsing of the package-policy form (pure; unit-tested).
import { parsePackageList } from './compliance';

export type PolicyScopeKind = 'global' | 'school' | 'group';

export type PolicyInput = {
	name: string;
	scope: PolicyScopeKind;
	schoolId: string | null;
	groupId: string | null;
	required: string[];
	forbidden: string[];
	targetEtapVersion: string | null;
	enabled: boolean;
};

export type PolicyFormError =
	'name' | 'scope' | 'school' | 'group' | 'invalid_packages' | 'overlap' | 'empty_rules' | 'target';

export type PolicyFormResult =
	{ ok: true; value: PolicyInput } | { ok: false; error: PolicyFormError; detail?: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** ETAP versions look like "23.4" or "23.4.1"; allow Debian-ish suffixes. */
const ETAP_VERSION = /^[0-9][0-9A-Za-z.+~-]{0,31}$/;

function text(form: FormData, key: string): string {
	const v = form.get(key);
	return typeof v === 'string' ? v.trim() : '';
}

export function parsePolicyForm(form: FormData): PolicyFormResult {
	const name = text(form, 'name');
	if (name.length < 1 || name.length > 120) return { ok: false, error: 'name' };

	const scope = text(form, 'scope') as PolicyScopeKind;
	if (!['global', 'school', 'group'].includes(scope)) return { ok: false, error: 'scope' };
	const schoolId = scope === 'school' ? text(form, 'schoolId') : '';
	const groupId = scope === 'group' ? text(form, 'groupId') : '';
	if (scope === 'school' && !UUID.test(schoolId)) return { ok: false, error: 'school' };
	if (scope === 'group' && !UUID.test(groupId)) return { ok: false, error: 'group' };

	const req = parsePackageList(text(form, 'required'));
	const forb = parsePackageList(text(form, 'forbidden'));
	const invalid = [...req.invalid, ...forb.invalid];
	if (invalid.length) return { ok: false, error: 'invalid_packages', detail: invalid.join(', ') };
	const overlap = req.packages.filter((p) => forb.packages.includes(p));
	if (overlap.length) return { ok: false, error: 'overlap', detail: overlap.join(', ') };

	const target = text(form, 'targetEtapVersion');
	if (target && !ETAP_VERSION.test(target)) return { ok: false, error: 'target' };
	if (!req.packages.length && !forb.packages.length && !target) {
		return { ok: false, error: 'empty_rules' };
	}

	return {
		ok: true,
		value: {
			name,
			scope,
			schoolId: schoolId || null,
			groupId: groupId || null,
			required: req.packages,
			forbidden: forb.packages,
			targetEtapVersion: target || null,
			enabled: form.get('enabled') === 'on' || form.get('enabled') === 'true'
		}
	};
}
