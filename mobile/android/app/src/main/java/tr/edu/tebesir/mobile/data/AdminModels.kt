package tr.edu.tebesir.mobile.data

import kotlin.math.max
import kotlin.math.min
import kotlinx.serialization.Serializable
import okio.source

// ---------------------------------------------------------------------------
// Device detail extras
// ---------------------------------------------------------------------------

@Serializable
data class DeviceOptions(
	val rooms: List<RoomRow> = emptyList(),
	val groups: List<GroupRow> = emptyList()
)

// ---------------------------------------------------------------------------
// Schools
// ---------------------------------------------------------------------------

@Serializable
data class SchoolGroup(
	val id: String = "",
	val name: String = "",
	val color: String? = null,
	val schoolId: String? = null,
	val members: List<String> = emptyList()
)

@Serializable
data class SchoolBoard(
	val id: String = "",
	val name: String = "",
	val hostname: String? = null,
	val status: String = "offline",
	val roomId: String? = null,
	val roomName: String? = null,
	val etapVersion: String? = null
) {
	val online: Boolean get() = status == "online"
}

@Serializable
data class SchoolDetail(
	val school: SchoolRow = SchoolRow(),
	val rooms: List<RoomRow> = emptyList(),
	val groups: List<SchoolGroup> = emptyList(),
	val boards: List<SchoolBoard> = emptyList(),
	val canManage: Boolean = false,
	val canDelete: Boolean = false
)

// ---------------------------------------------------------------------------
// Alert rules and channels
// ---------------------------------------------------------------------------

@Serializable
data class AlertRuleRow(
	val id: String = "",
	val name: String = "",
	val kind: String = "",
	val threshold: Double = 0.0,
	val durationMin: Int = 0,
	val severity: String = "warning",
	val schoolId: String? = null,
	val schoolName: String? = null,
	val channelIds: List<String> = emptyList(),
	val enabled: Boolean = false,
	val createdAt: String? = null,
	val openCount: Int = 0,
	val manageable: Boolean = false
)

@Serializable
data class ChannelConfig(
	val to: List<String> = emptyList(),
	val chatId: String? = null,
	val url: String? = null
)

@Serializable
data class AlertKindMeta(
	val unit: String? = null,
	val usesDuration: Boolean = false,
	val min: Double? = null,
	val max: Double? = null,
	val defaultThreshold: Double? = null,
	val defaultDuration: Int? = null
)

/** Which notification channels the server is set up for. */
@Serializable
data class NotifyCapabilities(val smtp: Boolean = false, val telegram: Boolean = false)

@Serializable
data class ChannelRow(
	val id: String = "",
	val name: String = "",
	val kind: String = "",
	val enabled: Boolean = false,
	val config: ChannelConfig? = null,
	val manageable: Boolean = false,
	val usedBy: List<String> = emptyList()
)

@Serializable
data class AlertMeta(
	val rules: List<AlertRuleRow> = emptyList(),
	val channels: List<ChannelRow> = emptyList(),
	val kinds: List<String> = emptyList(),
	val kindMeta: Map<String, AlertKindMeta> = emptyMap(),
	val capabilities: NotifyCapabilities = NotifyCapabilities(),
	val canManageGlobal: Boolean = false,
	val schools: List<School> = emptyList()
)

// ---------------------------------------------------------------------------
// Enrollment
// ---------------------------------------------------------------------------

@Serializable
data class EnrollmentTokenRow(
	val id: String = "",
	val label: String = "",
	val schoolId: String = "",
	val schoolName: String = "",
	val roomName: String? = null,
	val uses: Int = 0,
	val maxUses: Int = 0,
	val expiresAt: String? = null,
	val createdAt: String? = null,
	val createdBy: String? = null
)

/** A board that enrolled with one of the live tokens. */
@Serializable
data class TokenBoard(
	val id: String = "",
	val tokenId: String? = null,
	val name: String = "",
	val hostname: String? = null,
	val status: String = "offline",
	val roomName: String? = null,
	val enrolledAt: String? = null
)

@Serializable
data class RecentEnrollment(
	val id: String = "",
	val name: String = "",
	val hostname: String? = null,
	val serial: String? = null,
	val status: String = "offline",
	val agentVersion: String? = null,
	val enrolledAt: String? = null,
	val schoolName: String = "",
	val roomName: String? = null
)

@Serializable
data class EnrollmentResponse(
	val rooms: List<RoomRow> = emptyList(),
	val tokens: List<EnrollmentTokenRow> = emptyList(),
	val recent: List<RecentEnrollment> = emptyList(),
	val boards: List<TokenBoard> = emptyList(),
	val enrolledWeek: Int = 0,
	val latestRelease: String? = null,
	val canManageReleases: Boolean = false,
	val schools: List<School> = emptyList()
)

@Serializable
data class CreatedEnrollment(
	val id: String = "",
	val label: String = "",
	val token: String = "",
	val command: String = "",
	val script: String = "",
	val maxUses: Int = 1,
	val expiresAt: String? = null
)

// ---------------------------------------------------------------------------
// Settings / users / agent / releases
// ---------------------------------------------------------------------------

@Serializable
data class ProfileRow(
	val id: String = "",
	val name: String = "",
	val email: String = "",
	val locale: String = "tr",
	val role: String = "viewer"
)

@Serializable
data class UserSchoolRef(val id: String = "", val name: String = "")

@Serializable
data class AdminUserRow(
	val id: String = "",
	val name: String = "",
	val email: String = "",
	val role: String = "viewer",
	val locale: String? = null,
	val createdAt: String? = null,
	val schools: List<UserSchoolRef> = emptyList(),
	val activeSessions: Int = 0,
	val lastSeenAt: String? = null
)

@Serializable
data class AgentSettings(
	val heartbeatSec: Int = 30,
	val telemetrySec: Int = 60,
	val inventorySec: Int = 21600,
	val remoteConsentRequired: Boolean = false
)

@Serializable
data class ReleaseRow(
	val version: String = "",
	val channel: String = "stable",
	val notes: String? = null,
	val uploadedAt: String? = null,
	val source: String? = null,
	/** Boards running this version. */
	val boards: Int = 0
)

@Serializable
data class SettingsResponse(
	val profile: ProfileRow = ProfileRow(),
	val admin: Boolean = false,
	val users: List<AdminUserRow>? = null,
	val agent: AgentSettings? = null,
	val releases: List<ReleaseRow>? = null,
	val signingFingerprint: String? = null,
	val schools: List<School> = emptyList(),
	val canManageReleases: Boolean = false
)


// ---------------------------------------------------------------------------
// Software
// ---------------------------------------------------------------------------

@Serializable
data class SoftwareStrip(
	val total: Int = 0,
	val pending: Int = 0,
	val upgradablePackages: Int = 0,
	val belowTarget: Int = 0,
	val nonCompliant: Int = 0,
	val packages: Int = 0,
	val policies: Int = 0
)

@Serializable
data class PolicySummary(
	val boards: Int = 0,
	val compliant: Int = 0,
	val missingRequired: Int = 0,
	val forbiddenPresent: Int = 0,
	val belowTarget: Int = 0,
	val etapUnknown: Int = 0
)

@Serializable
data class SoftwarePolicy(
	val id: String = "",
	val name: String = "",
	val schoolId: String? = null,
	val schoolName: String? = null,
	val groupId: String? = null,
	val groupName: String? = null,
	val required: List<String> = emptyList(),
	val forbidden: List<String> = emptyList(),
	val targetEtapVersion: String? = null,
	val enabled: Boolean = false,
	val createdAt: String? = null,
	val manageable: Boolean = false,
	val summary: PolicySummary? = null
)

@Serializable
data class SoftwareUpdateBoard(
	val id: String = "",
	val name: String = "",
	val schoolName: String = "",
	val roomName: String? = null,
	val status: String = "offline",
	val pending: Int = 0
)

@Serializable
data class SoftwareVersionRow(
	val schoolName: String = "",
	val version: String? = null,
	val agentVersion: String? = null,
	val boards: Int = 0
)

@Serializable
data class SoftwarePackageRow(
	val name: String = "",
	val boards: Int = 0,
	val versions: Int = 0
)

@Serializable
data class SoftwareGroup(
	val id: String = "",
	val name: String = "",
	val schoolId: String? = null,
	val schoolName: String? = null
)

@Serializable
data class SoftwareDetail(
	val tab: String = "updates",
	val strip: SoftwareStrip = SoftwareStrip(),
	val policies: List<SoftwarePolicy> = emptyList(),
	val updates: List<SoftwareUpdateBoard>? = null,
	val versions: List<SoftwareVersionRow>? = null,
	val inventory: List<SoftwarePackageRow>? = null,
	val groups: List<SoftwareGroup> = emptyList(),
	val schools: List<School> = emptyList(),
	val canCreateGlobal: Boolean = false,
	val canManage: Boolean = false
)

// ---------------------------------------------------------------------------
// Automation & schedules
// ---------------------------------------------------------------------------

@Serializable
data class TargetSchool(val id: String = "", val name: String = "")

@Serializable
data class TargetGroup(
	val id: String = "",
	val name: String = "",
	val schoolId: String? = null,
	val schoolName: String? = null
)

@Serializable
data class AutomationOptions(
	val schools: List<TargetSchool> = emptyList(),
	val groups: List<TargetGroup> = emptyList(),
	val scripts: List<ScriptOption> = emptyList(),
	val releases: List<ReleaseOption> = emptyList(),
	val kinds: List<String> = emptyList(),
	val canManageGlobal: Boolean = false
)

@Serializable
data class ScheduleBoard(
	val id: String = "",
	val name: String = "",
	val schoolName: String = "",
	val roomName: String? = null
)

@Serializable
data class ScheduleOptions(
	val groups: List<TargetGroup> = emptyList(),
	val boards: List<ScheduleBoard> = emptyList(),
	val schools: List<TargetSchool> = emptyList(),
	val manageableSchoolIds: List<String> = emptyList(),
	val canManageGlobal: Boolean = false
)

@Serializable
data class ScheduleWinner(
	val id: String = "",
	val name: String = "",
	val tier: String = "global",
	val schedule: PowerSchedule? = null
)

@Serializable
data class EffectiveSchedule(
	val device: ScheduleBoard = ScheduleBoard(),
	val groups: List<GroupRow> = emptyList(),
	val winner: ScheduleWinner? = null,
	val shadowed: List<ScheduleWinner> = emptyList()
)

@Serializable
data class DayPlan(
	val weekday: Int = 1,
	val on: String? = null,
	val off: String? = null
)

@Serializable
data class PowerSchedule(
	val enabled: Boolean = false,
	val timezone: String = "Europe/Istanbul",
	val days: List<DayPlan> = emptyList(),
	val holidays: List<String> = emptyList()
)
