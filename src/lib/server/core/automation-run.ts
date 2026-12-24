// Executes one automation row: load its creator, re-check permissions, then create the same
// job/commands the manual command dialog would create. Shared by the web scheduler and the
// mobile API, so "run now" always runs with the creator's rights.
import { eq, inArray } from 'drizzle-orm';
import { commandKinds, type CommandKind } from '../../protocol';
import type { Db } from '../db/client';
import { auditLog, school, user, type Automation } from '../db/schema';
import { schoolOfJobTarget } from './audit-school';
import { privilegedKinds, type commandService } from './command-service';
import { can, type Scope } from './permissions';

export type AutomationRunResult = { jobId: string | null; count: number };

export type AutomationRunnerDeps = {
	db: Db;
	createCommands: ReturnType<typeof commandService>['createCommands'];
	loadScope: (user: { id: string; email: string; role?: unknown }) => Promise<Scope>;
	/** Web console origin, where boards download agent binaries. */
	origin: string;
};

export function automationRunner(deps: AutomationRunnerDeps) {
	const { db, createCommands } = deps;

	async function executeAutomation(row: Automation): Promise<AutomationRunResult> {
		if (!row.createdBy) throw new Error('automation creator no longer exists');
		const [creator] = await db
			.select({ id: user.id, email: user.email, role: user.role })
			.from(user)
			.where(eq(user.id, row.createdBy));
		if (!creator) throw new Error('automation creator no longer exists');

		const scope = await deps.loadScope(creator);
		if (!can(scope, 'command')) throw new Error('creator no longer has command permission');

		const kind = row.kind as CommandKind;
		if (!commandKinds.includes(kind)) throw new Error(`unknown command kind: ${row.kind}`);
		if (privilegedKinds.includes(kind) && !can(scope, 'manage_software')) {
			throw new Error('creator no longer has software permission');
		}

		// agent_update needs an absolute origin for the binary URL; scripts are rebuilt from the
		// script row inside createCommands.
		const args =
			kind === 'agent_update'
				? { ...row.args, origin: deps.origin }
				: (row.args as Record<string, unknown>);

		// An empty target means "all boards in scope", resolved at run time so schools added later
		// are included too. Other targets keep their explicit selectors.
		let target = row.target;
		const emptyTarget =
			!target.schoolIds?.length &&
			!target.roomIds?.length &&
			!target.groupIds?.length &&
			!target.deviceIds?.length;
		if (emptyTarget) {
			const schools = await db
				.select({ id: school.id })
				.from(school)
				.where(scope.schoolIds ? inArray(school.id, scope.schoolIds) : undefined);
			if (schools.length === 0) throw new Error('no boards in scope');
			target = { schoolIds: schools.map((s) => s.id) };
		}

		try {
			const result = await createCommands(scope, {
				kind,
				args,
				target,
				name: `auto:${row.name}`
			});
			const schoolId = await schoolOfJobTarget(db, target);
			await db.insert(auditLog).values({
				userId: creator.id,
				userEmail: creator.email,
				action: 'automation.run',
				targetType: 'automation',
				targetId: row.id,
				schoolId,
				details: { name: row.name, kind, jobId: result.jobId, count: result.count }
			});
			return { jobId: result.jobId, count: result.count };
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			await db.insert(auditLog).values({
				userId: creator.id,
				userEmail: creator.email,
				action: 'automation.failed',
				targetType: 'automation',
				targetId: row.id,
				schoolId: await schoolOfJobTarget(db, target),
				details: { name: row.name, kind, error: message }
			});
			throw err;
		}
	}

	return { executeAutomation };
}
