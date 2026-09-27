import type { Hardware, TelemetrySnapshot } from '$lib/server/db/schema/fleet';

/** The board as sent to /devices/[id] (no key material). */
export type DeviceDetail = {
	id: string;
	name: string;
	hostname: string;
	serial: string;
	macs: string[];
	schoolId: string;
	roomId: string | null;
	agentVersion: string | null;
	osPrettyName: string | null;
	etapVersion: string | null;
	kernel: string | null;
	displayServer: 'x11' | 'wayland' | 'none' | null;
	capabilities: string[];
	status: 'online' | 'offline';
	lastSeenAt: Date | null;
	lastIp: string | null;
	bootTime: Date | null;
	hardware: Hardware | null;
	telemetry: TelemetrySnapshot | null;
	upgradableCount: number;
	notes: string | null;
	enrolledAt: Date;
	revokedAt: Date | null;
};

export type DevicePermissions = {
	command: boolean;
	remote: boolean;
	manage: boolean;
	ackAlerts: boolean;
};

export type MetricPoint = {
	t: number;
	cpu: number;
	mem: number;
	disk: number;
	temp: number | null;
};

/** Result shape of GET /api/devices/[id]/commands/[commandId]. */
export type CommandDetail = {
	id: string;
	kind: string;
	status: string;
	progress: number | null;
	progressMessage: string | null;
	result: {
		exitCode: number | null;
		output: string;
		error: string | null;
		data: Record<string, unknown> | null;
	} | null;
	createdAt: string;
	finishedAt: string | null;
};

export async function fetchCommand(deviceId: string, commandId: string): Promise<CommandDetail> {
	const res = await fetch(`/api/devices/${deviceId}/commands/${commandId}`);
	if (!res.ok) throw new Error(`${res.status}`);
	return res.json();
}

/** Screenshot results carry `data.pngBase64`. */
export function screenshotSrc(c: CommandDetail): string | null {
	const png = c.result?.data?.pngBase64;
	return typeof png === 'string' && png ? `data:image/png;base64,${png}` : null;
}
