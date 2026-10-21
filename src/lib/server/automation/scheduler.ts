// Recurring automation runner. Runs in the web process (started from hooks.server.ts `init`)
// and claims due rows atomically so multiple app instances cannot execute the same run twice.
import { and, asc, eq, lte } from 'drizzle-orm';
import { db } from '../db';
import { automation, type Automation } from '../db/schema';
import { executeAutomation } from './run';
import { nextRun, type AutomationSchedule } from './schedule';

const TICK_MS = 60_000;
const MAX_PER_TICK = 20;

function scheduleOf(row: Automation): AutomationSchedule {
	return {
		frequency: row.frequency,
		time: row.time,
		weekday: row.weekday,
		dayOfMonth: row.dayOfMonth,
		timezone: row.timezone
	};
}

async function tick() {
	const now = new Date();
	const due = await db
		.select()
		.from(automation)
		.where(and(eq(automation.enabled, true), lte(automation.nextRunAt, now)))
		.orderBy(asc(automation.nextRunAt))
		.limit(MAX_PER_TICK);

	for (const row of due) {
		const claimAt = new Date();
		let next = nextRun(scheduleOf(row), claimAt);
		if (next <= claimAt) next = new Date(claimAt.getTime() + TICK_MS);
		const [claimed] = await db
			.update(automation)
			.set({ nextRunAt: next })
			.where(
				and(
					eq(automation.id, row.id),
					eq(automation.enabled, true),
					lte(automation.nextRunAt, claimAt)
				)
			)
			.returning();
		if (!claimed) continue;

		try {
			const result = await executeAutomation(claimed);
			await db
				.update(automation)
				.set({ lastRunAt: new Date(), lastJobId: result.jobId, lastError: null })
				.where(eq(automation.id, claimed.id));
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			const creatorGone = message.includes('creator no longer');
			await db
				.update(automation)
				.set({
					lastRunAt: new Date(),
					lastError: message.slice(0, 1000),
					// A deleted/demoted creator cannot be allowed to keep running commands.
					enabled: creatorGone ? false : claimed.enabled
				})
				.where(eq(automation.id, claimed.id));
			console.error('automation run failed', { id: claimed.id, err: message });
		}
	}
}

/** Start the one-minute scheduler once per process. */
export function startAutomationScheduler() {
	const g = globalThis as typeof globalThis & { __tebesirAutomationScheduler?: boolean };
	if (g.__tebesirAutomationScheduler) return;
	g.__tebesirAutomationScheduler = true;

	let running = false;
	const run = async () => {
		if (running) return;
		running = true;
		try {
			await tick();
		} catch (err) {
			console.error('automation scheduler failed', err);
		} finally {
			running = false;
		}
	};
	void run();
	setInterval(() => void run(), TICK_MS);
}
