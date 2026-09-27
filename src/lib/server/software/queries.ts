// Software page data: aggregation happens in SQL, Debian version ordering and policy
// set logic in `compliance.ts`. Every query is restricted to the caller's schools.
import {
	and,
	asc,
	count,
	countDistinct,
	desc,
	eq,
	getTableColumns,
	ilike,
	inArray,
	isNotNull,
	isNull,
	notExists,
	or,
	sql,
	type SQL
} from 'drizzle-orm';
import { db } from '$lib/server/db';
import {
	device,
	deviceGroup,
	deviceGroupMember,
	devicePackage,
	deviceUpgradable,
	packagePolicy,
	room,
	school
} from '$lib/server/db/schema';
import { can, schoolFilter, type Scope } from '$lib/server/rbac';
import {
	compareVersions,
	evaluateBoard,
	maxVersion,
	remediationPlan,
	summarize,
	type BoardFinding,
	type ComplianceSummary,
	type RemediationPlan
} from './compliance';

/** Active boards the caller may see, optionally narrowed to the top-bar school. */
export function boardWhere(scope: Scope, schoolId: string | null): SQL | undefined {
	return and(
		isNull(device.revokedAt),
		schoolFilter(scope, device.schoolId),
		schoolId ? eq(device.schoolId, schoolId) : undefined
	);
}

const boardColumns = {
	id: device.id,
	name: device.name,
	hostname: device.hostname,
	status: device.status,
	schoolId: device.schoolId,
	schoolName: school.name,
	roomName: room.name
};

export type BoardRef = {
	id: string;
	name: string;
	hostname: string;
	status: 'online' | 'offline';
	schoolId: string;
	schoolName: string;
	roomName: string | null;
};

// ---------------------------------------------------------------------------
// Status strip
// ---------------------------------------------------------------------------

export async function boardCounts(scope: Scope, schoolId: string | null) {
	const pendingExpr = sql`greatest(${device.upgradableCount}, (select count(*) from ${deviceUpgradable} where ${deviceUpgradable.deviceId} = ${device.id}))`;
	const [[boards], [pkgs]] = await Promise.all([
		db
			.select({
				total: count(),
				pending: sql<number>`count(*) filter (where ${pendingExpr} > 0)`.mapWith(Number)
			})
			.from(device)
			.where(boardWhere(scope, schoolId)),
		db
			.select({ n: countDistinct(deviceUpgradable.name) })
			.from(deviceUpgradable)
			.innerJoin(device, eq(device.id, deviceUpgradable.deviceId))
			.where(boardWhere(scope, schoolId))
	]);
	return {
		total: boards?.total ?? 0,
		pending: boards?.pending ?? 0,
		upgradablePackages: pkgs?.n ?? 0
	};
}

// ---------------------------------------------------------------------------
// Updates
// ---------------------------------------------------------------------------

export type PendingBoard = BoardRef & { pending: number; packages: string[] };

export async function pendingUpdates(scope: Scope, schoolId: string | null) {
	const pendingExpr = sql<number>`greatest(${device.upgradableCount}, count(${deviceUpgradable.name}))`;
	const boards = await db
		.select({
			...boardColumns,
			pending: pendingExpr.mapWith(Number),
			packages: sql<
				string[]
			>`coalesce(array_agg(${deviceUpgradable.name} order by ${deviceUpgradable.name}) filter (where ${deviceUpgradable.name} is not null), '{}')`
		})
		.from(device)
		.innerJoin(school, eq(school.id, device.schoolId))
		.leftJoin(room, eq(room.id, device.roomId))
		.leftJoin(deviceUpgradable, eq(deviceUpgradable.deviceId, device.id))
		.where(boardWhere(scope, schoolId))
		.groupBy(device.id, school.id, room.id)
		.having(sql`${pendingExpr} > 0`)
		.orderBy(asc(school.name), asc(room.name), asc(device.name));

	const topPackages = await db
		.select({
			name: deviceUpgradable.name,
			current: deviceUpgradable.current,
			candidate: deviceUpgradable.candidate,
			boards: count(),
			deviceIds: sql<string[]>`array_agg(${deviceUpgradable.deviceId})`
		})
		.from(deviceUpgradable)
		.innerJoin(device, eq(device.id, deviceUpgradable.deviceId))
		.where(boardWhere(scope, schoolId))
		.groupBy(deviceUpgradable.name, deviceUpgradable.current, deviceUpgradable.candidate)
		.orderBy(desc(count()), asc(deviceUpgradable.name))
		.limit(20);

	const bySchool = new Map<
		string,
		{ schoolId: string; schoolName: string; boards: PendingBoard[] }
	>();
	for (const b of boards) {
		let g = bySchool.get(b.schoolId);
		if (!g)
			bySchool.set(
				b.schoolId,
				(g = { schoolId: b.schoolId, schoolName: b.schoolName, boards: [] })
			);
		g.boards.push(b);
	}
	return { schools: [...bySchool.values()], topPackages };
}

// ---------------------------------------------------------------------------
// Versions
// ---------------------------------------------------------------------------

export type VersionRow = {
	schoolId: string;
	schoolName: string;
	version: string | null;
	boards: number;
};
/** ETAP: below/ok against the school's policy target; agent: outdated/current against the newest seen. */
export type VersionState = 'below' | 'ok' | 'outdated' | 'current' | 'unknown' | null;

export async function versionDistribution(scope: Scope, schoolId: string | null) {
	const by = (col: typeof device.etapVersion | typeof device.agentVersion) =>
		db
			.select({ schoolId: school.id, schoolName: school.name, version: col, boards: count() })
			.from(device)
			.innerJoin(school, eq(school.id, device.schoolId))
			.where(boardWhere(scope, schoolId))
			.groupBy(school.id, col)
			.orderBy(asc(school.name));
	const [etap, agent] = await Promise.all([by(device.etapVersion), by(device.agentVersion)]);
	const sortRows = (rows: VersionRow[]) =>
		rows.sort(
			(a, b) =>
				a.schoolName.localeCompare(b.schoolName) ||
				(a.version && b.version ? compareVersions(b.version, a.version) : a.version ? -1 : 1)
		);
	return { etap: sortRows(etap), agent: sortRows(agent) };
}

/** Mark ETAP rows against each school's target and agent rows against the newest agent seen. */
export function annotateVersions(
	dist: Awaited<ReturnType<typeof versionDistribution>>,
	targetFor: (schoolId: string) => string | null
) {
	const newestAgent = maxVersion(dist.agent.map((r) => r.version));
	return {
		etap: dist.etap.map((r) => {
			const target = targetFor(r.schoolId);
			const state: VersionState = !target
				? null
				: !r.version
					? 'unknown'
					: compareVersions(r.version, target) < 0
						? 'below'
						: 'ok';
			return { ...r, state };
		}),
		agent: dist.agent.map((r) => {
			const state: VersionState = !r.version
				? 'unknown'
				: newestAgent && compareVersions(r.version, newestAgent) < 0
					? 'outdated'
					: 'current';
			return { ...r, state };
		}),
		newestAgent
	};
}

// ---------------------------------------------------------------------------
// Inventory
// ---------------------------------------------------------------------------

function likePattern(q: string) {
	return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

export async function searchPackages(scope: Scope, schoolId: string | null, q: string) {
	return db
		.select({
			name: devicePackage.name,
			boards: countDistinct(devicePackage.deviceId),
			versions: countDistinct(devicePackage.version)
		})
		.from(devicePackage)
		.innerJoin(device, eq(device.id, devicePackage.deviceId))
		.where(
			and(boardWhere(scope, schoolId), q ? ilike(devicePackage.name, likePattern(q)) : undefined)
		)
		.groupBy(devicePackage.name)
		.orderBy(desc(countDistinct(devicePackage.deviceId)), asc(devicePackage.name))
		.limit(100);
}

export type PackageBoard = BoardRef & { version: string };

export async function packageDetail(scope: Scope, schoolId: string | null, name: string) {
	const where = and(boardWhere(scope, schoolId), eq(devicePackage.name, name));
	const [versions, boards, missing] = await Promise.all([
		db
			.select({ version: devicePackage.version, boards: count() })
			.from(devicePackage)
			.innerJoin(device, eq(device.id, devicePackage.deviceId))
			.where(where)
			.groupBy(devicePackage.version),
		db
			.select({ ...boardColumns, version: devicePackage.version })
			.from(devicePackage)
			.innerJoin(device, eq(device.id, devicePackage.deviceId))
			.innerJoin(school, eq(school.id, device.schoolId))
			.leftJoin(room, eq(room.id, device.roomId))
			.where(where)
			.orderBy(asc(school.name), asc(room.name), asc(device.name))
			.limit(1000),
		db
			.select({ id: device.id })
			.from(device)
			.where(
				and(
					boardWhere(scope, schoolId),
					notExists(
						db
							.select({ one: sql`1` })
							.from(devicePackage)
							.where(and(eq(devicePackage.deviceId, device.id), eq(devicePackage.name, name)))
					)
				)
			)
	]);
	versions.sort((a, b) => compareVersions(b.version, a.version));
	return { name, versions, boards, missingDeviceIds: missing.map((m) => m.id) };
}

// ---------------------------------------------------------------------------
// Policies & compliance
// ---------------------------------------------------------------------------

export type PolicyRow = typeof packagePolicy.$inferSelect & {
	schoolName: string | null;
	groupName: string | null;
	groupSchoolId: string | null;
};

/** Policies relevant to the caller: global ones plus those of their schools/groups. */
export async function listPolicies(scope: Scope): Promise<PolicyRow[]> {
	const ids = scope.schoolIds;
	const visible =
		ids === null
			? undefined
			: or(
					and(isNull(packagePolicy.schoolId), isNull(packagePolicy.groupId)),
					and(isNotNull(packagePolicy.groupId), isNull(deviceGroup.schoolId)),
					ids.length ? inArray(packagePolicy.schoolId, ids) : undefined,
					ids.length ? inArray(deviceGroup.schoolId, ids) : undefined
				);
	return db
		.select({
			...getTableColumns(packagePolicy),
			schoolName: school.name,
			groupName: deviceGroup.name,
			groupSchoolId: deviceGroup.schoolId
		})
		.from(packagePolicy)
		.leftJoin(school, eq(school.id, packagePolicy.schoolId))
		.leftJoin(deviceGroup, eq(deviceGroup.id, packagePolicy.groupId))
		.where(visible)
		.orderBy(asc(packagePolicy.name));
}

export async function getPolicy(scope: Scope, id: string): Promise<PolicyRow | null> {
	return (await listPolicies(scope)).find((p) => p.id === id) ?? null;
}

/** School that owns a policy's scope; null = organisation-wide (global or org-wide group). */
export function policyOwner(p: {
	schoolId: string | null;
	groupId: string | null;
	groupSchoolId: string | null;
}) {
	return p.schoolId ?? (p.groupId ? p.groupSchoolId : null);
}

/** Organisation-wide policies affect every school, so only unrestricted admins edit them. */
export function canEditPolicy(scope: Scope, p: Parameters<typeof policyOwner>[0]): boolean {
	if (!can(scope, 'manage_software')) return false;
	const owner = policyOwner(p);
	return owner ? can(scope, 'manage_software', owner) : scope.schoolIds === null;
}

export type ComplianceBoard = BoardRef & BoardFinding & { etapVersion: string | null };

export type PolicyCompliance = {
	boards: ComplianceBoard[];
	summary: ComplianceSummary;
	plan: RemediationPlan;
};

export async function policyCompliance(
	scope: Scope,
	policy: Pick<PolicyRow, 'schoolId' | 'groupId' | 'required' | 'forbidden' | 'targetEtapVersion'>,
	schoolId: string | null
): Promise<PolicyCompliance> {
	const names = [...new Set([...policy.required, ...policy.forbidden])];
	const policyWhere = policy.groupId
		? inArray(
				device.id,
				db
					.select({ id: deviceGroupMember.deviceId })
					.from(deviceGroupMember)
					.where(eq(deviceGroupMember.groupId, policy.groupId))
			)
		: policy.schoolId
			? eq(device.schoolId, policy.schoolId)
			: undefined;
	// Only the package names this policy mentions are aggregated per board.
	const rows = await db
		.select({
			...boardColumns,
			etapVersion: device.etapVersion,
			installed: sql<
				string[]
			>`coalesce(array_agg(${devicePackage.name}) filter (where ${devicePackage.name} is not null), '{}')`
		})
		.from(device)
		.innerJoin(school, eq(school.id, device.schoolId))
		.leftJoin(room, eq(room.id, device.roomId))
		.leftJoin(
			devicePackage,
			and(
				eq(devicePackage.deviceId, device.id),
				names.length ? inArray(devicePackage.name, names) : sql`false`
			)
		)
		.where(and(boardWhere(scope, schoolId), policyWhere))
		.groupBy(device.id, school.id, room.id)
		.orderBy(asc(school.name), asc(room.name), asc(device.name));

	const boards: ComplianceBoard[] = rows.map(({ installed, ...b }) => ({
		...b,
		...evaluateBoard(policy, { deviceId: b.id, etapVersion: b.etapVersion, installed })
	}));
	return { boards, summary: summarize(boards), plan: remediationPlan(boards) };
}

/** Compliance of every enabled policy, plus fleet-wide unions for the status strip. */
export async function fleetCompliance(
	scope: Scope,
	schoolId: string | null,
	policies: PolicyRow[]
) {
	const enabled = policies.filter((p) => p.enabled);
	const results = await Promise.all(enabled.map((p) => policyCompliance(scope, p, schoolId)));
	const byPolicy = new Map<string, PolicyCompliance>();
	const nonCompliant = new Set<string>();
	/** deviceId → highest target the board fails. */
	const belowTarget = new Map<string, { board: ComplianceBoard; target: string }>();
	enabled.forEach((p, i) => {
		const r = results[i];
		byPolicy.set(p.id, r);
		for (const b of r.boards) {
			if (!b.compliant) nonCompliant.add(b.id);
			if (b.belowTarget && p.targetEtapVersion) {
				const prev = belowTarget.get(b.id);
				const target = maxVersion([prev?.target, p.targetEtapVersion])!;
				belowTarget.set(b.id, { board: b, target });
			}
		}
	});
	return { byPolicy, nonCompliant: nonCompliant.size, belowTarget: [...belowTarget.values()] };
}

/** Highest target ETAP version per school from enabled global and school policies. */
export function schoolTargets(policies: PolicyRow[]) {
	const global = maxVersion(
		policies.filter((p) => p.enabled && !p.schoolId && !p.groupId).map((p) => p.targetEtapVersion)
	);
	const perSchool = new Map<string, string>();
	for (const p of policies) {
		if (!p.enabled || !p.schoolId || !p.targetEtapVersion) continue;
		perSchool.set(p.schoolId, maxVersion([perSchool.get(p.schoolId), p.targetEtapVersion])!);
	}
	return { global, perSchool };
}

// ---------------------------------------------------------------------------
// Targets for command pickers (schools / groups with board counts)
// ---------------------------------------------------------------------------

export async function targetOptions(scope: Scope) {
	const [schools, groups] = await Promise.all([
		db
			.select({ id: school.id, name: school.name, boards: count(device.id) })
			.from(school)
			.leftJoin(device, and(eq(device.schoolId, school.id), isNull(device.revokedAt)))
			.where(schoolFilter(scope, school.id))
			.groupBy(school.id)
			.orderBy(asc(school.name)),
		db
			.select({
				id: deviceGroup.id,
				name: deviceGroup.name,
				schoolId: deviceGroup.schoolId,
				schoolName: school.name,
				boards: count(device.id)
			})
			.from(deviceGroup)
			.leftJoin(school, eq(school.id, deviceGroup.schoolId))
			.leftJoin(deviceGroupMember, eq(deviceGroupMember.groupId, deviceGroup.id))
			.leftJoin(
				device,
				and(
					eq(device.id, deviceGroupMember.deviceId),
					isNull(device.revokedAt),
					schoolFilter(scope, device.schoolId)
				)
			)
			.where(
				scope.schoolIds === null
					? undefined
					: or(isNull(deviceGroup.schoolId), schoolFilter(scope, deviceGroup.schoolId))
			)
			.groupBy(deviceGroup.id, school.id)
			.orderBy(asc(deviceGroup.name))
	]);
	return { schools, groups };
}

export type TargetOptions = Awaited<ReturnType<typeof targetOptions>>;
