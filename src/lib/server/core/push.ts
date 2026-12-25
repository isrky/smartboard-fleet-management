// Alerts as push notifications: what they say, who gets them, and sending them. The gateway feeds it
// from the alert engine; the mobile API uses it for the test notification.
import { and, eq, gt } from 'drizzle-orm';
import type { Db } from '../db/client';
import { pushDevice, session, user, userSchool } from '../db/schema';
import { severities, type PushPlatform, type Severity } from '../db/schema/fleet';
import { alertText } from './alert-text';
import type { ApnsClient } from './apns';
import { actionsOf, asRole } from './permissions';

export type PushEvent = {
	state: 'opened' | 'resolved';
	alertId: string;
	ruleId: string;
	ruleName: string;
	severity: Severity;
	message: string;
	deviceId: string;
	deviceName: string;
	schoolId: string;
	schoolName: string;
};

export type PushNote = {
	title: string;
	subtitle?: string;
	body: string;
	severity: Severity;
	resolved: boolean;
	schoolId: string | null;
	/** Set when the note is about one board. */
	deviceId?: string;
	/** Alerts "Görüldü" acknowledges. */
	alertIds: string[];
	collapseId?: string;
	/** False for updates of a note that is already on the screen. */
	sound: boolean;
};

/** APNs payloads end at 4 KB. */
const MAX_IDS = 40;
/** Boards that follow each other within this time are told in one note. */
const BURST_MS = 10 * 60_000;

type Burst = { at: number; events: Map<string, PushEvent>; seen: Set<string> };

/**
 * Joins events of one rule and school into one note. A school that is switched off in the afternoon
 * would otherwise send a notification per board; now the first note is replaced by a longer one.
 */
export function pushGrouper(now: () => number = Date.now) {
	const bursts = new Map<string, Burst>();

	return function group(events: PushEvent[]): PushNote[] {
		const at = now();
		for (const [key, b] of bursts) if (at - b.at > BURST_MS) bursts.delete(key);
		const changed = new Map<string, { burst: Burst; loud: boolean }>();
		for (const e of events) {
			const key = `${e.state[0]}:${e.ruleId}:${e.schoolId}`;
			let burst = bursts.get(key);
			if (!burst) bursts.set(key, (burst = { at, events: new Map(), seen: new Set() }));
			// Make a sound for a new problem, not for the next boards of the same one or for a board
			// that keeps going back and forth.
			const loud = burst.events.size === 0 && !burst.seen.has(e.deviceId);
			burst.at = at;
			burst.events.set(e.deviceId, e);
			burst.seen.add(e.deviceId);
			if (!changed.has(key)) changed.set(key, { burst, loud });
			// A board that recovered no longer belongs in the count of the open problem.
			if (e.state === 'resolved')
				bursts.get(`o:${e.ruleId}:${e.schoolId}`)?.events.delete(e.deviceId);
		}
		return [...changed]
			.filter(([, c]) => c.burst.events.size > 0)
			.map(([key, c]) => describe(key, [...c.burst.events.values()], c.loud));
	};
}

function describe(key: string, events: PushEvent[], loud: boolean): PushNote {
	const last = events[events.length - 1];
	const resolved = last.state === 'resolved';
	const many = events.length > 1;
	const names = events.map((e) => e.deviceName);
	const subject = many ? `${events.length} tahta` : last.deviceName;
	return {
		title: resolved ? `Düzeldi · ${subject}` : `${subject} · ${last.ruleName}`,
		subtitle: last.schoolName,
		body: many
			? names.length > 3
				? `${names.slice(0, 3).join(', ')} ve ${names.length - 3} tahta daha`
				: names.join(', ')
			: resolved
				? last.ruleName
				: alertText(last.message),
		severity: last.severity,
		resolved,
		schoolId: last.schoolId,
		deviceId: many ? undefined : last.deviceId,
		alertIds: resolved ? [] : events.slice(-MAX_IDS).map((e) => e.alertId),
		// Apple allows 64 bytes; two uuids do not fit.
		collapseId: `${key.slice(0, 2)}${last.ruleId.slice(0, 23)}:${last.schoolId.slice(0, 23)}`,
		sound: loud && !resolved
	};
}

export function apnsPayload(note: PushNote): Record<string, unknown> {
	return {
		aps: {
			alert: { title: note.title, subtitle: note.subtitle, body: note.body },
			...(note.sound ? { sound: 'default' } : {}),
			// Lets the phone offer "Görüldü" on the notification itself, and on a watch that mirrors it.
			category: note.alertIds.length ? 'alert' : 'info',
			'thread-id': note.schoolId ?? 'tebesir',
			'interruption-level': note.sound ? 'active' : 'passive'
		},
		alertIds: note.alertIds,
		deviceId: note.deviceId ?? null
	};
}

export type PushTarget = {
	id: string;
	token: string;
	platform: PushPlatform;
	sandbox: boolean;
	minSeverity: Severity;
	resolved: boolean;
	role: string;
	schoolIds: string[];
};

/** Same visibility as in the console: superadmins see every school, others only their own. */
export function wants(t: PushTarget, note: PushNote): boolean {
	if (note.resolved && !t.resolved) return false;
	if (severities.indexOf(note.severity) < severities.indexOf(t.minSeverity)) return false;
	return !note.schoolId || t.role === 'superadmin' || t.schoolIds.includes(note.schoolId);
}

/** Apple says this installation is gone, or the token was never valid. */
const DEAD = new Set(['Unregistered', 'BadDeviceToken', 'DeviceTokenNotForTopic', 'ExpiredToken']);

/** The bundle id of the app that registered. */
export const pushTopic = (vars: Record<string, string | undefined>) =>
	vars.APNS_TOPIC?.trim() || 'tr.edu.tebesir.mobile';

export function pushSender(
	db: Db,
	apns: Pick<ApnsClient, 'send'>,
	topic: string,
	warn: (message: string, details: Record<string, unknown>) => void
) {
	async function targets(sessionId?: string): Promise<PushTarget[]> {
		const rows = await db
			.select({
				id: pushDevice.id,
				token: pushDevice.token,
				platform: pushDevice.platform,
				sandbox: pushDevice.sandbox,
				minSeverity: pushDevice.minSeverity,
				resolved: pushDevice.resolved,
				role: user.role,
				userId: user.id
			})
			.from(pushDevice)
			.innerJoin(session, eq(session.id, pushDevice.sessionId))
			.innerJoin(user, eq(user.id, session.userId))
			.where(
				and(
					gt(session.expiresAt, new Date()),
					sessionId ? eq(pushDevice.sessionId, sessionId) : undefined
				)
			);
		if (!rows.length) return [];
		const links = await db.select().from(userSchool);
		return rows.map(({ userId, ...r }) => ({
			...r,
			schoolIds: links.filter((l) => l.userId === userId).map((l) => l.schoolId)
		}));
	}

	/** Returns null when delivered to Apple, otherwise Apple's reason. */
	async function deliver(t: PushTarget, note: PushNote): Promise<string | null> {
		// "Görüldü" is only offered to those who may acknowledge.
		if (!actionsOf(asRole(t.role)).includes('command')) note = { ...note, alertIds: [] };
		const message = {
			token: t.token,
			topic,
			payload: apnsPayload(note),
			collapseId: note.collapseId
		};
		let res = await apns.send({ ...message, sandbox: t.sandbox });
		if (!res.ok && res.reason === 'BadDeviceToken') {
			// Development and store builds use different Apple servers; the app cannot tell which.
			const other = await apns.send({ ...message, sandbox: !t.sandbox });
			if (other.ok)
				await db.update(pushDevice).set({ sandbox: !t.sandbox }).where(eq(pushDevice.id, t.id));
			if (other.ok || other.reason !== 'BadDeviceToken') res = other;
		}
		if (res.ok) return null;
		if (DEAD.has(res.reason)) await db.delete(pushDevice).where(eq(pushDevice.id, t.id));
		warn('push failed', { platform: t.platform, status: res.status, reason: res.reason });
		return res.reason;
	}

	return {
		async send(notes: PushNote[]) {
			if (!notes.length) return;
			const all = await targets();
			await Promise.allSettled(
				all.flatMap((t) => notes.filter((n) => wants(t, n)).map((n) => deliver(t, n)))
			);
		},
		/** To one session's device; `missing` when it never registered. */
		async sendTo(sessionId: string, note: PushNote): Promise<string | null> {
			const [target] = await targets(sessionId);
			return target ? deliver(target, note) : 'missing';
		}
	};
}
