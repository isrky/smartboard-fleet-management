// Package updates, versions, inventory, policies and the script library (web: /software, /scripts).
import {
	and,
	asc,
	count,
	countDistinct,
	desc,
	eq,
	getTableColumns,
	ilike,
	isNotNull,
	isNull,
	inArray,
	or,
	sql as dsql
} from 'drizzle-orm';
import { sha256Hex, verifyEd25519 } from '../../src/lib/server/core/crypto';
import {
	evaluateBoard,
	summarize,
	type ComplianceSummary
} from '../../src/lib/server/software/compliance';
import { parsePolicyForm } from '../../src/lib/server/software/policy-form';
import {
	parseScriptForm,
	starterScripts,
	type ScriptInput
} from '../../src/lib/server/software/script-form';
import { audit, can, canSee, db, schema, secrets, type Scope } from './context';
import { bool, fail, likePattern, schoolWhere, text, toForm, uuidOrNull } from './http';
import { deviceWhere, groupOptions, schoolOptions, visibleScripts } from './queries';
import { route, type Ctx, type Route } from './router';

const {
	device,
	deviceGroup,
	deviceGroupMember,
	devicePackage,
	deviceUpgradable,
	packagePolicy,
	room,
	school,
	script,
	user
} = schema;

// ---------------------------------------------------------------------------
// Policies

/** Policies relevant to the caller: organisation-wide ones plus those of their schools/groups. */
async function listPolicies(scope: Scope) {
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
		.where(
			scope.schoolIds === null
				? undefined
				: or(
						and(isNull(packagePolicy.schoolId), isNull(packagePolicy.groupId)),
						and(isNotNull(packagePolicy.groupId), isNull(deviceGroup.schoolId)),
						schoolWhere(scope, packagePolicy.schoolId),
						schoolWhere(scope, deviceGroup.schoolId)
					)
		)
		.orderBy(asc(packagePolicy.name));
}

type Policy = Awaited<ReturnType<typeof listPolicies>>[number];

/** Organisation-wide policies affect every school, so only unrestricted admins edit them. */
function canOwnPolicy(scope: Scope, owner: string | null): boolean {
	return owner
		? can(scope, 'manage_software', owner)
		: can(scope, 'manage_software') && scope.schoolIds === null;
}

const canEditPolicy = (scope: Scope, p: Policy) =>
	canOwnPolicy(scope, p.schoolId ?? (p.groupId ? p.groupSchoolId : null));

async function loadPolicy(scope: Scope, id: string) {
	const row = (await listPolicies(scope)).find((p) => p.id === id);
	if (!row) return fail(404, 'not_found');
	if (!canEditPolicy(scope, row)) fail(403, 'forbidden');
	return row;
}

async function options({ scope }: Pick<Ctx, 'scope'>) {
	const [groups, schools] = await Promise.all([groupOptions(scope), schoolOptions(scope)]);
	return {
		groups: groups.filter((g) => canOwnPolicy(scope, g.schoolId)),
		schools,
		canCreateGlobal: canOwnPolicy(scope, null),
		canManage: can(scope, 'manage_software')
	};
}

async function savePolicy({ scope, ip, input, p }: Ctx) {
	const existing = p.id ? await loadPolicy(scope, p.id) : null;
	const words = (v: unknown) => (Array.isArray(v) ? v.join('\n') : v);
	const parsed = parsePolicyForm(
		toForm({ ...input, required: words(input.required), forbidden: words(input.forbidden) })
	);
	if (!parsed.ok) return fail(400, `policy.${parsed.error}`, parsed.detail);
	const { name, schoolId, groupId, required, forbidden, targetEtapVersion, enabled } = parsed.value;
	let owner = schoolId;
	if (groupId) {
		const [g] = await db
			.select({ schoolId: deviceGroup.schoolId })
			.from(deviceGroup)
			.where(eq(deviceGroup.id, groupId));
		if (!g) return fail(400, 'policy.group');
		owner = g.schoolId;
	}
	if (!canOwnPolicy(scope, owner)) fail(403, 'forbidden');
	const values = { name, schoolId, groupId, required, forbidden, targetEtapVersion, enabled };
	if (existing) {
		await db.update(packagePolicy).set(values).where(eq(packagePolicy.id, existing.id));
		await audit(
			scope,
			ip,
			'package_policy.update',
			{ type: 'package_policy', id: existing.id },
			values
		);
		return { id: existing.id };
	}
	const [row] = await db.insert(packagePolicy).values(values).returning({ id: packagePolicy.id });
	await audit(scope, ip, 'package_policy.create', { type: 'package_policy', id: row.id }, values);
	return { id: row.id };
}

async function togglePolicy({ scope, ip, input, p }: Ctx) {
	const row = await loadPolicy(scope, p.id);
	const enabled = bool(input.enabled);
	await db.update(packagePolicy).set({ enabled }).where(eq(packagePolicy.id, row.id));
	await audit(
		scope,
		ip,
		enabled ? 'package_policy.enable' : 'package_policy.disable',
		{ type: 'package_policy', id: row.id },
		{ name: row.name }
	);
	return { id: row.id, enabled };
}

async function deletePolicy({ scope, ip, p }: Ctx) {
	const row = await loadPolicy(scope, p.id);
	await db.delete(packagePolicy).where(eq(packagePolicy.id, row.id));
	await audit(
		scope,
		ip,
		'package_policy.delete',
		{ type: 'package_policy', id: row.id, schoolId: row.schoolId ?? row.groupSchoolId },
		{ name: row.name }
	);
	return { id: row.id };
}

// ---------------------------------------------------------------------------
// Fleet software

/** Boards report a count and a list; right after a report only one of them may be there yet. */
const PENDING = dsql<number>`greatest(${device.upgradableCount}, (select count(*) from ${deviceUpgradable} where ${deviceUpgradable.deviceId} = ${device.id}))`;

function packageCounts(where: ReturnType<typeof deviceWhere>) {
	return Promise.all([
		db
			.select({ n: countDistinct(deviceUpgradable.name) })
			.from(deviceUpgradable)
			.innerJoin(device, eq(device.id, deviceUpgradable.deviceId))
			.where(where),
		db
			.select({ n: countDistinct(devicePackage.name) })
			.from(devicePackage)
			.innerJoin(device, eq(device.id, devicePackage.deviceId))
			.where(where)
	]).then(([[upgradable], [packages]]) => ({ upgradable: upgradable.n, packages: packages.n }));
}

/** How many boards each enabled policy covers and how many of them follow it. */
async function compliance(where: ReturnType<typeof deviceWhere>, policies: Policy[]) {
	const enabled = policies.filter((p) => p.enabled);
	const byPolicy = new Map<string, ComplianceSummary>();
	const nonCompliant = new Set<string>();
	const belowTarget = new Set<string>();
	if (enabled.length) {
		// Only the packages some policy mentions matter.
		const names = [...new Set(enabled.flatMap((p) => [...p.required, ...p.forbidden]))];
		const [boards, packages, members] = await Promise.all([
			db
				.select({ id: device.id, schoolId: device.schoolId, etapVersion: device.etapVersion })
				.from(device)
				.where(where),
			names.length
				? db
						.select({ deviceId: devicePackage.deviceId, name: devicePackage.name })
						.from(devicePackage)
						.innerJoin(device, eq(device.id, devicePackage.deviceId))
						.where(and(where, inArray(devicePackage.name, names)))
				: [],
			db
				.select({ groupId: deviceGroupMember.groupId, deviceId: deviceGroupMember.deviceId })
				.from(deviceGroupMember)
				.innerJoin(device, eq(device.id, deviceGroupMember.deviceId))
				.where(where)
		]);
		const installed = Map.groupBy(packages, (p) => p.deviceId);
		const inGroup = new Set(members.map((m) => `${m.groupId}|${m.deviceId}`));
		for (const p of enabled) {
			const findings = boards
				.filter((b) =>
					p.groupId ? inGroup.has(`${p.groupId}|${b.id}`) : !p.schoolId || p.schoolId === b.schoolId
				)
				.map((b) =>
					evaluateBoard(p, {
						deviceId: b.id,
						etapVersion: b.etapVersion,
						installed: (installed.get(b.id) ?? []).map((i) => i.name)
					})
				);
			byPolicy.set(p.id, summarize(findings));
			for (const f of findings) {
				if (!f.compliant) nonCompliant.add(f.deviceId);
				if (f.belowTarget) belowTarget.add(f.deviceId);
			}
		}
	}
	return { byPolicy, nonCompliant: nonCompliant.size, belowTarget: belowTarget.size };
}

async function summary({ scope }: Ctx) {
	const [policies, counts] = await Promise.all([
		listPolicies(scope),
		packageCounts(deviceWhere(scope))
	]);
	return { policies, ...counts };
}

const tabs = ['updates', 'versions', 'inventory', 'policies'];

async function detail({ scope, url }: Ctx) {
	const requested = url.searchParams.get('tab') ?? '';
	const tab = tabs.includes(requested) ? requested : 'updates';
	const schoolId = uuidOrNull(url.searchParams.get('school'));
	const where = and(deviceWhere(scope), schoolId ? eq(device.schoolId, schoolId) : undefined);
	const q = text(url.searchParams.get('q')).slice(0, 100);

	const policies = await listPolicies(scope);
	const [[boards], counts, checked, updates, versions, inventory, extra] = await Promise.all([
		db
			.select({
				total: count(),
				pending: dsql<number>`count(*) filter (where ${PENDING} > 0)`.mapWith(Number)
			})
			.from(device)
			.where(where),
		packageCounts(where),
		compliance(where, policies),
		tab !== 'updates'
			? null
			: db
					.select({
						id: device.id,
						name: device.name,
						schoolName: school.name,
						roomName: room.name,
						status: device.status,
						pending: PENDING.mapWith(Number)
					})
					.from(device)
					.innerJoin(school, eq(school.id, device.schoolId))
					.leftJoin(room, eq(room.id, device.roomId))
					.where(and(where, dsql`${PENDING} > 0`))
					.orderBy(asc(school.name), asc(room.name), asc(device.name)),
		tab !== 'versions'
			? null
			: db
					.select({
						schoolName: school.name,
						version: device.etapVersion,
						agentVersion: device.agentVersion,
						boards: count()
					})
					.from(device)
					.innerJoin(school, eq(school.id, device.schoolId))
					.where(where)
					.groupBy(school.id, device.etapVersion, device.agentVersion)
					.orderBy(asc(school.name), desc(count())),
		tab !== 'inventory'
			? null
			: db
					.select({
						name: devicePackage.name,
						boards: countDistinct(devicePackage.deviceId),
						versions: countDistinct(devicePackage.version)
					})
					.from(devicePackage)
					.innerJoin(device, eq(device.id, devicePackage.deviceId))
					.where(and(where, q ? ilike(devicePackage.name, likePattern(q)) : undefined))
					.groupBy(devicePackage.name)
					.orderBy(desc(countDistinct(devicePackage.deviceId)), asc(devicePackage.name))
					.limit(100),
		options({ scope })
	]);
	return {
		tab,
		strip: {
			total: boards.total,
			pending: boards.pending,
			upgradablePackages: counts.upgradable,
			packages: counts.packages,
			belowTarget: checked.belowTarget,
			nonCompliant: checked.nonCompliant,
			policies: policies.filter((p) => p.enabled).length
		},
		policies: policies.map((p) => ({
			...p,
			manageable: canEditPolicy(scope, p),
			summary: checked.byPolicy.get(p.id) ?? null
		})),
		updates,
		versions,
		inventory,
		...extra
	};
}

// ---------------------------------------------------------------------------
// Scripts. Every stored body is hashed and signed exactly as the agent verifies it.

const isSigned = (s: { body: string; sha256: string; signature: string }) =>
	sha256Hex(s.body) === s.sha256 &&
	verifyEd25519(secrets.signer.publicKeyBase64, s.sha256, s.signature);

const mayEdit = (scope: Scope, schoolId: string | null) =>
	scope.role === 'superadmin' || (schoolId !== null && !!scope.schoolIds?.includes(schoolId));

const canEditScript = (scope: Scope, schoolId: string | null) =>
	can(scope, 'manage_scripts') && mayEdit(scope, schoolId);

async function listScripts({ scope }: Ctx) {
	const rows = await db
		.select({
			id: script.id,
			schoolId: script.schoolId,
			schoolName: school.name,
			name: script.name,
			description: script.description,
			interpreter: script.interpreter,
			version: script.version,
			timeoutSec: script.timeoutSec,
			body: script.body,
			sha256: script.sha256,
			signature: script.signature,
			updatedAt: script.updatedAt,
			updatedBy: user.name
		})
		.from(script)
		.leftJoin(school, eq(school.id, script.schoolId))
		.leftJoin(user, eq(user.id, script.updatedBy))
		.where(visibleScripts(scope))
		.orderBy(asc(script.name));
	return rows.map(({ body, sha256, signature, ...row }) => ({
		...row,
		sha256,
		lines: body.split('\n').length - (body.endsWith('\n') ? 1 : 0),
		signed: isSigned({ body, sha256, signature }),
		canEdit: canEditScript(scope, row.schoolId)
	}));
}

async function loadScript(scope: Scope, id: string) {
	const [row] = await db
		.select({ s: script, updatedByName: user.name, schoolName: school.name })
		.from(script)
		.leftJoin(user, eq(user.id, script.updatedBy))
		.leftJoin(school, eq(school.id, script.schoolId))
		.where(eq(script.id, id));
	if (!row || !canSee(scope, row.s.schoolId)) return fail(404, 'not_found');
	return { ...row.s, updatedByName: row.updatedByName, schoolName: row.schoolName };
}

async function scriptDetail({ scope, p }: Ctx) {
	const row = await loadScript(scope, p.id);
	return { ...row, signed: isSigned(row), canEdit: canEditScript(scope, row.schoolId) };
}

function parseScript(input: Ctx['input']): ScriptInput {
	const parsed = parseScriptForm(toForm(input));
	return parsed.ok ? parsed.value : fail(400, `script.${parsed.error}`);
}

function sign(body: string) {
	const sha256 = sha256Hex(body);
	return { sha256, signature: secrets.signer.signDigest(sha256) };
}

async function insertScript(scope: Scope, value: ScriptInput, schoolId: string | null) {
	const [row] = await db
		.insert(script)
		.values({
			...value,
			schoolId,
			...sign(value.body),
			version: 1,
			updatedBy: scope.userId,
			updatedAt: new Date()
		})
		.returning({ id: script.id, version: script.version, sha256: script.sha256 });
	return row;
}

/** A superadmin may leave the school empty for a shared script; others pick one of theirs. */
async function scriptSchool(scope: Scope, value: unknown): Promise<string | null> {
	const requested = text(value);
	if (scope.schoolIds !== null) {
		const chosen = requested || (scope.schoolIds.length === 1 ? scope.schoolIds[0] : '');
		return scope.schoolIds.includes(chosen) ? chosen : fail(400, 'script.school');
	}
	if (!requested) return null;
	const id = uuidOrNull(requested) ?? fail(400, 'script.school');
	const [row] = await db.select({ id: school.id }).from(school).where(eq(school.id, id));
	return row ? row.id : fail(400, 'script.school');
}

async function createScript({ scope, ip, input }: Ctx) {
	const value = parseScript(input);
	const schoolId = await scriptSchool(scope, input.schoolId);
	const row = await insertScript(scope, value, schoolId);
	await audit(
		scope,
		ip,
		'script.create',
		{ type: 'script', id: row.id, schoolId },
		{
			name: value.name,
			interpreter: value.interpreter,
			version: row.version,
			sha256: row.sha256
		}
	);
	return { id: row.id, version: row.version };
}

async function updateScript({ scope, ip, input, p }: Ctx) {
	const existing = await loadScript(scope, p.id);
	if (!mayEdit(scope, existing.schoolId)) fail(403, 'forbidden');
	const value = parseScript(input);
	const [row] = await db
		.update(script)
		.set({
			...value,
			...sign(value.body),
			version: dsql`${script.version} + 1`,
			updatedBy: scope.userId,
			updatedAt: new Date()
		})
		.where(eq(script.id, existing.id))
		.returning({ id: script.id, version: script.version, sha256: script.sha256 });
	if (!row) return fail(404, 'not_found');
	await audit(
		scope,
		ip,
		'script.update',
		{ type: 'script', id: row.id, schoolId: existing.schoolId },
		{
			name: value.name,
			interpreter: value.interpreter,
			timeoutSec: value.timeoutSec,
			version: row.version,
			sha256: row.sha256
		}
	);
	return { id: row.id, version: row.version };
}

async function deleteScript({ scope, ip, p }: Ctx) {
	const existing = await loadScript(scope, p.id);
	if (!mayEdit(scope, existing.schoolId)) fail(403, 'forbidden');
	await db.delete(script).where(eq(script.id, existing.id));
	await audit(
		scope,
		ip,
		'script.delete',
		{ type: 'script', id: existing.id, schoolId: existing.schoolId },
		{ name: existing.name, version: existing.version }
	);
	return { id: existing.id };
}

/** Starter scripts go into the shared library, so only a superadmin adds them. */
async function seedScripts({ scope, ip }: Ctx) {
	if (scope.role !== 'superadmin') fail(403, 'forbidden');
	const [{ n }] = await db.select({ n: count() }).from(script);
	if (n > 0) fail(409, 'script.not_empty');
	for (const value of starterScripts) {
		const row = await insertScript(scope, value, null);
		await audit(
			scope,
			ip,
			'script.create',
			{ type: 'script', id: row.id },
			{ name: value.name, version: row.version, sha256: row.sha256, source: 'examples' }
		);
	}
	return { seeded: starterScripts.length };
}

export const softwareRoutes: Route[] = [
	route('GET', '/api/v1/software', 'view', summary),
	route('GET', '/api/v1/software/options', 'view', options),
	route('GET', '/api/v1/software/detail', 'view', detail),
	route('POST', '/api/v1/software/policies', 'manage_software', savePolicy),
	route('SAVE', '/api/v1/software/policies/:id', 'manage_software', savePolicy),
	route('DELETE', '/api/v1/software/policies/:id', 'manage_software', deletePolicy),
	route('POST', '/api/v1/software/policies/:id/toggle', 'manage_software', togglePolicy),
	route('GET', '/api/v1/scripts', 'command', listScripts),
	route('POST', '/api/v1/scripts', 'manage_scripts', createScript),
	route('POST', '/api/v1/scripts/seed', 'manage_scripts', seedScripts),
	route('GET', '/api/v1/scripts/:id', 'command', scriptDetail),
	route('SAVE', '/api/v1/scripts/:id', 'manage_scripts', updateScript),
	route('DELETE', '/api/v1/scripts/:id', 'manage_scripts', deleteScript)
];
