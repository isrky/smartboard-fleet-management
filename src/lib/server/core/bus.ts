// Postgres LISTEN/NOTIFY channels between the web app and the gateway.
// Payloads stay tiny (ids + small status) because NOTIFY is capped at 8000 bytes.
import type { CommandStatus } from '../db/schema/fleet';

/** web -> gateway */
export const CONTROL_CHANNEL = 'fleet_control';
export type ControlMessage =
	| { type: 'command'; commandId: string; deviceId: string }
	| { type: 'cancel'; commandId: string; deviceId: string }
	/** Recompute and push agent config. `deviceIds` omitted = every connected device. */
	| { type: 'config'; deviceIds?: string[] }
	| { type: 'disconnect'; deviceId: string };

/** gateway -> web (forwarded to browsers over SSE) */
export const EVENTS_CHANNEL = 'fleet_events';
export type FleetEvent =
	| { type: 'device.status'; deviceId: string; schoolId: string; status: 'online' | 'offline' }
	| {
			type: 'device.telemetry';
			deviceId: string;
			schoolId: string;
			cpuPct: number;
			memPct: number;
			diskPct: number;
			tempC: number | null;
			activeUser: string | null;
	  }
	| { type: 'device.inventory'; deviceId: string; schoolId: string; upgradableCount: number }
	| { type: 'device.event'; deviceId: string; schoolId: string; kind: string; message: string }
	| {
			type: 'command.update';
			commandId: string;
			deviceId: string;
			schoolId: string;
			jobId: string | null;
			status: CommandStatus;
			progress: number | null;
	  }
	| {
			type: 'alert';
			alertId: string;
			deviceId: string;
			schoolId: string;
			status: string;
			severity: string;
	  }
	| { type: 'tunnel.closed'; sessionId: string; reason: string };

export function schoolOf(e: FleetEvent): string | null {
	return 'schoolId' in e ? e.schoolId : null;
}
