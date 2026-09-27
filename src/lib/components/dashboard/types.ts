// Shapes returned by the Overview dashboard load (`src/routes/(app)/+page.server.ts`).

export type FleetCounts = {
	total: number;
	online: number;
	offline: number;
	/** Offline and not seen for more than an hour (or never). */
	offlineLong: number;
	/** Boards with at least one upgradable package. */
	pendingUpdates: number;
	/** Sum of upgradable packages over those boards. */
	pendingPackages: number;
	alerts: { critical: number; warning: number; info: number };
	commandsFailed24h: number;
	commandsExpired24h: number;
};

export type AttentionRow = {
	id: string;
	name: string;
	status: 'online' | 'offline';
	lastSeenAt: Date | null;
	roomName: string | null;
	block: string | null;
	floor: number | null;
	schoolName: string;
	diskPct: number | null;
	tempC: number | null;
};

export type SchoolHealthRow = {
	id: string;
	name: string;
	total: number;
	online: number;
	pendingUpdates: number;
	openAlerts: number;
};

export type VersionCount = { version: string | null; count: number };

export type RecentAlert = {
	id: string;
	deviceId: string;
	severity: string;
	status: 'open' | 'acknowledged' | 'resolved';
	message: string;
	openedAt: Date;
	deviceName: string;
	roomName: string | null;
	schoolName: string;
};

export type RecentJob = {
	id: string;
	name: string;
	kind: string;
	createdAt: Date;
	total: number;
	succeeded: number;
	failed: number;
	pending: number;
};

export type MetricPoint = { t: number; cpu: number | null; temp: number | null };
