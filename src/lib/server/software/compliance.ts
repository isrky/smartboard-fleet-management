// Package-policy compliance: pure logic (no DB) so it can be unit-tested.
// The DB side (`queries.ts`) aggregates, per board, only the package names a policy
// cares about; this module turns those facts into findings and a remediation plan.

/** Package names as accepted by the agent's apt commands (see `commandArgs` in the protocol). */
export const PACKAGE_NAME = /^[a-z0-9][a-z0-9+.-]*$/;

// ---------------------------------------------------------------------------
// Debian version ordering (dpkg's algorithm), used for ETAP "23.2" < "23.4" and
// package versions such as "7.4.7-1" < "7.4.7-1+deb12u5".
// ---------------------------------------------------------------------------

function isDigit(c: string | undefined): boolean {
	return c !== undefined && c >= '0' && c <= '9';
}

/** dpkg character weight: '~' sorts before everything, even the end of the string. */
function order(c: string | undefined): number {
	if (c === undefined || isDigit(c)) return 0;
	if (c === '~') return -1;
	if (/[A-Za-z]/.test(c)) return c.charCodeAt(0);
	return c.charCodeAt(0) + 256;
}

function verrevcmp(a: string, b: string): number {
	let i = 0;
	let j = 0;
	while (i < a.length || j < b.length) {
		let firstDiff = 0;
		while ((i < a.length && !isDigit(a[i])) || (j < b.length && !isDigit(b[j]))) {
			const ac = order(a[i]);
			const bc = order(b[j]);
			if (ac !== bc) return ac - bc;
			i++;
			j++;
		}
		while (a[i] === '0') i++;
		while (b[j] === '0') j++;
		while (isDigit(a[i]) && isDigit(b[j])) {
			if (!firstDiff) firstDiff = a.charCodeAt(i) - b.charCodeAt(j);
			i++;
			j++;
		}
		if (isDigit(a[i])) return 1;
		if (isDigit(b[j])) return -1;
		if (firstDiff) return firstDiff;
	}
	return 0;
}

function splitVersion(v: string) {
	let rest = v.trim();
	let epoch = 0;
	const colon = rest.indexOf(':');
	if (colon > 0 && /^\d+$/.test(rest.slice(0, colon))) {
		epoch = Number(rest.slice(0, colon));
		rest = rest.slice(colon + 1);
	}
	const dash = rest.lastIndexOf('-');
	return dash > 0
		? { epoch, upstream: rest.slice(0, dash), revision: rest.slice(dash + 1) }
		: { epoch, upstream: rest, revision: '' };
}

/** Compare two Debian-style versions. Returns -1, 0 or 1. */
export function compareVersions(a: string, b: string): -1 | 0 | 1 {
	const va = splitVersion(a);
	const vb = splitVersion(b);
	const r =
		va.epoch !== vb.epoch
			? va.epoch - vb.epoch
			: verrevcmp(va.upstream, vb.upstream) || verrevcmp(va.revision, vb.revision);
	return r < 0 ? -1 : r > 0 ? 1 : 0;
}

/** Highest version in the list (null for an empty list). */
export function maxVersion(versions: Iterable<string | null | undefined>): string | null {
	let best: string | null = null;
	for (const v of versions) {
		if (!v) continue;
		if (best === null || compareVersions(v, best) > 0) best = v;
	}
	return best;
}

// ---------------------------------------------------------------------------
// Compliance
// ---------------------------------------------------------------------------

export type PolicyRules = {
	required: string[];
	forbidden: string[];
	targetEtapVersion: string | null;
};

export type BoardFacts = {
	deviceId: string;
	etapVersion: string | null;
	/** Installed package names; only names in `required ∪ forbidden` matter. */
	installed: Iterable<string>;
};

export type BoardFinding = {
	deviceId: string;
	missing: string[];
	forbiddenPresent: string[];
	/** Board reports an ETAP version lower than the policy target. */
	belowTarget: boolean;
	/** Policy has a target but the board has not reported its ETAP version yet. */
	etapUnknown: boolean;
	compliant: boolean;
};

export function evaluateBoard(rules: PolicyRules, board: BoardFacts): BoardFinding {
	const installed = new Set(board.installed);
	const missing = rules.required.filter((p) => !installed.has(p));
	const forbiddenPresent = rules.forbidden.filter((p) => installed.has(p));
	const target = rules.targetEtapVersion;
	const etapUnknown = !!target && !board.etapVersion;
	const belowTarget =
		!!target && !!board.etapVersion && compareVersions(board.etapVersion, target) < 0;
	return {
		deviceId: board.deviceId,
		missing,
		forbiddenPresent,
		belowTarget,
		etapUnknown,
		compliant: missing.length === 0 && forbiddenPresent.length === 0 && !belowTarget
	};
}

export type ComplianceSummary = {
	boards: number;
	compliant: number;
	missingRequired: number;
	forbiddenPresent: number;
	belowTarget: number;
	etapUnknown: number;
};

export function summarize(findings: BoardFinding[]): ComplianceSummary {
	const s: ComplianceSummary = {
		boards: findings.length,
		compliant: 0,
		missingRequired: 0,
		forbiddenPresent: 0,
		belowTarget: 0,
		etapUnknown: 0
	};
	for (const f of findings) {
		if (f.compliant) s.compliant++;
		if (f.missing.length) s.missingRequired++;
		if (f.forbiddenPresent.length) s.forbiddenPresent++;
		if (f.belowTarget) s.belowTarget++;
		if (f.etapUnknown) s.etapUnknown++;
	}
	return s;
}

export type RemediationStep = { packages: string[]; deviceIds: string[] };

export type RemediationPlan = {
	/** apt_install of the missing required packages on the boards missing any of them. */
	install: RemediationStep | null;
	/** apt_remove of the forbidden packages actually found, on the boards that have them. */
	remove: RemediationStep | null;
	/** Full apt_upgrade on boards below the target ETAP version. */
	upgrade: { deviceIds: string[] } | null;
};

/**
 * One command per remediation kind. apt is idempotent for already-installed/absent
 * packages, so installing the union of missing packages on every affected board is safe;
 * removal only names packages seen in the fleet so apt never fails on unknown names.
 */
export function remediationPlan(findings: BoardFinding[]): RemediationPlan {
	const installPkgs = new Set<string>();
	const installIds: string[] = [];
	const removePkgs = new Set<string>();
	const removeIds: string[] = [];
	const upgradeIds: string[] = [];
	for (const f of findings) {
		if (f.missing.length) {
			installIds.push(f.deviceId);
			f.missing.forEach((p) => installPkgs.add(p));
		}
		if (f.forbiddenPresent.length) {
			removeIds.push(f.deviceId);
			f.forbiddenPresent.forEach((p) => removePkgs.add(p));
		}
		if (f.belowTarget) upgradeIds.push(f.deviceId);
	}
	return {
		install: installIds.length
			? { packages: [...installPkgs].sort(), deviceIds: installIds }
			: null,
		remove: removeIds.length ? { packages: [...removePkgs].sort(), deviceIds: removeIds } : null,
		upgrade: upgradeIds.length ? { deviceIds: upgradeIds } : null
	};
}

/** Split a free-form package list ("vlc, gimp\nfirefox-esr") into unique valid names. */
export function parsePackageList(input: string): { packages: string[]; invalid: string[] } {
	const words = input
		.split(/[\s,;]+/)
		.map((w) => w.trim().toLowerCase())
		.filter(Boolean);
	const packages: string[] = [];
	const invalid: string[] = [];
	for (const w of new Set(words)) (PACKAGE_NAME.test(w) ? packages : invalid).push(w);
	return { packages: packages.sort(), invalid };
}
