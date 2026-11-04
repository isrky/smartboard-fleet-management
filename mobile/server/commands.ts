// Creating commands/jobs for the mobile API. Mirrors src/lib/server/commands.ts without the
// SvelteKit-only modules.
import { and, eq, inArray, ne } from 'drizzle-orm';
import { commandArgs, type CommandKind } from '../../src/lib/protocol';
import type { JobTarget } from '../../src/lib/server/db/schema';
import { resolveTargets } from '../../src/lib/server/core/targets';
import { control, db, HttpError, schema, type Scope } from './context';
import { env } from './env';

const MIN = 60_000;
const HOUR = 60 * MIN;

export const commandTtl: Record<CommandKind, number> = {
	reboot: 30 * MIN,
	shutdown: 30 * MIN,
	lock_screen: 10 * MIN,
	unlock_screen: 10 * MIN,
	touch_lock: 30 * MIN,
	touch_unlock: 30 * MIN,
	message: 10 * MIN,
	screenshot: 2 * MIN,
	set_volume: 10 * MIN,
	set_brightness: 10 * MIN,
	apt_install: 72 * HOUR,
	apt_remove: 72 * HOUR,
	apt_upgrade: 72 * HOUR,
	run_script: 24 * HOUR,
	collect_logs: 30 * MIN,
	wake_neighbor: 10 * MIN,
	agent_update: 7 * 24 * HOUR,
	set_power_schedule: 7 * 24 * HOUR
};

export const privilegedKinds: CommandKind[] = ['apt_remove', 'agent_update'];

async function buildArgs(kind: CommandKind, input: Record<string, unknown>) {
	if (kind === 'run_script') {
		const [s] = await db
			.select()
			.from(schema.script)
			.where(eq(schema.script.id, String(input.scriptId)));
		if (!s) throw new HttpError(404, 'Script not found');
		return {
			scriptId: s.id,
			version: s.version,
			interpreter: s.interpreter,
			body: s.body,
			sha256: s.sha256,
			signature: s.signature,
			timeoutSec: s.timeoutSec
		};
	}
	if (kind === 'agent_update') {
		const version = String(input.version);
		const [exists] = await db
			.select({ v: schema.agentRelease.version })
			.from(schema.agentRelease)
			.where(eq(schema.agentRelease.version, version));
		if (!exists) throw new HttpError(404, 'Release not found');
		const [r] = await db
			.select()
			.from(schema.agentReleaseFile)
			.where(
				and(
					eq(schema.agentReleaseFile.version, version),
					eq(schema.agentReleaseFile.kind, 'binary')
				)
			);
		if (!r) throw new HttpError(409, 'Release has no binary');
		return {
			version: r.version,
			url: `${env.webOrigin}/api/agent/releases/${encodeURIComponent(r.version)}?kind=binary`,
			sha256: r.sha256,
			signature: r.signature
		};
	}
	return input;
}

export async function createCommands(
	scope: Scope,
	opts: { kind: CommandKind; args: Record<string, unknown>; target: JobTarget; name?: string }
) {
	const parsed = commandArgs[opts.kind].safeParse(await buildArgs(opts.kind, opts.args));
	if (!parsed.success) {
		throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Invalid arguments');
	}

	const deviceIds = await resolveTargets(db, opts.target, scope.schoolIds);
	if (deviceIds.length === 0) throw new HttpError(400, 'No matching devices');

	// A school's script may only run on that school's boards.
	if (opts.kind === 'run_script') {
		const [s] = await db
			.select({ schoolId: schema.script.schoolId })
			.from(schema.script)
			.where(eq(schema.script.id, String(opts.args.scriptId)));
		if (s?.schoolId) {
			const [outside] = await db
				.select({ id: schema.device.id })
				.from(schema.device)
				.where(and(inArray(schema.device.id, deviceIds), ne(schema.device.schoolId, s.schoolId)))
				.limit(1);
			if (outside) throw new HttpError(403, 'Script belongs to another school');
		}
	}

	const isBulk = deviceIds.length > 1 || !opts.target.deviceIds || opts.target.deviceIds.length > 1;
	const deadline = new Date(Date.now() + commandTtl[opts.kind]);

	const rows = await db.transaction(async (tx) => {
		let jobId: string | null = null;
		if (isBulk) {
			const [j] = await tx
				.insert(schema.job)
				.values({
					name: opts.name ?? opts.kind,
					kind: opts.kind,
					args: parsed.data as Record<string, unknown>,
					target: opts.target,
					createdBy: scope.userId
				})
				.returning({ id: schema.job.id });
			jobId = j.id;
		}
		return tx
			.insert(schema.command)
			.values(
				deviceIds.map((deviceId) => ({
					deviceId,
					jobId,
					kind: opts.kind,
					args: parsed.data as Record<string, unknown>,
					createdBy: scope.userId,
					deadline
				}))
			)
			.returning({
				id: schema.command.id,
				deviceId: schema.command.deviceId,
				jobId: schema.command.jobId
			});
	});

	await Promise.all(
		rows.map((r) => control({ type: 'command', commandId: r.id, deviceId: r.deviceId }))
	);
	return {
		jobId: rows[0]?.jobId ?? null,
		commandIds: rows.map((r) => r.id),
		count: rows.length
	};
}
