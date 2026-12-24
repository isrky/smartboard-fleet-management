// Creating commands and bulk jobs. Everything goes through the closed catalog. Shared by the web
// console and the mobile API so a new command kind works (or fails to compile) in both.
import { and, eq, inArray, ne } from 'drizzle-orm';
import { commandArgs, type CommandKind } from '../../protocol';
import type { Db } from '../db/client';
import {
	agentRelease,
	agentReleaseFile,
	command,
	device,
	job,
	script,
	type JobTarget
} from '../db/schema';
import type { ControlMessage } from './bus';
import type { FileStore } from './file-store';
import type { Scope } from './permissions';
import { resolveTargets } from './targets';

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
	play_video_url: 24 * HOUR,
	wake_neighbor: 10 * MIN,
	agent_update: 7 * 24 * HOUR,
	set_power_schedule: 7 * 24 * HOUR
};

/** Kinds a technician may not run (need manage_software). */
export const privilegedKinds: CommandKind[] = ['apt_remove', 'agent_update'];

/** The id of a stored file inside the download URL that `push_file` arguments carry. */
const FILE_URL = /\/api\/agent\/files\/([0-9a-f-]{36})\//i;

/**
 * Input that rebuilds a finished job's arguments for a retry. Scripts, releases and files are
 * rebuilt from their rows, so the retry carries a fresh signature and download token.
 */
export function retryArgs(
	kind: CommandKind,
	args: Record<string, unknown>
): Record<string, unknown> {
	if (kind === 'run_script') return { scriptId: args.scriptId };
	if (kind === 'agent_update') return { version: args.version };
	if (kind === 'push_file')
		return { fileId: FILE_URL.exec(String(args.url))?.[1] ?? '', open: args.open === true };
	return args;
}

/** Human-readable, non-secret summary of job arguments (never a script body or signed URL). */
export function argsSummary(
	kind: string,
	args: Record<string, unknown>
): { key: string; value: string }[] {
	const pick = (...keys: string[]) =>
		keys
			.filter((k) => args[k] != null && args[k] !== '')
			.map((k) => ({
				key: k,
				value: Array.isArray(args[k]) ? (args[k] as unknown[]).join(' ') : String(args[k])
			}));
	switch (kind) {
		case 'message':
			return pick('title', 'body', 'style', 'durationSec');
		case 'reboot':
		case 'shutdown':
			return pick('delaySec');
		case 'set_volume':
		case 'set_brightness':
			return pick('pct');
		case 'apt_install':
		case 'apt_remove':
		case 'apt_upgrade':
			return pick('packages');
		case 'run_script':
			return pick('scriptId', 'version', 'interpreter', 'timeoutSec');
		case 'collect_logs':
			return pick('sinceHours');
		case 'wake_neighbor':
			return pick('macs');
		case 'agent_update':
			return pick('version');
		case 'push_file':
			return pick('fileName', 'sizeBytes', 'open');
		case 'play_video_url':
			return pick('url', 'loop', 'volume');
		default:
			return [];
	}
}

/** What a command points at in the audit log: its job, else the one board/room/group it was sent to. */
export function auditTargetOf(target: JobTarget, jobId: string | null) {
	if (jobId) return { type: 'job', id: jobId };
	if (target.deviceIds?.length === 1) return { type: 'device', id: target.deviceIds[0] };
	if (target.roomIds?.length === 1) return { type: 'room', id: target.roomIds[0] };
	if (target.groupIds?.length === 1) return { type: 'group', id: target.groupIds[0] };
	if (target.schoolIds?.length === 1) return { type: 'school', id: target.schoolIds[0] };
	return undefined;
}

export type CommandServiceDeps = {
	db: Db;
	control: (msg: ControlMessage) => Promise<void>;
	files: Pick<FileStore, 'fileUrl' | 'readFileMeta'>;
	/** Throw the framework's HTTP error (SvelteKit `error`, the mobile API's `HttpError`). */
	httpError: (status: number, message: string) => never;
};

export function commandService(deps: CommandServiceDeps) {
	const { db, control, files } = deps;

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
			if (!s) throw deps.httpError(404, 'Script not found');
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
			if (!exists) throw deps.httpError(404, 'Release not found');
			// Self-update replaces the executable, so it needs the raw binary, not the .deb.
			const [r] = await db
				.select()
				.from(agentReleaseFile)
				.where(and(eq(agentReleaseFile.version, version), eq(agentReleaseFile.kind, 'binary')));
			if (!r) throw deps.httpError(409, 'Release has no binary');
			const origin = String(input.origin);
			return {
				version: r.version,
				url: `${origin}/api/agent/releases/${encodeURIComponent(r.version)}?kind=binary`,
				sha256: r.sha256,
				signature: r.signature
			};
		}
		if (kind === 'push_file') {
			const meta = await files.readFileMeta(String(input.fileId));
			if (!meta) throw deps.httpError(404, 'File not found');
			const origin = String(input.origin ?? '');
			if (!origin) throw deps.httpError(400, 'origin is required');
			return {
				url: files.fileUrl(origin, meta.id, meta.fileName),
				sha256: meta.sha256,
				signature: meta.signature,
				fileName: meta.fileName,
				sizeBytes: meta.size,
				open: input.open === true
			};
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

	async function createCommands(
		scope: Scope,
		opts: { kind: CommandKind; args: Record<string, unknown>; target: JobTarget; name?: string }
	) {
		const parsed = commandArgs[opts.kind].safeParse(await buildArgs(opts.kind, opts.args));
		if (!parsed.success)
			throw deps.httpError(400, `Invalid arguments: ${parsed.error.issues[0]?.message}`);

		const deviceIds = await resolveTargets(db, opts.target, scope.schoolIds);
		if (deviceIds.length === 0) throw deps.httpError(400, 'No matching devices');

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
				if (outside) throw deps.httpError(403, 'Script belongs to another school');
			}
		}

		const isBulk =
			deviceIds.length > 1 || !opts.target.deviceIds || opts.target.deviceIds.length > 1;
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

	return { createCommands };
}
