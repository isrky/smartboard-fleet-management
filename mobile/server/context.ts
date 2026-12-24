// Shared state for the mobile API: database, better-auth (bearer), RBAC scope, audit and the
// Postgres LISTEN/NOTIFY bridge used by the console. Rules (who may do what, which school an audit
// entry belongs to) come from src/lib/server/core, the same modules the web console uses.
import { eq } from 'drizzle-orm';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { betterAuth } from 'better-auth/minimal';
import { bearer } from 'better-auth/plugins';
import { schoolOfTarget, type AuditTarget } from '../../src/lib/server/core/audit-school';
import {
	CONTROL_CHANNEL,
	EVENTS_CHANNEL,
	type ControlMessage,
	type FleetEvent
} from '../../src/lib/server/core/bus';
import {
	actionsOf,
	asRole,
	can,
	canManageFor,
	canSee,
	type Action,
	type Scope as BaseScope
} from '../../src/lib/server/core/permissions';
import { resolveSecrets } from '../../src/lib/server/core/secrets';
import { createDb } from '../../src/lib/server/db/client';
import * as schema from '../../src/lib/server/db/schema';
import { env } from './env';
import { HttpError } from './http';

export { actionsOf, asRole, can, canManageFor, canSee, schema };
export type { Action };

export const { db, client: sql } = createDb(env.databaseUrl, { max: 10, onnotice: () => {} });
export const secrets = resolveSecrets({
	BETTER_AUTH_SECRET: env.authSecret,
	TUNNEL_TICKET_SECRET: env.tunnelSecret,
	SIGNING_KEY_SEED: env.signingSeed
});

// Only used in-process (`auth.api.*`): its HTTP routes are not exposed, so signing in always goes
// through /api/v1/login with its throttling and audit entry.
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

export type Scope = BaseScope & {
	name: string;
	locale: 'tr' | 'en';
	/** The better-auth session behind this request. */
	sessionId: string;
};

export async function loadScope(user: {
	id: string;
	email: string;
	role?: unknown;
}): Promise<BaseScope> {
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
	return { userId: user.id, email: user.email, role, schoolIds };
}

/** The caller's current rights, or null when the session is gone. */
export async function sessionScope(req: Request): Promise<Scope | null> {
	const session = await auth.api.getSession({ headers: req.headers });
	if (!session) return null;
	const user = session.user as typeof session.user & { role?: unknown; locale?: unknown };
	return {
		...(await loadScope(user)),
		name: user.name,
		locale: user.locale === 'en' ? 'en' : 'tr',
		sessionId: session.session.id
	};
}

export async function requireScope(req: Request): Promise<Scope> {
	const scope = await sessionScope(req);
	if (!scope) throw new HttpError(401, 'unauthorized');
	requireAction(scope, 'view');
	return scope;
}

/** Throws 403 unless the scope may do `action` (in `schoolId`, when given). */
export function requireAction(scope: BaseScope, action: Action, schoolId?: string | null) {
	if (!can(scope, action, schoolId)) throw new HttpError(403, 'forbidden');
}

export function requireManageFor(scope: BaseScope, schoolId: string | null) {
	if (!canManageFor(scope, schoolId)) throw new HttpError(403, 'forbidden');
}

// ---------------------------------------------------------------------------
// Audit & control channel

export async function audit(
	scope: BaseScope,
	ip: string | null,
	action: string,
	target?: AuditTarget,
	details?: Record<string, unknown>
) {
	await db.insert(schema.auditLog).values({
		userId: scope.userId,
		userEmail: scope.email,
		action,
		targetType: target?.type,
		targetId: target?.id,
		// School admins only see entries that carry one of their schools.
		schoolId: await schoolOfTarget(db, target, scope.schoolIds),
		details,
		ip
	});
}

export async function control(msg: ControlMessage) {
	await sql.notify(CONTROL_CHANNEL, JSON.stringify(msg));
}

/** Ask the gateway to resend agent config: to these boards, or to every board when omitted. */
export async function pushConfig(deviceIds?: string[]) {
	if (deviceIds && deviceIds.length === 0) return;
	try {
		await control({ type: 'config', deviceIds });
	} catch (err) {
		// The change is saved; boards also get their config when they reconnect.
		console.error('mobile api: config push failed', err);
	}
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
