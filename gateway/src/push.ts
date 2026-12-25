// Alerts as push notifications to the apps (see core/push.ts). Off without the APNS_* settings.
import { apnsClient, apnsConfigOrOff } from '../../src/lib/server/core/apns';
import { pushGrouper, pushSender, pushTopic, type PushEvent } from '../../src/lib/server/core/push';
import { db } from './ctx';
import { log } from './log';

const config = apnsConfigOrOff(process.env, (err) =>
	log.error('push notifications are off', { err })
);
const sender = config
	? pushSender(db, apnsClient(config), pushTopic(process.env), (m, d) => log.warn(m, d))
	: null;
const group = pushGrouper();

/** Does not wait for Apple: a slow connection must not hold up the alert engine. */
export function push(events: PushEvent[]) {
	if (!sender || !events.length) return;
	sender.send(group(events)).catch((err) => log.warn('push failed', { err: String(err) }));
}
