// Creating commands and bulk jobs from the UI. Everything goes through the closed catalog.
import { error } from '@sveltejs/kit';
import { and, eq, inArray, ne } from 'drizzle-orm';
import { commandArgs, type CommandKind } from '$lib/protocol';
import { sha256Hex } from './core/crypto';
import { resolveTargets } from './core/targets';
import { db } from './db';
import {
	agentRelease,
	agentReleaseFile,
	command,
	device,
	job,
	script,
	type JobTarget
} from './db/schema';
import { control } from './realtime';
import { fileUrl, readFileMeta } from './files';
import type { Scope } from './rbac';
import { secrets } from './secrets';

const MIN = 60_000;
const HOUR = 60 * MIN;

/** How long a command may wait for an offline board before it expires. */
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
	push_file: 24 * HOUR,
	play_video: 24 * HOUR,
	play_video_url: 24 * HOUR,
	wake_neighbor: 10 * MIN,
	agent_update: 7 * 24 * HOUR,
	set_power_schedule: 7 * 24 * HOUR
};

/** Kinds a technician may not run (need manage_software). */
export const privilegedKinds: CommandKind[] = ['apt_remove', 'agent_update'];

/**
 * Some kinds are built server-side from trusted rows rather than from user input:
 * `run_script` from the script library and `agent_update` from uploaded releases.
 */
async function buildArgs(kind: CommandKind, input: Record<string, unknown>) {
	if (kind === 'run_script') {
		const [s] = await db
			.select()
			.from(script)
			.where(eq(script.id, String(input.scriptId)));
		if (!s) error(404, 'Script not found');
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
			.select({ v: agentRelease.version })
			.from(agentRelease)
			.where(eq(agentRelease.version, version));
		if (!exists) error(404, 'Release not found');
		// Self-update replaces the executable, so it needs the raw binary, not the .deb.
		const [r] = await db
			.select()
			.from(agentReleaseFile)
			.where(and(eq(agentReleaseFile.version, version), eq(agentReleaseFile.kind, 'binary')));
		if (!r) error(409, 'Release has no binary');
		const origin = String(input.origin);
		return {
			version: r.version,
			url: `${origin}/api/agent/releases/${encodeURIComponent(r.version)}?kind=binary`,
			sha256: r.sha256,
			signature: r.signature
		};
	}
	if (kind === 'push_file' || kind === 'play_video') {
		const meta = await readFileMeta(String(input.fileId));
		if (!meta) error(404, 'File not found');
		const origin = String(input.origin ?? '');
		if (!origin) error(400, 'origin is required');
		const common = {
			url: fileUrl(origin, meta.id, meta.fileName),
			sha256: meta.sha256,
			signature: meta.signature,
			fileName: meta.fileName,
			sizeBytes: meta.size
		};
		return kind === 'push_file'
			? { ...common, open: input.open === true }
			: { ...common, loop: input.loop === true, volume: Number(input.volume ?? 80) };
	}
	if (kind === 'play_video_url') {
		return {
			url: String(input.url ?? '').trim(),
			loop: input.loop === true,
			volume: Number(input.volume ?? 80)
		};
	}
	return input;
}

export async function createCommands(
	scope: Scope,
	opts: { kind: CommandKind; args: Record<string, unknown>; target: JobTarget; name?: string }
) {
	const parsed = commandArgs[opts.kind].safeParse(await buildArgs(opts.kind, opts.args));
	if (!parsed.success) error(400, `Invalid arguments: ${parsed.error.issues[0]?.message}`);

	const deviceIds = await resolveTargets(db, opts.target, scope.schoolIds);
	if (deviceIds.length === 0) error(400, 'No matching devices');

	// A school's script may only run on that school's boards, even when the caller can
	// command boards elsewhere (or a group spans schools).
	if (opts.kind === 'run_script') {
		const [s] = await db
			.select({ schoolId: script.schoolId })
			.from(script)
			.where(eq(script.id, String(opts.args.scriptId)));
		if (s?.schoolId) {
			const [outside] = await db
				.select({ id: device.id })
				.from(device)
				.where(and(inArray(device.id, deviceIds), ne(device.schoolId, s.schoolId)))
				.limit(1);
			if (outside) error(403, 'Script belongs to another school');
		}
	}

	const isBulk = deviceIds.length > 1 || !opts.target.deviceIds || opts.target.deviceIds.length > 1;
	const deadline = new Date(Date.now() + commandTtl[opts.kind]);

	const rows = await db.transaction(async (tx) => {
		let jobId: string | null = null;
		if (isBulk) {
			const [j] = await tx
				.insert(job)
				.values({
					name: opts.name ?? opts.kind,
					kind: opts.kind,
					args: parsed.data as Record<string, unknown>,
					target: opts.target,
					createdBy: scope.userId
				})
				.returning({ id: job.id });
			jobId = j.id;
		}
		return tx
			.insert(command)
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
			.returning({ id: command.id, deviceId: command.deviceId, jobId: command.jobId });
	});

	await Promise.all(
		rows.map((r) => control({ type: 'command', commandId: r.id, deviceId: r.deviceId }))
	);
	return { jobId: rows[0]?.jobId ?? null, commandIds: rows.map((r) => r.id), count: rows.length };
}

/** Hash + sign content (script body, release binary) the way the agent verifies it. */
export function signContent(content: string | Uint8Array) {
	const sha256 = sha256Hex(content);
	return { sha256, signature: secrets.signer.signDigest(sha256) };
}
