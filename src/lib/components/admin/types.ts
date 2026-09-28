// Shapes the settings page passes to its tab components (mirrors settings/+page.server.ts).
export type Role = 'superadmin' | 'school_admin' | 'technician' | 'viewer';
export type MatrixAction =
	| 'view'
	| 'command'
	| 'remote'
	| 'terminal'
	| 'enroll'
	| 'manage_school'
	| 'manage_software'
	| 'manage_scripts'
	| 'manage_alerts'
	| 'manage_users'
	| 'audit';

export type SchoolOption = { id: string; name: string };

export type Profile = {
	name: string;
	email: string;
	locale: 'tr' | 'en';
	role: Role;
	schools: SchoolOption[] | null;
};

export type UserRow = {
	id: string;
	name: string;
	email: string;
	role: Role;
	createdAt: Date;
	schools: SchoolOption[];
	activeSessions: number;
	lastSeenAt: Date | null;
};

export type UsersData = {
	list: UserRow[];
	matrix: Record<Role, Record<MatrixAction, boolean>>;
	actions: MatrixAction[];
	selfId: string;
};

export type AgentData = {
	settings: {
		heartbeatSec: number;
		telemetrySec: number;
		inventorySec: number;
		remoteConsentRequired: boolean;
	};
	bounds: Record<'heartbeatSec' | 'telemetrySec' | 'inventorySec', { min: number; max: number }>;
	gatewayUrl: string;
	signingPublicKey: string;
	fingerprint: string;
};

export type ReleaseFile = {
	kind: 'deb' | 'binary';
	fileName: string;
	sha256: string;
	size: number | null;
	missing: boolean;
};

export type ReleaseRow = {
	version: string;
	channel: 'stable' | 'ci';
	source: 'upload' | 'ci';
	commitSha: string | null;
	repoUrl: string | null;
	runUrl: string | null;
	notes: string | null;
	uploadedAt: Date;
	files: ReleaseFile[];
};

export type ReleasesData = {
	list: ReleaseRow[];
	versions: Record<string, number>;
	schools: { id: string; name: string; boards: number }[];
	maxBytes: number;
	/** CI publishing endpoint is enabled (AGENT_RELEASE_TOKEN set). */
	ciEnabled: boolean;
};

export const roleOrder: Role[] = ['superadmin', 'school_admin', 'technician', 'viewer'];
