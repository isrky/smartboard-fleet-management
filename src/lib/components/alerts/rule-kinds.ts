// Per-kind metadata for alert rules. Pure (no i18n) so the server can validate with it too.
import type { AlertKind } from '../../server/db/schema/fleet';

export type { AlertKind };

export type KindMeta = {
	/** What the threshold means; null = the kind ignores the threshold. */
	unit: 'minutes' | 'percent' | 'celsius' | 'count' | null;
	/** Whether the rule averages samples over `durationMin`. */
	usesDuration: boolean;
	min: number;
	max: number;
	defaultThreshold: number;
	defaultDuration: number;
};

export const kindMeta: Record<AlertKind, KindMeta> = {
	offline: {
		unit: 'minutes',
		usesDuration: false,
		min: 1,
		max: 10080,
		defaultThreshold: 30,
		defaultDuration: 5
	},
	cpu_high: {
		unit: 'percent',
		usesDuration: true,
		min: 1,
		max: 100,
		defaultThreshold: 95,
		defaultDuration: 15
	},
	mem_high: {
		unit: 'percent',
		usesDuration: true,
		min: 1,
		max: 100,
		defaultThreshold: 90,
		defaultDuration: 15
	},
	disk_high: {
		unit: 'percent',
		usesDuration: false,
		min: 1,
		max: 100,
		defaultThreshold: 90,
		defaultDuration: 5
	},
	temp_high: {
		unit: 'celsius',
		usesDuration: true,
		min: 30,
		max: 120,
		defaultThreshold: 85,
		defaultDuration: 10
	},
	updates_pending: {
		unit: 'count',
		usesDuration: false,
		min: 0,
		max: 10000,
		defaultThreshold: 50,
		defaultDuration: 5
	},
	forbidden_package: {
		unit: null,
		usesDuration: false,
		min: 0,
		max: 0,
		defaultThreshold: 0,
		defaultDuration: 5
	}
};

export const alertKindList = Object.keys(kindMeta) as AlertKind[];
