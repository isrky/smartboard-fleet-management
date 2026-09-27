import { createDb } from '../../src/lib/server/db/client';
import { EVENTS_CHANNEL, type FleetEvent } from '../../src/lib/server/core/bus';
import { resolveSecrets } from '../../src/lib/server/core/secrets';
import { env } from './env';
import { log } from './log';

export const { db, client: sql } = createDb(env.DATABASE_URL, { max: 20, onnotice: () => {} });
export const secrets = resolveSecrets(process.env);

export function publish(e: FleetEvent) {
	sql
		.notify(EVENTS_CHANNEL, JSON.stringify(e))
		.catch((err) => log.warn('notify failed', { err: String(err) }));
}
