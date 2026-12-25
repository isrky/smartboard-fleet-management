// Push notifications of this device: registering, choosing what to receive and trying it out. The
// gateway sends the alerts themselves.
import { eq, or } from 'drizzle-orm';
import { apnsClient, apnsConfigOrOff } from '../../src/lib/server/core/apns';
import { pushSender, pushTopic } from '../../src/lib/server/core/push';
import {
	pushPlatforms,
	severities,
	type PushPlatform,
	type Severity
} from '../../src/lib/server/db/schema/fleet';
import { db, schema } from './context';
import { bool, fail, HttpError, text } from './http';
import { AttemptLimiter } from './limiter';
import { waitText } from './messages';
import { route, type Ctx, type Route } from './router';

const { pushDevice } = schema;

const config = apnsConfigOrOff(process.env, (err) =>
	console.error('mobile api: push notifications are off:', err)
);
const sender = config
	? pushSender(db, apnsClient(config), pushTopic(process.env), (m, d) =>
			console.warn(`mobile api: ${m}`, d)
		)
	: null;
const tests = new AttemptLimiter(5, 5 * 60_000);

async function status({ scope }: Ctx) {
	const [row] = await db
		.select({ minSeverity: pushDevice.minSeverity, resolved: pushDevice.resolved })
		.from(pushDevice)
		.where(eq(pushDevice.sessionId, scope.sessionId));
	return { available: sender !== null, device: row ?? null };
}

async function register({ scope, input }: Ctx) {
	const token = text(input.token).toLowerCase();
	if (!/^[0-9a-f]{64,200}$/.test(token)) fail(400, 'push.token');
	const platform = text(input.platform) as PushPlatform;
	if (!pushPlatforms.includes(platform)) fail(400, 'push.token');
	const minSeverity = (text(input.minSeverity) || 'warning') as Severity;
	if (!severities.includes(minSeverity)) fail(400, 'rule.severity');
	const values = { token, platform, minSeverity, resolved: bool(input.resolved) };
	await db.transaction(async (tx) => {
		// The installation may have been registered by another account or an earlier session, and this
		// session may have had another token.
		const old = await tx
			.delete(pushDevice)
			.where(or(eq(pushDevice.token, token), eq(pushDevice.sessionId, scope.sessionId)))
			.returning({ token: pushDevice.token, sandbox: pushDevice.sandbox });
		const sandbox = old.find((o) => o.token === token)?.sandbox ?? false;
		await tx
			.insert(pushDevice)
			.values({ ...values, sandbox, sessionId: scope.sessionId })
			// Two requests of the same device at once: the first one is as good.
			.onConflictDoNothing();
	});
	return { available: sender !== null, device: { minSeverity, resolved: values.resolved } };
}

async function unregister({ scope }: Ctx) {
	await db.delete(pushDevice).where(eq(pushDevice.sessionId, scope.sessionId));
	return { ok: true };
}

async function test({ scope }: Ctx) {
	if (!sender) return fail(409, 'push.unavailable');
	const wait = tests.take(scope.sessionId);
	if (wait) throw new HttpError(429, 'push.too_many_tests', waitText(wait), wait);
	const problem = await sender.sendTo(scope.sessionId, {
		title: 'Deneme bildirimi',
		body: 'Uyarılar bu cihaza böyle gelecek.',
		severity: 'info',
		resolved: false,
		schoolId: null,
		alertIds: [],
		sound: true
	});
	if (problem === 'missing') fail(409, 'push.missing');
	if (problem) fail(502, 'push.failed', problem);
	return { ok: true };
}

export const pushRoutes: Route[] = [
	route('GET', '/api/v1/push', 'view', status),
	route('POST', '/api/v1/push', 'view', register),
	route('DELETE', '/api/v1/push', 'view', unregister),
	route('POST', '/api/v1/push/test', 'view', test)
];
