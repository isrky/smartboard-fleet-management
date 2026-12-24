import Foundation

struct DeviceOptions: Codable {
	let rooms: [RoomRow]?
	let groups: [GroupRow]?
}

struct SchoolGroup: Codable, Identifiable {
	let id: String
	let name: String
	let color: String?
	let schoolId: String?
	let members: [String]?
}

struct SchoolBoard: Codable, Identifiable {
	let id: String
	let name: String?
	let hostname: String?
	let status: String?
	let roomId: String?
	let roomName: String?
	let etapVersion: String?

	var online: Bool { status == "online" }
}

struct SchoolDetail: Codable {
	let school: SchoolRow?
	let rooms: [RoomRow]?
	let groups: [SchoolGroup]?
	let boards: [SchoolBoard]?
	let canManage: Bool?
	let canDelete: Bool?
}

struct AlertRuleRow: Codable, Identifiable {
	let id: String
	let name: String
	let kind: String?
	let threshold: Double?
	let durationMin: Int?
	let severity: String?
	let schoolId: String?
	let schoolName: String?
	let channelIds: [String]?
	let enabled: Bool?
	let createdAt: String?
	let openCount: Int?
	let manageable: Bool?
}

struct ChannelRow: Codable, Identifiable {
	let id: String
	let name: String
	let kind: String?
	let enabled: Bool?
	let config: ChannelConfig?
	let manageable: Bool?
	let usedBy: [String]?
}

struct ChannelConfig: Codable {
	let to: [String]?
	let chatId: String?
	let url: String?
}

struct AlertMeta: Codable {
	let rules: [AlertRuleRow]?
	let channels: [ChannelRow]?
	let kinds: [String]?
	let kindMeta: [String: AlertKindMeta]?
	let capabilities: NotifyCapabilities?
	let canManageGlobal: Bool?
	let schools: [School]?
}

/// Which notification channels the server is set up for.
struct NotifyCapabilities: Codable {
	let smtp: Bool?
	let telegram: Bool?
}

struct EnrollmentTokenRow: Codable, Identifiable {
	let id: String
	let label: String
	let schoolId: String?
	let schoolName: String?
	let roomName: String?
	let uses: Int?
	let maxUses: Int?
	let expiresAt: String?
	let createdAt: String?
	let createdBy: String?
}

/// A board that enrolled with one of the live tokens.
struct TokenBoard: Codable, Identifiable {
	let id: String
	let tokenId: String?
	let name: String?
	let hostname: String?
	let status: String?
	let roomName: String?
	let enrolledAt: String?
}

struct RecentEnrollment: Codable, Identifiable {
	let id: String
	let name: String?
	let hostname: String?
	let serial: String?
	let status: String?
	let agentVersion: String?
	let enrolledAt: String?
	let schoolName: String?
	let roomName: String?
}

struct EnrollmentResponse: Codable {
	let rooms: [RoomRow]?
	let tokens: [EnrollmentTokenRow]?
	let recent: [RecentEnrollment]?
	let boards: [TokenBoard]?
	let enrolledWeek: Int?
	let latestRelease: String?
	let canManageReleases: Bool?
	let schools: [School]?
}

struct CreatedEnrollment: Codable, Identifiable {
	let id: String
	let label: String?
	let token: String?
	let command: String?
	let script: String?
	let maxUses: Int?
	let expiresAt: String?
}

struct ProfileRow: Codable {
	let id: String?
	let name: String?
	let email: String?
	let locale: String?
	let role: String?
}

struct UserSchoolRef: Codable, Identifiable {
	let id: String
	let name: String
}

struct AdminUserRow: Codable, Identifiable {
	let id: String
	let name: String?
	let email: String?
	let role: String?
	let locale: String?
	let createdAt: String?
	let schools: [UserSchoolRef]?
	let activeSessions: Int?
	let lastSeenAt: String?
}

struct AgentSettings: Codable {
	let heartbeatSec: Int?
	let telemetrySec: Int?
	let inventorySec: Int?
	let remoteConsentRequired: Bool?
}

struct ReleaseRow: Codable, Identifiable {
	let version: String
	let channel: String?
	let notes: String?
	let uploadedAt: String?
	let source: String?
	/// Boards running this version.
	let boards: Int?
	var id: String { version }
}

struct SettingsResponse: Codable {
	let profile: ProfileRow?
	let admin: Bool?
	let users: [AdminUserRow]?
	let agent: AgentSettings?
	let releases: [ReleaseRow]?
	let signingFingerprint: String?
	let schools: [School]?
	let canManageReleases: Bool?
}

struct SoftwareStrip: Codable {
	let total: Int?
	let pending: Int?
	let upgradablePackages: Int?
	let packages: Int?
	let belowTarget: Int?
	let nonCompliant: Int?
	let policies: Int?
}

struct PolicySummary: Codable {
	let boards: Int?
	let compliant: Int?
	let missingRequired: Int?
	let forbiddenPresent: Int?
	let belowTarget: Int?
	let etapUnknown: Int?
}

struct SoftwarePolicy: Codable, Identifiable {
	let id: String
	let name: String
	let schoolId: String?
	let schoolName: String?
	let groupId: String?
	let groupName: String?
	let required: [String]?
	let forbidden: [String]?
	let targetEtapVersion: String?
	let enabled: Bool?
	let createdAt: String?
	let manageable: Bool?
	let summary: PolicySummary?
}

struct SoftwareUpdateBoard: Codable, Identifiable {
	let id: String
	let name: String?
	let schoolName: String?
	let roomName: String?
	let status: String?
	let pending: Int?
}

struct SoftwareVersionRow: Codable, Identifiable {
	let schoolName: String?
	let version: String?
	let agentVersion: String?
	let boards: Int?
	var id: String { "\(schoolName ?? "")-\(version ?? "")-\(agentVersion ?? "")" }
}

struct SoftwarePackageRow: Codable, Identifiable {
	let name: String
	let boards: Int?
	let versions: Int?
	var id: String { name }
}

struct SoftwareGroup: Codable, Identifiable {
	let id: String
	let name: String
	let schoolId: String?
	let schoolName: String?
}

struct SoftwareDetail: Codable {
	let tab: String?
	let strip: SoftwareStrip?
	let policies: [SoftwarePolicy]?
	let updates: [SoftwareUpdateBoard]?
	let versions: [SoftwareVersionRow]?
	let inventory: [SoftwarePackageRow]?
	let groups: [SoftwareGroup]?
	let schools: [School]?
	let canCreateGlobal: Bool?
	let canManage: Bool?
}

struct TargetSchool: Codable, Identifiable {
	let id: String
	let name: String
}

struct TargetGroup: Codable, Identifiable {
	let id: String
	let name: String
	let schoolId: String?
	let schoolName: String?
}

struct AutomationOptions: Codable {
	let schools: [TargetSchool]?
	let groups: [TargetGroup]?
	let scripts: [ScriptOption]?
	let releases: [ReleaseOption]?
	let kinds: [String]?
	let canManageGlobal: Bool?
}

struct ScheduleBoard: Codable, Identifiable {
	let id: String
	let name: String?
	let schoolName: String?
	let roomName: String?
}

struct ScheduleOptions: Codable {
	let groups: [TargetGroup]?
	let boards: [ScheduleBoard]?
	let schools: [TargetSchool]?
	let manageableSchoolIds: [String]?
	let canManageGlobal: Bool?
}

struct ScheduleWinner: Codable, Identifiable {
	let id: String
	let name: String
	let tier: String?
	let schedule: PowerSchedule?
}

struct EffectiveSchedule: Codable {
	let device: ScheduleBoard?
	let groups: [GroupRow]?
	let winner: ScheduleWinner?
	let shadowed: [ScheduleWinner]?
}

struct PowerDay: Codable {
	let weekday: Int
	let on: String?
	let off: String?
}

struct PowerSchedule: Codable {
	let enabled: Bool?
	let timezone: String?
	let days: [PowerDay]?
	let holidays: [String]?
}

struct ActionOK: Codable {
	let ok: Bool?
	let id: String?
	let count: Int?
	let enabled: Bool?
	let roomId: String?
}

struct IDResponse: Codable {
	let id: String?
}

struct PasswordResponse: Codable {
	/// Changing the password ends every session, so this device gets a new one.
	let token: String?
}
