// Must not import `$env` / `$app`: the gateway imports this file directly.
import { sql } from 'drizzle-orm';
import {
	bigserial,
	boolean,
	doublePrecision,
	index,
	integer,
	jsonb,
	pgEnum,
	pgTable,
	primaryKey,
	text,
	timestamp,
	uniqueIndex,
	uuid
} from 'drizzle-orm/pg-core';
import type { EtaRegistration, PowerSchedule } from '../../../protocol';
import { session, user } from './auth';

const id = () => uuid('id').primaryKey().defaultRandom();
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const ts = (name: string) => timestamp(name, { withTimezone: true });

// ---------------------------------------------------------------------------
// Access control
// ---------------------------------------------------------------------------

export const roles = ['superadmin', 'school_admin', 'technician', 'viewer'] as const;
export type Role = (typeof roles)[number];

/** Schools a non-superadmin user may see/act on. Superadmins see everything. */
export const userSchool = pgTable(
	'user_school',
	{
		userId: text('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		schoolId: uuid('school_id')
			.notNull()
			.references(() => school.id, { onDelete: 'cascade' })
	},
	(t) => [primaryKey({ columns: [t.userId, t.schoolId] })]
);

// ---------------------------------------------------------------------------
// Places
// ---------------------------------------------------------------------------

export const school = pgTable('school', {
	id: id(),
	name: text('name').notNull(),
	/** MEB kurum kodu */
	code: text('code').unique(),
	city: text('city'),
	district: text('district'),
	address: text('address'),
	contactName: text('contact_name'),
	contactPhone: text('contact_phone'),
	createdAt: createdAt()
});

export const room = pgTable(
	'room',
	{
		id: id(),
		schoolId: uuid('school_id')
			.notNull()
			.references(() => school.id, { onDelete: 'cascade' }),
		name: text('name').notNull(),
		block: text('block'),
		floor: integer('floor'),
		createdAt: createdAt()
	},
	(t) => [index('room_school_idx').on(t.schoolId)]
);

export const deviceGroup = pgTable('device_group', {
	id: id(),
	name: text('name').notNull(),
	color: text('color'),
	/** null = organisation-wide group */
	schoolId: uuid('school_id').references(() => school.id, { onDelete: 'cascade' }),
	createdAt: createdAt()
});

export const deviceGroupMember = pgTable(
	'device_group_member',
	{
		groupId: uuid('group_id')
			.notNull()
			.references(() => deviceGroup.id, { onDelete: 'cascade' }),
		deviceId: uuid('device_id')
			.notNull()
			.references(() => device.id, { onDelete: 'cascade' })
	},
	(t) => [primaryKey({ columns: [t.groupId, t.deviceId] })]
);

// ---------------------------------------------------------------------------
// Devices
// ---------------------------------------------------------------------------

export const deviceStatus = pgEnum('device_status', ['online', 'offline']);
export const displayServer = pgEnum('display_server', ['x11', 'wayland', 'none']);

export type Hardware = {
	vendor: string;
	model: string;
	serial: string;
	cpuModel: string;
	cpuCores: number;
	memTotalMb: number;
	diskTotalGb: number;
	resolution: string | null;
};

export type TelemetrySnapshot = {
	cpuPct: number;
	load1: number;
	memUsedMb: number;
	memTotalMb: number;
	diskUsedGb: number;
	diskTotalGb: number;
	tempC: number | null;
	uptimeSec: number;
	activeUser: string | null;
	screenOn: boolean | null;
	volumePct: number | null;
	net: { iface: string; ip: string | null; mac: string }[];
};

export const device = pgTable(
	'device',
	{
		id: id(),
		schoolId: uuid('school_id')
			.notNull()
			.references(() => school.id, { onDelete: 'restrict' }),
		roomId: uuid('room_id').references(() => room.id, { onDelete: 'set null' }),
		name: text('name').notNull(),
		hostname: text('hostname').notNull(),
		serial: text('serial').notNull(),
		macs: text('macs')
			.array()
			.notNull()
			.default(sql`'{}'::text[]`),
		/** base64 raw Ed25519 public key; null = revoked */
		publicKey: text('public_key'),
		agentVersion: text('agent_version'),
		osPrettyName: text('os_pretty_name'),
		etapVersion: text('etap_version'),
		kernel: text('kernel'),
		displayServer: displayServer('display_server'),
		capabilities: text('capabilities')
			.array()
			.notNull()
			.default(sql`'{}'::text[]`),
		status: deviceStatus('status').notNull().default('offline'),
		lastSeenAt: ts('last_seen_at'),
		lastIp: text('last_ip'),
		bootTime: ts('boot_time'),
		hardware: jsonb('hardware').$type<Hardware>(),
		telemetry: jsonb('telemetry').$type<TelemetrySnapshot>(),
		upgradableCount: integer('upgradable_count').notNull().default(0),
		/** Last ETA Kayıt registry answer reported by the agent (MEB's school + classroom). */
		etaRegistration: jsonb('eta_registration').$type<EtaRegistration>(),
		notes: text('notes'),
		/** Token the board last enrolled with; drives the live rollout view on /enrollment. */
		enrollmentTokenId: uuid('enrollment_token_id').references(() => enrollmentToken.id, {
			onDelete: 'set null'
		}),
		enrolledAt: createdAt(),
		revokedAt: ts('revoked_at')
	},
	(t) => [
		index('device_school_idx').on(t.schoolId),
		index('device_room_idx').on(t.roomId),
		index('device_status_idx').on(t.status),
		index('device_enrollment_token_idx').on(t.enrollmentTokenId)
	]
);

/** Time series; converted to a TimescaleDB hypertable by `ensureTimescale()` when available. */
export const deviceMetric = pgTable(
	'device_metric',
	{
		deviceId: uuid('device_id')
			.notNull()
			.references(() => device.id, { onDelete: 'cascade' }),
		ts: ts('ts').notNull(),
		cpuPct: doublePrecision('cpu_pct').notNull(),
		memPct: doublePrecision('mem_pct').notNull(),
		diskPct: doublePrecision('disk_pct').notNull(),
		tempC: doublePrecision('temp_c'),
		load1: doublePrecision('load1').notNull()
	},
	(t) => [primaryKey({ columns: [t.deviceId, t.ts] })]
);

export const devicePackage = pgTable(
	'device_package',
	{
		deviceId: uuid('device_id')
			.notNull()
			.references(() => device.id, { onDelete: 'cascade' }),
		name: text('name').notNull(),
		version: text('version').notNull()
	},
	(t) => [
		primaryKey({ columns: [t.deviceId, t.name] }),
		index('device_package_name_idx').on(t.name)
	]
);

export const deviceUpgradable = pgTable(
	'device_upgradable',
	{
		deviceId: uuid('device_id')
			.notNull()
			.references(() => device.id, { onDelete: 'cascade' }),
		name: text('name').notNull(),
		current: text('current').notNull(),
		candidate: text('candidate').notNull()
	},
	(t) => [primaryKey({ columns: [t.deviceId, t.name] })]
);

export const deviceEvent = pgTable(
	'device_event',
	{
		id: bigserial('id', { mode: 'number' }).primaryKey(),
		deviceId: uuid('device_id')
			.notNull()
			.references(() => device.id, { onDelete: 'cascade' }),
		ts: ts('ts').notNull().defaultNow(),
		kind: text('kind').notNull(),
		message: text('message').notNull(),
		data: jsonb('data').$type<Record<string, unknown>>()
	},
	(t) => [index('device_event_device_ts_idx').on(t.deviceId, t.ts)]
);

export const enrollmentToken = pgTable('enrollment_token', {
	id: id(),
	/** sha256 hex of the token; the plain token is shown once at creation. */
	tokenHash: text('token_hash').notNull().unique(),
	label: text('label').notNull(),
	schoolId: uuid('school_id')
		.notNull()
		.references(() => school.id, { onDelete: 'cascade' }),
	roomId: uuid('room_id').references(() => room.id, { onDelete: 'set null' }),
	maxUses: integer('max_uses').notNull(),
	uses: integer('uses').notNull().default(0),
	expiresAt: ts('expires_at').notNull(),
	revokedAt: ts('revoked_at'),
	createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
	createdAt: createdAt()
});

// ---------------------------------------------------------------------------
// Commands & jobs
// ---------------------------------------------------------------------------

export const commandStatuses = [
	'queued',
	'sent',
	'acked',
	'succeeded',
	'failed',
	'expired',
	'cancelled'
] as const;
export const commandStatus = pgEnum('command_status', commandStatuses);
export type CommandStatus = (typeof commandStatuses)[number];

export type CommandResult = {
	exitCode: number | null;
	output: string;
	error: string | null;
	data: Record<string, unknown> | null;
};

export type JobTarget = {
	schoolIds?: string[];
	roomIds?: string[];
	groupIds?: string[];
	deviceIds?: string[];
};

export const job = pgTable('job', {
	id: id(),
	name: text('name').notNull(),
	kind: text('kind').notNull(),
	args: jsonb('args').$type<Record<string, unknown>>().notNull(),
	target: jsonb('target').$type<JobTarget>().notNull(),
	createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
	createdAt: createdAt()
});

export const automationFrequencies = ['daily', 'weekly', 'monthly'] as const;
export type AutomationFrequency = (typeof automationFrequencies)[number];

/** Recurring command definitions run by the web scheduler. */
export const automation = pgTable(
	'automation',
	{
		id: id(),
		name: text('name').notNull(),
		/** Owner school; null = organisation-wide (superadmin only). */
		schoolId: uuid('school_id').references(() => school.id, { onDelete: 'cascade' }),
		kind: text('kind').notNull(),
		args: jsonb('args').$type<Record<string, unknown>>().notNull(),
		target: jsonb('target').$type<JobTarget>().notNull(),
		frequency: text('frequency', { enum: automationFrequencies }).notNull(),
		/** Local wall-clock time, HH:MM in `timezone`. */
		time: text('time').notNull(),
		/** 0 = Sunday; set for weekly schedules. */
		weekday: integer('weekday'),
		/** 1–28; set for monthly schedules. */
		dayOfMonth: integer('day_of_month'),
		timezone: text('timezone').notNull().default('Europe/Istanbul'),
		enabled: boolean('enabled').notNull().default(true),
		nextRunAt: ts('next_run_at').notNull(),
		lastRunAt: ts('last_run_at'),
		lastJobId: uuid('last_job_id').references(() => job.id, { onDelete: 'set null' }),
		/** Last failure, cleared on a successful run. */
		lastError: text('last_error'),
		createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
		createdAt: createdAt()
	},
	(t) => [index('automation_due_idx').on(t.enabled, t.nextRunAt)]
);

export type Automation = typeof automation.$inferSelect;

export const command = pgTable(
	'command',
	{
		id: id(),
		deviceId: uuid('device_id')
			.notNull()
			.references(() => device.id, { onDelete: 'cascade' }),
		jobId: uuid('job_id').references(() => job.id, { onDelete: 'set null' }),
		kind: text('kind').notNull(),
		args: jsonb('args').$type<Record<string, unknown>>().notNull(),
		status: commandStatus('status').notNull().default('queued'),
		progress: integer('progress'),
		progressMessage: text('progress_message'),
		result: jsonb('result').$type<CommandResult>(),
		createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
		createdAt: createdAt(),
		deadline: ts('deadline').notNull(),
		sentAt: ts('sent_at'),
		ackedAt: ts('acked_at'),
		finishedAt: ts('finished_at')
	},
	(t) => [
		index('command_device_idx').on(t.deviceId, t.createdAt),
		index('command_job_idx').on(t.jobId),
		index('command_pending_idx')
			.on(t.deviceId)
			.where(sql`status in ('queued','sent')`)
	]
);

// ---------------------------------------------------------------------------
// Software
// ---------------------------------------------------------------------------

export const script = pgTable('script', {
	id: id(),
	/** null = a shared/global script (superadmin); otherwise only that school may use it. */
	schoolId: uuid('school_id').references(() => school.id, { onDelete: 'cascade' }),
	name: text('name').notNull(),
	description: text('description'),
	interpreter: text('interpreter', { enum: ['bash', 'python3'] }).notNull(),
	body: text('body').notNull(),
	sha256: text('sha256').notNull(),
	signature: text('signature').notNull(),
	version: integer('version').notNull().default(1),
	timeoutSec: integer('timeout_sec').notNull().default(300),
	updatedBy: text('updated_by').references(() => user.id, { onDelete: 'set null' }),
	updatedAt: ts('updated_at').notNull().defaultNow()
});

export const packagePolicy = pgTable('package_policy', {
	id: id(),
	name: text('name').notNull(),
	/** Both null = applies to all devices. */
	schoolId: uuid('school_id').references(() => school.id, { onDelete: 'cascade' }),
	groupId: uuid('group_id').references(() => deviceGroup.id, { onDelete: 'cascade' }),
	required: text('required')
		.array()
		.notNull()
		.default(sql`'{}'::text[]`),
	forbidden: text('forbidden')
		.array()
		.notNull()
		.default(sql`'{}'::text[]`),
	targetEtapVersion: text('target_etap_version'),
	enabled: boolean('enabled').notNull().default(true),
	createdAt: createdAt()
});

export const agentRelease = pgTable('agent_release', {
	version: text('version').primaryKey(),
	/** `stable` = uploaded or tagged; `ci` = automatic build from main (never `latest`). */
	channel: text('channel').$type<'stable' | 'ci'>().notNull().default('stable'),
	source: text('source').$type<'upload' | 'ci'>().notNull().default('upload'),
	commitSha: text('commit_sha'),
	repoUrl: text('repo_url'),
	runUrl: text('run_url'),
	notes: text('notes'),
	uploadedAt: createdAt()
});

/** One file per kind: the .deb installs a board, the raw binary is what agent_update fetches. */
export const agentReleaseFile = pgTable(
	'agent_release_file',
	{
		version: text('version')
			.notNull()
			.references(() => agentRelease.version, { onDelete: 'cascade' }),
		kind: text('kind').$type<'deb' | 'binary'>().notNull(),
		fileName: text('file_name').notNull(),
		sha256: text('sha256').notNull(),
		signature: text('signature').notNull(),
		size: integer('size').notNull()
	},
	(t) => [primaryKey({ columns: [t.version, t.kind] })]
);

// ---------------------------------------------------------------------------
// Alerts & schedules
// ---------------------------------------------------------------------------

export const alertKinds = [
	'offline',
	'cpu_high',
	'mem_high',
	'disk_high',
	'temp_high',
	'updates_pending',
	'forbidden_package'
] as const;
export type AlertKind = (typeof alertKinds)[number];
export const severities = ['info', 'warning', 'critical'] as const;
export type Severity = (typeof severities)[number];

export const alertRule = pgTable('alert_rule', {
	id: id(),
	name: text('name').notNull(),
	kind: text('kind', { enum: alertKinds }).notNull(),
	/** Percent, °C, minutes or count depending on kind. Ignored for forbidden_package. */
	threshold: doublePrecision('threshold').notNull().default(0),
	/** Condition must hold this long before opening an alert. */
	durationMin: integer('duration_min').notNull().default(5),
	severity: text('severity', { enum: severities }).notNull().default('warning'),
	schoolId: uuid('school_id').references(() => school.id, { onDelete: 'cascade' }),
	channelIds: uuid('channel_ids')
		.array()
		.notNull()
		.default(sql`'{}'::uuid[]`),
	enabled: boolean('enabled').notNull().default(true),
	createdAt: createdAt()
});

export const alertStatus = pgEnum('alert_status', ['open', 'acknowledged', 'resolved']);

export const alert = pgTable(
	'alert',
	{
		id: id(),
		ruleId: uuid('rule_id')
			.notNull()
			.references(() => alertRule.id, { onDelete: 'cascade' }),
		deviceId: uuid('device_id')
			.notNull()
			.references(() => device.id, { onDelete: 'cascade' }),
		status: alertStatus('status').notNull().default('open'),
		severity: text('severity', { enum: severities }).notNull(),
		message: text('message').notNull(),
		openedAt: ts('opened_at').notNull().defaultNow(),
		acknowledgedAt: ts('acknowledged_at'),
		acknowledgedBy: text('acknowledged_by').references(() => user.id, { onDelete: 'set null' }),
		resolvedAt: ts('resolved_at')
	},
	(t) => [
		uniqueIndex('alert_active_uniq')
			.on(t.ruleId, t.deviceId)
			.where(sql`status <> 'resolved'`),
		index('alert_status_idx').on(t.status, t.openedAt)
	]
);

export const notificationChannel = pgTable('notification_channel', {
	id: id(),
	name: text('name').notNull(),
	kind: text('kind', { enum: ['email', 'telegram', 'webhook'] }).notNull(),
	/** email: { to: string[] }, telegram: { chatId }, webhook: { url } */
	config: jsonb('config').$type<Record<string, unknown>>().notNull(),
	enabled: boolean('enabled').notNull().default(true),
	createdAt: createdAt()
});

/**
 * Phones and tablets that receive alerts as push notifications. A row belongs to the session
 * that registered it, so signing out (or being signed out) also ends the notifications.
 */
export const pushPlatforms = ['ios'] as const;
export type PushPlatform = (typeof pushPlatforms)[number];

export const pushDevice = pgTable('push_device', {
	id: id(),
	sessionId: text('session_id')
		.notNull()
		.unique()
		.references(() => session.id, { onDelete: 'cascade' }),
	platform: text('platform', { enum: pushPlatforms }).notNull(),
	/** The device token Apple gave this installation (hex). */
	token: text('token').notNull().unique(),
	/** Development builds have tokens only Apple's sandbox knows; corrected on the first send. */
	sandbox: boolean('sandbox').notNull().default(false),
	minSeverity: text('min_severity', { enum: severities }).notNull().default('warning'),
	/** Also tell when a problem is over. */
	resolved: boolean('resolved').notNull().default(false),
	createdAt: createdAt()
});

export const powerScheduleTable = pgTable('power_schedule', {
	id: id(),
	name: text('name').notNull(),
	/** Most specific wins: group > school > global (both null). */
	schoolId: uuid('school_id').references(() => school.id, { onDelete: 'cascade' }),
	groupId: uuid('group_id').references(() => deviceGroup.id, { onDelete: 'cascade' }),
	schedule: jsonb('schedule').$type<PowerSchedule>().notNull(),
	enabled: boolean('enabled').notNull().default(true),
	createdAt: createdAt()
});

// ---------------------------------------------------------------------------
// Console deploys
// ---------------------------------------------------------------------------

/** One phase of a deploy as shown in Settings → Deployments. */
export const deployStepStatuses = ['running', 'ok', 'failed', 'skipped'] as const;
export type DeployStepStatus = (typeof deployStepStatuses)[number];

export type DeployStep = {
	name: string;
	status: DeployStepStatus;
	/** ISO timestamp of the transition. */
	at: string;
	/** Wall time of the step, once it is no longer running. */
	ms: number | null;
	detail: string | null;
};

export const deployStatuses = ['running', 'success', 'failed', 'rolled_back', 'abandoned'] as const;
export type DeployStatus = (typeof deployStatuses)[number];

/**
 * One row per CI/CD run of the console. Two writers, deliberately on different columns so they
 * never read-modify-write each other:
 *   ciSteps — GitHub Actions (.github/workflows/deploy.yml → POST /api/deploy/report)
 *   steps   — the server's deploy/deploy.sh via scripts/deploy-report.ts
 * Rows are matched by commit sha, because the SSH deploy key only ever carries a sha.
 * Deploys are organisation-wide (no schoolId), so events stay superadmin-only.
 */
export const deployment = pgTable(
	'deployment',
	{
		id: bigserial('id', { mode: 'number' }).primaryKey(),
		sha: text('sha').notNull(),
		previousSha: text('previous_sha'),
		/** GitHub Actions run id; null for a deploy started by hand on the server. */
		runId: text('run_id'),
		runUrl: text('run_url'),
		actor: text('actor'),
		status: text('status').$type<DeployStatus>().notNull().default('running'),
		startedAt: ts('started_at').notNull().defaultNow(),
		finishedAt: ts('finished_at'),
		backupPath: text('backup_path'),
		rolledBackTo: text('rolled_back_to'),
		ciSteps: jsonb('ci_steps').$type<DeployStep[]>().notNull(),
		steps: jsonb('steps').$type<DeployStep[]>().notNull(),
		/** Sanitised tail of deploy.log, failures only. */
		logExcerpt: text('log_excerpt')
	},
	(t) => [
		index('deployment_started_idx').on(t.startedAt),
		index('deployment_sha_idx').on(t.sha),
		uniqueIndex('deployment_run_idx').on(t.runId)
	]
);

// ---------------------------------------------------------------------------
// Audit
// ---------------------------------------------------------------------------

export const remoteSession = pgTable('remote_session', {
	id: uuid('id').primaryKey(),
	deviceId: uuid('device_id')
		.notNull()
		.references(() => device.id, { onDelete: 'cascade' }),
	userId: text('user_id').references(() => user.id, { onDelete: 'set null' }),
	/** `vnc` remote desktop or `pty` web terminal. */
	kind: text('kind').$type<'vnc' | 'pty'>().notNull().default('vnc'),
	viewOnly: boolean('view_only').notNull(),
	startedAt: ts('started_at').notNull().defaultNow(),
	endedAt: ts('ended_at'),
	endReason: text('end_reason')
});

export const auditLog = pgTable(
	'audit_log',
	{
		id: bigserial('id', { mode: 'number' }).primaryKey(),
		ts: ts('ts').notNull().defaultNow(),
		/**
		 * The school the entry belongs to. School admins only ever see their own schools, so this
		 * has to be recorded at write time: guessing it from the actor or the target leaks entries
		 * between schools (a technician shared by two schools, a board that changed schools).
		 * Null = organisation-wide (superadmin only).
		 */
		schoolId: uuid('school_id').references(() => school.id, { onDelete: 'set null' }),
		userId: text('user_id').references(() => user.id, { onDelete: 'set null' }),
		userEmail: text('user_email'),
		action: text('action').notNull(),
		targetType: text('target_type'),
		targetId: text('target_id'),
		details: jsonb('details').$type<Record<string, unknown>>(),
		ip: text('ip')
	},
	(t) => [index('audit_ts_idx').on(t.ts), index('audit_school_idx').on(t.schoolId, t.ts)]
);

export const appSetting = pgTable('app_setting', {
	key: text('key').primaryKey(),
	value: jsonb('value').notNull()
});
