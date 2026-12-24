// The web console's automation runner: `core/automation-run.ts` bound to this process.
import { env } from '$env/dynamic/private';
import { createCommands } from '../commands';
import { automationRunner } from '../core/automation-run';
import { db } from '../db';
import { loadScope } from '../rbac';

export type { AutomationRunResult } from '../core/automation-run';

export const { executeAutomation } = automationRunner({
	db,
	createCommands,
	loadScope,
	origin: env.ORIGIN ?? ''
});
