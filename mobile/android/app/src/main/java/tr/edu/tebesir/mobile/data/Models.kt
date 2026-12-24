package tr.edu.tebesir.mobile.data

import androidx.compose.foundation.lazy.items
import androidx.compose.ui.input.key.key
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement

@Serializable
data class User(
	val id: String = "",
	val name: String = "",
	val email: String = "",
	val role: String = "viewer",
	val locale: String = "tr"
)

@Serializable
data class School(
	val id: String = "",
	val name: String = "",
	val city: String? = null
)

@Serializable
data class LoginResponse(val token: String? = null, val user: User? = null)

@Serializable
data class Me(
	val user: User = User(),
	val permissions: List<String> = emptyList(),
	val schools: List<School> = emptyList(),
	val canManageGlobal: Boolean = false,
	val webOrigin: String = "",
	val gateway: String = "",
	/** Short id of the key that signs scripts, as shown on the web's script page. */
	val scriptKey: String? = null
) {
	fun can(action: String) = permissions.contains(action)
}

@Serializable
data class Telemetry(
	val cpuPct: Double? = null,
	val memPct: Double? = null,
	val diskPct: Double? = null,
	val tempC: Double? = null,
	val activeUser: String? = null,
	val load1: Double? = null,
	val memUsedMb: Double? = null,
	val memTotalMb: Double? = null,
	val diskUsedGb: Double? = null,
	val diskTotalGb: Double? = null,
	val uptimeSec: Double? = null,
	val volumePct: Double? = null
)

@Serializable
data class Hardware(
	val vendor: String? = null,
	val model: String? = null,
	val serial: String? = null,
	val cpuModel: String? = null,
	val cpuCores: Int? = null,
	val memTotalMb: Double? = null,
	val diskTotalGb: Double? = null,
	val resolution: String? = null
)

@Serializable
data class DeviceSummary(
	val id: String = "",
	val schoolId: String = "",
	val schoolName: String = "",
	val roomName: String? = null,
	val block: String? = null,
	val floor: Int? = null,
	val name: String = "",
	val hostname: String = "",
	val status: String = "offline",
	val lastSeenAt: String? = null,
	val etapVersion: String? = null,
	val agentVersion: String? = null,
	val upgradableCount: Int = 0,
	val telemetry: Telemetry? = null,
	val openAlerts: Int = 0
) {
	val online: Boolean get() = status == "online"
	val place: String get() = listOfNotNull(block, roomName).joinToString(" · ")
}

@Serializable
data class OverviewCounts(
	val devices: Int = 0,
	val online: Int = 0,
	val offline: Int = 0,
	val offlineLong: Int = 0,
	val pendingUpdates: Int = 0,
	val pendingPackages: Int = 0,
	val openAlerts: Int = 0,
	val failedCommands: Int = 0,
	val expiredCommands: Int = 0
)

@Serializable
data class AlertCounts(
	val open: Int = 0,
	val critical: Int = 0,
	val warning: Int = 0,
	val info: Int = 0,
	val acknowledged: Int = 0,
	val resolved: Int = 0
)

@Serializable
data class HealthRow(
	val schoolId: String = "",
	val schoolName: String = "",
	val total: Int = 0,
	val online: Int = 0,
	val alerts: Int = 0
)

@Serializable
data class VersionCount(val version: String? = null, val count: Int = 0)

@Serializable
data class Versions(
	val etap: List<VersionCount> = emptyList(),
	val agent: List<VersionCount> = emptyList()
)

@Serializable
data class AlertRow(
	val id: String = "",
	val ruleId: String = "",
	val ruleName: String = "",
	val severity: String = "info",
	val message: String = "",
	val status: String = "open",
	val openedAt: String? = null,
	val acknowledgedAt: String? = null,
	val acknowledgedBy: String? = null,
	val resolvedAt: String? = null,
	val schoolId: String? = null,
	val deviceId: String = "",
	val deviceName: String = "",
	val schoolName: String = "",
	val roomName: String? = null
)

@Serializable
data class JobRow(
	val id: String = "",
	val name: String = "",
	val kind: String = "",
	val createdAt: String? = null,
	val createdBy: String? = null,
	val total: Int = 0,
	val succeeded: Int = 0,
	val failed: Int = 0,
	val cancelled: Int = 0,
	val pending: Int = 0,
	/** Only on the job page: what the command was sent with. */
	val summary: List<JobArg> = emptyList()
)

@Serializable
data class JobArg(val key: String = "", val value: String = "")

@Serializable
data class Overview(
	val counts: OverviewCounts = OverviewCounts(),
	val alertCounts: AlertCounts = AlertCounts(),
	val attention: List<DeviceSummary> = emptyList(),
	val health: List<HealthRow> = emptyList(),
	val versions: Versions = Versions(),
	val recentAlerts: List<AlertRow> = emptyList(),
	val recentJobs: List<JobRow> = emptyList(),
	/** Fleet averages of the last 6 hours in 15-minute steps. */
	val trend: List<MetricPoint> = emptyList()
)

@Serializable
data class FleetCounts(
	val total: Int = 0,
	val online: Int = 0,
	val offline: Int = 0,
	val inUse: Int = 0,
	val updates: Int = 0,
	val pendingUpdates: Int = 0,
	val diskHigh: Int = 0,
	val openAlerts: Int = 0
)

@Serializable
data class DevicesResponse(
	val items: List<DeviceSummary> = emptyList(),
	val total: Int = 0,
	// Counts for the whole filtered set; items only holds one page.
	val counts: FleetCounts? = null,
	val page: Int = 1,
	val pageSize: Int = 40
)

@Serializable
data class GroupRow(val id: String = "", val name: String = "")

/** The board's ETA Kayıt (MEB registry) entry, checked against its school and room. */
@Serializable
data class EtaView(
	val registered: Boolean = false,
	val schoolCode: String? = null,
	val schoolName: String? = null,
	val cityName: String? = null,
	val townName: String? = null,
	val unitName: String? = null,
	val mac: String? = null,
	val checkedAt: Double? = null,
	val schoolMatches: Boolean = false,
	val inRoom: Boolean = false,
	val applicable: Boolean = false
)

@Serializable
data class DeviceFull(
	val id: String = "",
	val schoolId: String = "",
	val schoolName: String = "",
	val roomId: String? = null,
	val roomName: String? = null,
	val block: String? = null,
	val floor: Int? = null,
	val name: String = "",
	val hostname: String = "",
	val serial: String = "",
	val macs: List<String> = emptyList(),
	val agentVersion: String? = null,
	val osPrettyName: String? = null,
	val etapVersion: String? = null,
	val kernel: String? = null,
	val displayServer: String? = null,
	val capabilities: List<String> = emptyList(),
	val status: String = "offline",
	val lastSeenAt: String? = null,
	val lastIp: String? = null,
	val bootTime: String? = null,
	val hardware: Hardware? = null,
	val telemetry: Telemetry? = null,
	val upgradableCount: Int = 0,
	val eta: EtaView? = null,
	val notes: String? = null,
	val enrolledAt: String? = null,
	val revokedAt: String? = null
) {
	val online: Boolean get() = status == "online"
	val place: String get() = listOfNotNull(block, roomName).joinToString(" · ")
}

@Serializable
data class MetricPoint(
	val ts: String = "",
	val cpuPct: Double? = null,
	val memPct: Double? = null,
	val diskPct: Double? = null,
	val tempC: Double? = null
)

@Serializable
data class CommandRow(
	val id: String = "",
	val jobId: String? = null,
	val deviceId: String? = null,
	val deviceName: String? = null,
	val schoolName: String? = null,
	val kind: String = "",
	val status: String = "queued",
	val progress: Int? = null,
	val progressMessage: String? = null,
	val result: JsonElement? = null,
	val output: String? = null,
	val error: String? = null,
	val createdAt: String? = null,
	val finishedAt: String? = null
)

@Serializable
data class EventRow(
	val id: Long = 0,
	val ts: String = "",
	val kind: String = "",
	val message: String = ""
)

@Serializable
data class PackageRow(val name: String = "", val version: String = "")

@Serializable
data class UpgradableRow(
	val name: String = "",
	val current: String = "",
	val candidate: String = ""
)

@Serializable
data class LatestScreenshot(
	val commandId: String = "",
	val finishedAt: String? = null
)

@Serializable
data class DeviceCounts(val openAlerts: Int = 0, val pendingCommands: Int = 0)

@Serializable
data class Can(
	val command: Boolean = false,
	val remote: Boolean = false,
	val terminal: Boolean = false,
	val manage: Boolean = false,
	val ackAlerts: Boolean = false
)

@Serializable
data class DeviceDetail(
	val device: DeviceFull = DeviceFull(),
	val groups: List<GroupRow> = emptyList(),
	val counts: DeviceCounts = DeviceCounts(),
	val metrics: List<MetricPoint> = emptyList(),
	val alerts: List<AlertRow> = emptyList(),
	val commands: List<CommandRow> = emptyList(),
	val events: List<EventRow> = emptyList(),
	val packages: List<PackageRow> = emptyList(),
	val upgradable: List<UpgradableRow> = emptyList(),
	val latestScreenshot: LatestScreenshot? = null,
	val can: Can = Can(),
	val options: DeviceOptions = DeviceOptions()
)

@Serializable
data class RuleRow(val id: String = "", val name: String = "")

@Serializable
data class AlertsResponse(
	val items: List<AlertRow> = emptyList(),
	val total: Int = 0,
	val page: Int = 1,
	val pageSize: Int = 40,
	val counts: AlertCounts = AlertCounts(),
	val rules: List<RuleRow> = emptyList()
)

@Serializable
data class ActionCount(val count: Int = 0)

@Serializable
data class CommandOptions(
	val kinds: List<String> = emptyList(),
	val scripts: List<ScriptOption> = emptyList(),
	val releases: List<ReleaseOption> = emptyList(),
	val maxFileBytes: Long = 95L * 1024 * 1024
)

@Serializable
data class UploadedFile(val id: String = "", val fileName: String = "")

@Serializable
data class IdResponse(val id: String? = null)

/** Changing the password ends every session, so this device gets a new one. */
@Serializable
data class PasswordResponse(val token: String? = null)

@Serializable
data class ScriptOption(val id: String = "", val name: String = "", val version: Int = 1)

@Serializable
data class ReleaseOption(val version: String = "", val channel: String = "")

@Serializable
data class RemoteTicket(
	val sessionId: String = "",
	val viewOnly: Boolean = false,
	val url: String = "",
	val webUrl: String = ""
)

@Serializable
data class AutomationTarget(
	val schoolIds: List<String> = emptyList(),
	val groupIds: List<String> = emptyList(),
	val deviceIds: List<String> = emptyList()
)

@Serializable
data class AutomationRow(
	val id: String = "",
	val name: String = "",
	val kind: String = "",
	val args: JsonElement? = null,
	val target: AutomationTarget? = null,
	val targetKind: String = "all",
	val targetName: String? = null,
	val frequency: String = "daily",
	val time: String = "00:00",
	val weekday: Int? = null,
	val dayOfMonth: Int? = null,
	val timezone: String = "Europe/Istanbul",
	val enabled: Boolean = false,
	val nextRunAt: String? = null,
	val lastRunAt: String? = null,
	val lastJobId: String? = null,
	val lastError: String? = null,
	val manageable: Boolean = false
)

@Serializable
data class ScheduleRow(
	val id: String = "",
	val name: String = "",
	val tier: String = "global",
	val schoolId: String? = null,
	val groupId: String? = null,
	val targetName: String? = null,
	val schedule: PowerSchedule? = null,
	val enabled: Boolean = false,
	val createdAt: String? = null,
	val manageable: Boolean = false,
	/** Name of the newer schedule that applies instead of this one, if any. */
	val shadowedBy: String? = null
)

@Serializable
data class RoomRow(
	val id: String = "",
	val schoolId: String = "",
	val name: String = "",
	val block: String? = null,
	val floor: Int? = null
)

@Serializable
data class GroupFull(
	val id: String = "",
	val name: String = "",
	val color: String? = null,
	val schoolId: String? = null
)

@Serializable
data class SchoolRow(
	val id: String = "",
	val name: String = "",
	val code: String? = null,
	val city: String? = null,
	val district: String? = null,
	val address: String? = null,
	val contactName: String? = null,
	val contactPhone: String? = null,
	val devices: Int = 0,
	val online: Int = 0,
	/** Every board row, including revoked ones: a school with any cannot be deleted. */
	val deviceRows: Int = 0,
	val rooms: List<RoomRow> = emptyList(),
	val groups: List<GroupFull> = emptyList()
)

@Serializable
data class SchoolsResponse(val schools: List<SchoolRow> = emptyList(), val canCreate: Boolean = false)

@Serializable
data class ScriptRow(
	val id: String = "",
	val schoolId: String? = null,
	val schoolName: String? = null,
	val name: String = "",
	val description: String? = null,
	val interpreter: String = "bash",
	val version: Int = 1,
	val timeoutSec: Int = 300,
	val updatedAt: String? = null,
	val updatedBy: String? = null,
	val lines: Int = 0,
	val sha256: String? = null,
	val signed: Boolean = false,
	val canEdit: Boolean = true
)

@Serializable
data class ScriptDetail(
	val id: String = "",
	val schoolId: String? = null,
	val schoolName: String? = null,
	val name: String = "",
	val description: String? = null,
	val interpreter: String = "bash",
	val body: String = "",
	val sha256: String? = null,
	val version: Int = 1,
	val timeoutSec: Int = 300,
	val updatedAt: String? = null,
	val updatedByName: String? = null,
	val signed: Boolean = false,
	val canEdit: Boolean = true
)

@Serializable
data class AuditRow(
	val id: Long = 0,
	val ts: String = "",
	val userEmail: String? = null,
	val action: String = "",
	val targetType: String? = null,
	val targetId: String? = null,
	val ip: String? = null
)

@Serializable
data class AuditStrip(val total: Int = 0, val last24h: Int = 0, val actors: Int = 0)

@Serializable
data class AuditUser(val id: String = "", val name: String = "", val email: String = "")

@Serializable
data class AuditOptions(
	val users: List<AuditUser> = emptyList(),
	val actions: List<String> = emptyList(),
	val targetTypes: List<String> = emptyList()
)

@Serializable
data class AuditResponse(
	val items: List<AuditRow> = emptyList(),
	val total: Int = 0,
	val page: Int = 1,
	val pageSize: Int = 40,
	val strip: AuditStrip = AuditStrip(),
	val options: AuditOptions = AuditOptions()
)

@Serializable
data class JobStrip(val running: Int = 0, val failures: Int = 0, val completed: Int = 0, val waiting: Int = 0)

@Serializable
data class JobsResponse(
	val items: List<JobRow> = emptyList(),
	val total: Int = 0,
	val strip: JobStrip = JobStrip(),
	val kinds: List<String> = emptyList(),
	val page: Int = 1,
	val pageSize: Int = 40
)

@Serializable
data class JobDetailResponse(
	val job: JobRow = JobRow(),
	val commands: List<CommandRow> = emptyList()
)

@Serializable
data class CommandResponse(
	val jobId: String? = null,
	val commandIds: List<String> = emptyList(),
	val count: Int = 0
)
