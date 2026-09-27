import { eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { appSetting } from '../db/schema/fleet';

export type AgentSettings = {
	heartbeatSec: number;
	telemetrySec: number;
	inventorySec: number;
	remoteConsentRequired: boolean;
};

export const defaultAgentSettings: AgentSettings = {
	heartbeatSec: 30,
	telemetrySec: 60,
	inventorySec: 6 * 3600,
	remoteConsentRequired: false
};

export async function getAgentSettings(db: Db): Promise<AgentSettings> {
	const [row] = await db.select().from(appSetting).where(eq(appSetting.key, 'agent'));
	return { ...defaultAgentSettings, ...((row?.value as Partial<AgentSettings>) ?? {}) };
}

export async function setAgentSettings(db: Db, value: AgentSettings) {
	await db
		.insert(appSetting)
		.values({ key: 'agent', value })
		.onConflictDoUpdate({ target: appSetting.key, set: { value } });
}
