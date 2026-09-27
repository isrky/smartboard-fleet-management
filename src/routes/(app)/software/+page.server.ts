import { error, fail } from '@sveltejs/kit';
import { eq } from 'drizzle-orm';
import { audit } from '$lib/server/audit';
import { selectedSchoolId } from '$lib/server/context';
import { db } from '$lib/server/db';
import { deviceGroup, packagePolicy } from '$lib/server/db/schema';
import { authorize, can, type Scope } from '$lib/server/rbac';
import { parsePolicyForm, type PolicyInput } from '$lib/server/software/policy-form';
import {
	annotateVersions,
	boardCounts,
	canEditPolicy,
	fleetCompliance,
	getPolicy,
	listPolicies,
	packageDetail,
	pendingUpdates,
	policyCompliance,
	schoolTargets,
	searchPackages,
	targetOptions,
	versionDistribution
} from '$lib/server/software/queries';
import { maxVersion, PACKAGE_NAME } from '$lib/server/software/compliance';
import type { Actions, PageServerLoad } from './$types';

const tabs = ['updates', 'versions', 'inventory', 'policies'] as const;
export type SoftwareTab = (typeof tabs)[number];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const load: PageServerLoad = async ({ locals, cookies, url }) => {
	const scope = authorize(locals, 'view');
	const schoolId = selectedSchoolId(cookies, scope);
	const tabParam = url.searchParams.get('tab');
	const tab: SoftwareTab = tabs.includes(tabParam as SoftwareTab)
		? (tabParam as SoftwareTab)
		: 'updates';

	const policies = await listPolicies(scope);
	const [counts, compliance] = await Promise.all([
		boardCounts(scope, schoolId),
		fleetCompliance(scope, schoolId, policies)
	]);

	const strip = {
		...counts,
		belowTarget: compliance.belowTarget.length,
		nonCompliant: compliance.nonCompliant,
		policies: policies.filter((p) => p.enabled).length
	};

	let updates = null;
	let versions = null;
	let inventory = null;
	let policyView = null;

	if (tab === 'updates') {
		updates = await pendingUpdates(scope, schoolId);
	} else if (tab === 'versions') {
		const dist = await versionDistribution(scope, schoolId);
		const targets = schoolTargets(policies);
		const targetFor = (id: string) => maxVersion([targets.global, targets.perSchool.get(id)]);
		const schoolIds = [...new Set(dist.etap.map((r) => r.schoolId))];
		versions = {
			...annotateVersions(dist, targetFor),
			targets: Object.fromEntries(schoolIds.map((id) => [id, targetFor(id)])),
			belowTarget: compliance.belowTarget.map(({ board, target }) => ({
				id: board.id,
				name: board.name,
				hostname: board.hostname,
				status: board.status,
				schoolName: board.schoolName,
				roomName: board.roomName,
				etapVersion: board.etapVersion,
				target
			}))
		};
	} else if (tab === 'inventory') {
		const q = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
		const pkg = url.searchParams.get('pkg');
		const [results, detail] = await Promise.all([
			searchPackages(scope, schoolId, q),
			pkg && PACKAGE_NAME.test(pkg) ? packageDetail(scope, schoolId, pkg) : null
		]);
		inventory = { q, results, detail };
	} else {
		const selectedId = url.searchParams.get('policy');
		const selected =
			selectedId && UUID.test(selectedId) ? policies.find((p) => p.id === selectedId) : null;
		let detail = null;
		if (selected) {
			const c =
				compliance.byPolicy.get(selected.id) ?? (await policyCompliance(scope, selected, schoolId));
			detail = {
				policyId: selected.id,
				summary: c.summary,
				plan: c.plan,
				// Only the boards that need attention; compliant ones are counted in the summary.
				boards: c.boards.filter((b) => !b.compliant || b.etapUnknown).slice(0, 500)
			};
		}
		const options = await targetOptions(scope);
		policyView = {
			policies: policies.map((p) => ({
				...p,
				editable: canEditPolicy(scope, p),
				summary: compliance.byPolicy.get(p.id)?.summary ?? null
			})),
			detail,
			groups: options.groups
				.filter((g) =>
					g.schoolId ? can(scope, 'manage_software', g.schoolId) : scope.schoolIds === null
				)
				.map((g) => ({ id: g.id, name: g.name, schoolName: g.schoolName })),
			canCreateGlobal: can(scope, 'manage_software') && scope.schoolIds === null
		};
	}

	return { tab, strip, updates, versions, inventory, policyView };
};

/** Checks that the caller may own a policy with the given scope; returns the owning school. */
async function authorizePolicyScope(
	locals: App.Locals,
	scope: Scope,
	input: Pick<PolicyInput, 'schoolId' | 'groupId'>
) {
	if (input.schoolId) {
		authorize(locals, 'manage_software', input.schoolId);
		return;
	}
	if (input.groupId) {
		const [g] = await db
			.select({ schoolId: deviceGroup.schoolId })
			.from(deviceGroup)
			.where(eq(deviceGroup.id, input.groupId));
		if (!g) error(400, 'Unknown group');
		if (g.schoolId) authorize(locals, 'manage_software', g.schoolId);
		else if (scope.schoolIds !== null) error(403, 'Forbidden');
		return;
	}
	if (scope.schoolIds !== null) error(403, 'Forbidden');
}

async function existingPolicy(scope: Scope, id: unknown) {
	if (typeof id !== 'string' || !UUID.test(id)) error(400, 'Invalid policy id');
	const p = await getPolicy(scope, id);
	if (!p) error(404, 'Policy not found');
	if (!canEditPolicy(scope, p)) error(403, 'Forbidden');
	return p;
}

export const actions: Actions = {
	savePolicy: async (event) => {
		const scope = authorize(event.locals, 'manage_software');
		const form = await event.request.formData();
		const parsed = parsePolicyForm(form);
		if (!parsed.ok) return fail(400, { policyError: parsed.error, detail: parsed.detail ?? null });
		const v = parsed.value;
		await authorizePolicyScope(event.locals, scope, v);
		const values = {
			name: v.name,
			schoolId: v.schoolId,
			groupId: v.groupId,
			required: v.required,
			forbidden: v.forbidden,
			targetEtapVersion: v.targetEtapVersion,
			enabled: v.enabled
		};
		const id = form.get('id');
		if (id) {
			const prev = await existingPolicy(scope, id);
			await db.update(packagePolicy).set(values).where(eq(packagePolicy.id, prev.id));
			await audit(event, 'package_policy.update', { type: 'package_policy', id: prev.id }, values);
			return { saved: prev.id };
		}
		const [row] = await db.insert(packagePolicy).values(values).returning({ id: packagePolicy.id });
		await audit(event, 'package_policy.create', { type: 'package_policy', id: row.id }, values);
		return { saved: row.id };
	},

	togglePolicy: async (event) => {
		const scope = authorize(event.locals, 'manage_software');
		const form = await event.request.formData();
		const p = await existingPolicy(scope, form.get('id'));
		const enabled = form.get('enabled') === 'true';
		await db.update(packagePolicy).set({ enabled }).where(eq(packagePolicy.id, p.id));
		await audit(
			event,
			enabled ? 'package_policy.enable' : 'package_policy.disable',
			{
				type: 'package_policy',
				id: p.id
			},
			{ name: p.name }
		);
		return { toggled: p.id };
	},

	deletePolicy: async (event) => {
		const scope = authorize(event.locals, 'manage_software');
		const form = await event.request.formData();
		const p = await existingPolicy(scope, form.get('id'));
		await db.delete(packagePolicy).where(eq(packagePolicy.id, p.id));
		await audit(
			event,
			'package_policy.delete',
			{ type: 'package_policy', id: p.id },
			{ name: p.name }
		);
		return { deleted: p.id };
	}
};
