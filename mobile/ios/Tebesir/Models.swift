import Foundation

struct User: Codable, Identifiable {
	let id: String
	let name: String?
	let email: String?
	let role: String?
	let locale: String?
}

struct School: Codable, Identifiable {
	let id: String
	let name: String
	let city: String?
}

struct LoginResponse: Codable {
	let token: String?
	let user: User?
}

struct LoginRequest: Codable {
	let email: String
	let password: String
}

struct Me: Codable {
	let user: User?
	let permissions: [String]?
	let schools: [School]?
	let canManageGlobal: Bool?
	let webOrigin: String?
	let gateway: String?
	/// Short id of the key that signs scripts, as shown on the web's script page.
	let scriptKey: String?

	func can(_ action: String) -> Bool { permissions?.contains(action) == true }
}

struct Telemetry: Codable {
	let cpuPct: Double?
	let memPct: Double?
	let diskPct: Double?
	let tempC: Double?
	let activeUser: String?
	let load1: Double?
	let memUsedMb: Double?
	let memTotalMb: Double?
	let diskUsedGb: Double?
	let diskTotalGb: Double?
	let uptimeSec: Double?
	let volumePct: Double?
}

struct Hardware: Codable {
	let vendor: String?
	let model: String?
	let serial: String?
	let cpuModel: String?
	let cpuCores: Int?
	let memTotalMb: Double?
	let diskTotalGb: Double?
	let resolution: String?
}

struct DeviceSummary: Codable, Identifiable {
	let id: String
	let schoolId: String?
	let schoolName: String?
	let roomName: String?
	let block: String?
	let floor: Int?
	let name: String?
	let hostname: String?
	let status: String?
	let lastSeenAt: String?
	let etapVersion: String?
	let agentVersion: String?
	let upgradableCount: Int?
	let telemetry: Telemetry?
	let openAlerts: Int?

	var online: Bool { status == "online" }
	var displayName: String { name ?? hostname ?? "Tahta" }
	var place: String { [block, roomName].compactMap { $0 }.joined(separator: " · ") }
}

struct OverviewCounts: Codable {
	let devices: Int?
	let online: Int?
	let offline: Int?
	let offlineLong: Int?
	let pendingUpdates: Int?
	let pendingPackages: Int?
	let openAlerts: Int?
	let failedCommands: Int?
	let expiredCommands: Int?
}

struct AlertCounts: Codable {
	let open: Int?
	let critical: Int?
	let warning: Int?
	let info: Int?
	let acknowledged: Int?
	let resolved: Int?
}

struct HealthRow: Codable, Identifiable {
	let schoolId: String
	let schoolName: String
	let total: Int?
	let online: Int?
	let alerts: Int?
	var id: String { schoolId }
}

struct VersionCount: Codable, Identifiable {
	let version: String?
	let count: Int?
	var id: String { version ?? "—" }
}

struct Versions: Codable {
	let etap: [VersionCount]?
	let agent: [VersionCount]?
}

struct AlertRow: Codable, Identifiable {
	let id: String
	let ruleId: String?
	let ruleName: String?
	let severity: String?
	let message: String?
	let status: String?
	let openedAt: String?
	let acknowledgedAt: String?
	let acknowledgedBy: String?
	let resolvedAt: String?
	let schoolId: String?
	let deviceId: String?
	let deviceName: String?
	let schoolName: String?
	let roomName: String?
}

struct JobRow: Codable, Identifiable {
	let id: String
	let name: String?
	let kind: String?
	let createdAt: String?
	let createdBy: String?
	let total: Int?
	let succeeded: Int?
	let failed: Int?
	let cancelled: Int?
	let pending: Int?
	/// Only on the job page: what the command was sent with.
	let summary: [JobArg]?
}

struct Overview: Codable {
	let counts: OverviewCounts?
	let alertCounts: AlertCounts?
	let attention: [DeviceSummary]?
	let health: [HealthRow]?
	let versions: Versions?
	let recentAlerts: [AlertRow]?
	let recentJobs: [JobRow]?
	/// Fleet averages of the last 6 hours in 15-minute steps.
	let trend: [MetricPoint]?
}

struct FleetCounts: Codable {
	let total: Int?
	let online: Int?
	let offline: Int?
	let inUse: Int?
	let updates: Int?
	let pendingUpdates: Int?
	let diskHigh: Int?
	let openAlerts: Int?
}

struct DevicesResponse: Codable {
	let items: [DeviceSummary]?
	let total: Int?
	/// Counts for the whole filtered set; `items` only holds one page.
	let counts: FleetCounts?
	let page: Int?
	let pageSize: Int?
}

struct GroupRow: Codable, Identifiable {
	let id: String
	let name: String
}

/// The board's ETA Kayıt (MEB registry) entry, checked against its school and room.
struct EtaView: Codable {
	let registered: Bool?
	let schoolCode: String?
	let schoolName: String?
	let cityName: String?
	let townName: String?
	let unitName: String?
	let mac: String?
	let checkedAt: Double?
	let schoolMatches: Bool?
	let inRoom: Bool?
	let applicable: Bool?
}

struct JobArg: Codable, Identifiable {
	let key: String
	let value: String
	var id: String { key }
}

struct DeviceFull: Codable {
	let id: String?
	let schoolId: String?
	let schoolName: String?
	let roomId: String?
	let roomName: String?
	let block: String?
	let floor: Int?
	let name: String?
	let hostname: String?
	let serial: String?
	let macs: [String]?
	let agentVersion: String?
	let osPrettyName: String?
	let etapVersion: String?
	let kernel: String?
	let displayServer: String?
	let capabilities: [String]?
	let status: String?
	let lastSeenAt: String?
	let lastIp: String?
	let bootTime: String?
	let telemetry: Telemetry?
	let hardware: Hardware?
	let upgradableCount: Int?
	let eta: EtaView?
	let notes: String?
	let enrolledAt: String?
	let revokedAt: String?

	var online: Bool { status == "online" }
	var displayName: String { name ?? hostname ?? "Tahta" }
	var place: String { [block, roomName].compactMap { $0 }.joined(separator: " · ") }
}

struct MetricPoint: Codable, Identifiable {
	let ts: String
	let cpuPct: Double?
	let memPct: Double?
	let diskPct: Double?
	let tempC: Double?
	var id: String { ts }
}

struct CommandRow: Codable, Identifiable {
	let id: String
	let jobId: String?
	let deviceId: String?
	let deviceName: String?
	let schoolName: String?
	let kind: String?
	let status: String?
	let progress: Int?
	let progressMessage: String?
	let result: JSONValue?
	let output: String?
	let error: String?
	let createdAt: String?
	let finishedAt: String?
}

struct EventRow: Codable, Identifiable {
	let id: Int
	let ts: String?
	let kind: String?
	let message: String?
}

struct PackageRow: Codable, Identifiable {
	let name: String
	let version: String?
	var id: String { name }
}

struct UpgradableRow: Codable, Identifiable {
	let name: String
	let current: String?
	let candidate: String?
	var id: String { name }
}

struct LatestScreenshot: Codable {
	let commandId: String?
	let finishedAt: String?
}

struct DeviceCan: Codable {
	let command: Bool?
	let remote: Bool?
	let terminal: Bool?
	let manage: Bool?
	let ackAlerts: Bool?
}

struct DeviceCounts: Codable {
	let openAlerts: Int?
	let pendingCommands: Int?
}

struct DeviceDetail: Codable {
	let device: DeviceFull?
	let groups: [GroupRow]?
	let counts: DeviceCounts?
	let metrics: [MetricPoint]?
	let alerts: [AlertRow]?
	let commands: [CommandRow]?
	let events: [EventRow]?
	let packages: [PackageRow]?
	let upgradable: [UpgradableRow]?
	let latestScreenshot: LatestScreenshot?
	let can: DeviceCan?
	let options: DeviceOptions?
}

struct RuleRow: Codable, Identifiable {
	let id: String
	let name: String
}

struct AlertsResponse: Codable {
	let items: [AlertRow]?
	let total: Int?
	let page: Int?
	let pageSize: Int?
	let counts: AlertCounts?
	let rules: [RuleRow]?
}

struct ActionCount: Codable {
	let count: Int?
}

struct CommandOptions: Codable {
	let kinds: [String]?
	let scripts: [ScriptOption]?
	let releases: [ReleaseOption]?
	let maxFileBytes: Int?
}

struct UploadedFile: Codable {
	let id: String
	let fileName: String?
}

struct ScriptOption: Codable, Identifiable {
	let id: String
	let name: String?
	let version: Int?
}

struct ReleaseOption: Codable, Identifiable {
	let version: String
	let channel: String?
	var id: String { version }
}

struct RemoteTicket: Codable {
	let sessionId: String?
	let viewOnly: Bool?
	let url: String?
	let webUrl: String?
}

struct AutomationTarget: Codable {
	let schoolIds: [String]?
	let groupIds: [String]?
	let deviceIds: [String]?
}

struct AutomationRow: Codable, Identifiable {
	let id: String
	let name: String
	let kind: String?
	let args: JSONValue?
	let target: AutomationTarget?
	let targetKind: String?
	let targetName: String?
	let frequency: String?
	let time: String?
	let weekday: Int?
	let dayOfMonth: Int?
	let timezone: String?
	let enabled: Bool?
	let nextRunAt: String?
	let lastRunAt: String?
	let lastJobId: String?
	let lastError: String?
	let manageable: Bool?
}

struct ScheduleRow: Codable, Identifiable {
	let id: String
	let name: String
	let tier: String?
	let schoolId: String?
	let groupId: String?
	let targetName: String?
	let schedule: PowerSchedule?
	let enabled: Bool?
	let createdAt: String?
	let manageable: Bool?
	/// Name of the newer schedule that applies instead of this one, if any.
	let shadowedBy: String?
}

struct RoomRow: Codable, Identifiable {
	let id: String
	let schoolId: String?
	let name: String
	let block: String?
	let floor: Int?
}

struct GroupFull: Codable, Identifiable {
	let id: String
	let name: String
	let color: String?
	let schoolId: String?
}

struct SchoolRow: Codable, Identifiable {
	let id: String
	let name: String
	let code: String?
	let city: String?
	let district: String?
	let address: String?
	let contactName: String?
	let contactPhone: String?
	let devices: Int?
	let online: Int?
	/// Every board row, including revoked ones: a school with any cannot be deleted.
	let deviceRows: Int?
	let rooms: [RoomRow]?
	let groups: [GroupFull]?
}

struct SchoolsResponse: Codable {
	let schools: [SchoolRow]?
	let canCreate: Bool?
}

struct ScriptRow: Codable, Identifiable {
	let id: String
	let schoolId: String?
	let schoolName: String?
	let name: String
	let description: String?
	let interpreter: String?
	let version: Int?
	let timeoutSec: Int?
	let updatedAt: String?
	let updatedBy: String?
	let lines: Int?
	let sha256: String?
	let signed: Bool?
	let canEdit: Bool?
}

struct ScriptDetail: Codable {
	let id: String
	let schoolId: String?
	let schoolName: String?
	let name: String
	let description: String?
	let interpreter: String?
	let body: String?
	let sha256: String?
	let version: Int?
	let timeoutSec: Int?
	let updatedAt: String?
	let updatedByName: String?
	let signed: Bool?
	let canEdit: Bool?
}

struct AuditRow: Codable, Identifiable {
	let id: Int
	let ts: String?
	let userEmail: String?
	let action: String?
	let targetType: String?
	let targetId: String?
	let ip: String?
}

struct AuditStrip: Codable {
	let total: Int?
	let last24h: Int?
	let actors: Int?
}

struct AuditUser: Codable, Identifiable {
	let id: String
	let name: String?
	let email: String?
}

struct AuditOptions: Codable {
	let users: [AuditUser]?
	let actions: [String]?
	let targetTypes: [String]?
}

struct AuditResponse: Codable {
	let items: [AuditRow]?
	let total: Int?
	let page: Int?
	let pageSize: Int?
	let strip: AuditStrip?
	let options: AuditOptions?
}

struct JobStrip: Codable {
	let running: Int?
	let failures: Int?
	let completed: Int?
	let waiting: Int?
}

struct JobsResponse: Codable {
	let items: [JobRow]?
	let total: Int?
	let strip: JobStrip?
	let kinds: [String]?
	let page: Int?
	let pageSize: Int?
}

struct JobDetailResponse: Codable {
	let job: JobRow?
	let commands: [CommandRow]?
}

struct CommandTarget: Codable {
	let deviceIds: [String]
}

struct CommandRequest: Codable {
	let kind: String
	let args: [String: JSONValue]
	let target: CommandTarget
	let name: String?
}

struct CommandResponse: Codable {
	let jobId: String?
	let commandIds: [String]?
	let count: Int?
}

/// Minimal JSON value for command arguments (title/body/duration…).
enum JSONValue: Codable {
	case string(String)
	case number(Double)
	case bool(Bool)
	case array([JSONValue])
	case object([String: JSONValue])
	case null

	init(from decoder: Decoder) throws {
		let c = try decoder.singleValueContainer()
		if c.decodeNil() { self = .null; return }
		if let v = try? c.decode(String.self) { self = .string(v); return }
		if let v = try? c.decode(Bool.self) { self = .bool(v); return }
		if let v = try? c.decode(Double.self) { self = .number(v); return }
		if let v = try? c.decode([JSONValue].self) { self = .array(v); return }
		self = .object(try c.decode([String: JSONValue].self))
	}

	func encode(to encoder: Encoder) throws {
		var c = encoder.singleValueContainer()
		switch self {
		case .string(let v): try c.encode(v)
		case .number(let v): try c.encode(v)
		case .bool(let v): try c.encode(v)
		case .array(let v): try c.encode(v)
		case .object(let v): try c.encode(v)
		case .null: try c.encodeNil()
		}
	}

	var string: String? { if case .string(let v) = self { return v }; return nil }
	var int: Int? { if case .number(let v) = self { return Int(v) }; return nil }
	var bool: Bool? { if case .bool(let v) = self { return v }; return nil }
	var objects: [JSONValue]? { if case .array(let v) = self { return v }; return nil }
	var dictionary: [String: JSONValue]? { if case .object(let v) = self { return v }; return nil }
}
