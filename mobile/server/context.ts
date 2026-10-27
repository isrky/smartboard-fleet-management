// Shared state for the experimental mobile API: database, better-auth (bearer), RBAC scope,
// audit and the Postgres LISTEN/NOTIFY bridge used by the console.
import { eq } from 'drizzle-orm';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { betterAuth } from 'better-auth/minimal';
import { bearer } from 'better-auth/plugins';
import { createDb } from '../../src/lib/server/db/client';
import * as schema from '../../src/lib/server/db/schema';
import {
	CONTROL_CHANNEL,
	EVENTS_CHANNEL,
	type ControlMessage,
	type FleetEvent
} from '../../src/lib/server/core/bus';
import { resolveSecrets } from '../../src/lib/server/core/secrets';
import { env } from './env';

export const { db, client: sql } = createDb(env.databaseUrl, { max: 10, onnotice: () => {} });
export { schema };
export const secrets = resolveSecrets({
	BETTER_AUTH_SECRET: env.authSecret,
	TUNNEL_TICKET_SECRET: env.tunnelSecret,
	SIGNING_KEY_SEED: env.signingSeed
});

export const auth = betterAuth({
	baseURL: env.origin,
	secret: env.authSecret,
	database: drizzleAdapter(db, { provider: 'pg' }),
	emailAndPassword: { enabled: true, disableSignUp: true },
	user: {
		additionalFields: {
			role: { type: 'string', required: true, defaultValue: 'viewer', input: false },
			locale: { type: 'string', required: false, defaultValue: 'tr', input: true }
		}
	},
	plugins: [bearer()]
});

// ---------------------------------------------------------------------------
// RBAC (mirrors src/lib/server/rbac.ts)

export type Action =
	| 'view'
	| 'command'
	| 'remote'
	| 'terminal'
	| 'enroll'
	| 'manage_school'
	| 'manage_software'
	| 'manage_scripts'
	| 'manage_alerts'
	| 'manage_users'
	| 'audit';

export type Role = 'viewer' | 'technician' | 'school_admin' | 'superadmin';

const matrix: Record<Role, Action[]> = {
	viewer: ['view'],
	technician: ['view', 'command', 'remote', 'enroll'],
	school_admin: [
		'view',
		'command',
		'remote',
		'enroll',
		'manage_school',
		'manage_software',
		'manage_alerts',
		'audit'
	],
	superadmin: [
		'view',
		'command',
		'remote',
		'terminal',
		'enroll',
		'manage_school',
		'manage_software',
		'manage_scripts',
		'manage_alerts',
		'manage_users',
		'audit'
	]
};

export type Scope = {
	userId: string;
	email: string;
	name: string;
	role: Role;
	schoolIds: string[] | null;
};

export function asRole(value: unknown): Role {
	return value === 'viewer' ||
		value === 'technician' ||
		value === 'school_admin' ||
		value === 'superadmin'
		? value
		: 'viewer';
}

export async function loadScope(user: {
	id: string;
	email: string;
	name: string;
	role?: unknown;
}): Promise<Scope> {
	const role = asRole(user.role);
	const schoolIds =
		role === 'superadmin'
			? null
			: (
					await db
						.select({ id: schema.userSchool.schoolId })
						.from(schema.userSchool)
						.where(eq(schema.userSchool.userId, user.id))
				).map((r) => r.id);
	return { userId: user.id, email: user.email, name: user.name, role, schoolIds };
}

export function can(scope: Scope, action: Action, schoolId?: string | null): boolean {
	if (!matrix[scope.role].includes(action)) return false;
	if (schoolId && scope.schoolIds && !scope.schoolIds.includes(schoolId)) return false;
	return true;
}

export function permissions(scope: Scope): Action[] {
	return matrix[scope.role];
}

/** id list for `where(inArray(col, ...))`; scoped with no schools must match nothing. */
export function scopeSchools(scope: Scope): string[] | null {
	return scope.schoolIds;
}

export class HttpError extends Error {
	status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

export async function requireScope(req: Request, action: Action = 'view') {
	const session = await auth.api.getSession({ headers: req.headers });
	if (!session) throw new HttpError(401, 'Unauthorized');
	const user = session.user as typeof session.user & { role?: unknown };
	const scope = await loadScope(user);
	if (!can(scope, action)) throw new HttpError(403, 'Forbidden');
	return scope;
}

// ---------------------------------------------------------------------------
// Audit & tunnels

export async function audit(
	scope: Scope,
	ip: string | null,
	action: string,
	target?: { type: string; id: string },
	details?: Record<string, unknown>
) {
	await db.insert(schema.auditLog).values({
		userId: scope.userId,
		userEmail: scope.email,
		action,
		targetType: target?.type,
		targetId: target?.id,
		details,
		ip
	});
}

export function clientIp(req: Request): string | null {
	const forwarded = req.headers.get('x-forwarded-for');
	if (forwarded) return forwarded.split(',')[0]!.trim();
	return req.headers.get('x-real-ip');
}

export async function control(msg: ControlMessage) {
	await sql.notify(CONTROL_CHANNEL, JSON.stringify(msg));
}

export async function publishEvent(e: FleetEvent) {
	try {
		await sql.notify(EVENTS_CHANNEL, JSON.stringify(e));
	} catch {
		// Live fan-out is best effort.
	}
}

// ---------------------------------------------------------------------------
// SSE fan-out

const listeners = new Set<(e: FleetEvent) => void>();
let started: Promise<unknown> | null = null;

function ensureListen() {
	started ??= sql
		.listen(EVENTS_CHANNEL, (raw) => {
			let e: FleetEvent;
			try {
				e = JSON.parse(raw);
			} catch {
				return;
			}
			for (const l of listeners) l(e);
		})
		.catch((err) => {
			console.error('mobile api: realtime listen failed', err);
			started = null;
		});
	return started;
}

export async function subscribe(listener: (e: FleetEvent) => void) {
	await ensureListen();
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/** Events for scoped users only: drop events from schools they cannot see. */
export function schoolOf(e: FleetEvent): string | null {
	return 'schoolId' in e ? e.schoolId : null;
}
