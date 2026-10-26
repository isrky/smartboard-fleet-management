// View-model shapes passed from the /alerts and /schedules loads into the area components.
import type { PowerSchedule } from '$lib/protocol';
import type { AlertKind } from './rule-kinds';

export type AlertRowView = {
	id: string;
	status: 'open' | 'acknowledged' | 'resolved';
	severity: string;
	message: string;
	openedAt: Date;
	acknowledgedAt: Date | null;
	acknowledgedBy: string | null;
	resolvedAt: Date | null;
	ruleId: string;
	ruleName: string;
	ruleKind: AlertKind;
	deviceId: string;
	deviceName: string;
	deviceStatus: 'online' | 'offline';
	roomName: string | null;
	block: string | null;
	schoolId: string;
	schoolName: string;
};

export type RuleView = {
	id: string;
	name: string;
	kind: AlertKind;
	threshold: number;
	durationMin: number;
	severity: string;
	schoolId: string | null;
	schoolName: string | null;
	channelIds: string[];
	enabled: boolean;
	openCount: number;
	manageable: boolean;
};

export type ChannelView = {
	id: string;
	name: string;
	kind: 'email' | 'telegram' | 'webhook';
	enabled: boolean;
	config: { to: string[]; chatId: string; url: string } | null;
	usedBy: string[];
};

export type SchoolOption = { id: string; name: string };

export type ScheduleView = {
	id: string;
	name: string;
	tier: 'group' | 'school' | 'global';
	schoolId: string | null;
	groupId: string | null;
	targetName: string | null;
	schedule: PowerSchedule;
	enabled: boolean;
	createdAt: Date;
	manageable: boolean;
	/** A newer enabled schedule with the same target overrides this one. */
	shadowedBy: string | null;
};

export type GroupOption = {
	id: string;
	name: string;
	schoolId: string | null;
	schoolName: string | null;
};

export type ScheduleBoardOption = {
	id: string;
	name: string;
	schoolName: string;
	roomName: string | null;
};

/** Mirror of the server's EffectiveSchedule with a serialisable shape. */
export type EffectiveScheduleView = {
	device: {
		id: string;
		name: string;
		schoolName: string;
		roomName: string | null;
		status: 'online' | 'offline';
	};
	groups: { id: string; name: string }[];
	winner: { id: string; name: string; tier: ScheduleView['tier']; schedule: PowerSchedule } | null;
	shadowed: { id: string; name: string; tier: ScheduleView['tier'] }[];
};
