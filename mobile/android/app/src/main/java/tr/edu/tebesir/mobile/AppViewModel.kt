package tr.edu.tebesir.mobile

import android.app.Application
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.Response
import okhttp3.sse.EventSource
import okhttp3.sse.EventSourceListener
import tr.edu.tebesir.mobile.data.ActionCount
import tr.edu.tebesir.mobile.data.AdminUserRow
import tr.edu.tebesir.mobile.data.AgentSettings
import tr.edu.tebesir.mobile.data.AlertMeta
import tr.edu.tebesir.mobile.data.AlertsResponse
import tr.edu.tebesir.mobile.data.Api
import tr.edu.tebesir.mobile.data.ApiException
import tr.edu.tebesir.mobile.data.AuditResponse
import tr.edu.tebesir.mobile.data.AutomationOptions
import tr.edu.tebesir.mobile.data.AutomationRow
import tr.edu.tebesir.mobile.data.CreatedEnrollment
import tr.edu.tebesir.mobile.data.EffectiveSchedule
import tr.edu.tebesir.mobile.data.EnrollmentResponse
import tr.edu.tebesir.mobile.data.PolicyRow
import tr.edu.tebesir.mobile.data.PowerSchedule
import tr.edu.tebesir.mobile.data.ProfileRow
import tr.edu.tebesir.mobile.data.ScheduleOptions
import tr.edu.tebesir.mobile.data.SchoolDetail
import tr.edu.tebesir.mobile.data.SettingsResponse
import tr.edu.tebesir.mobile.data.SoftwareDetail
import tr.edu.tebesir.mobile.data.UserSchoolRef
import tr.edu.tebesir.mobile.data.CommandOptions
import tr.edu.tebesir.mobile.data.CommandRequest
import tr.edu.tebesir.mobile.data.CommandResponse
import tr.edu.tebesir.mobile.data.DevicesResponse
import tr.edu.tebesir.mobile.data.DeviceDetail
import tr.edu.tebesir.mobile.data.JobDetailResponse
import tr.edu.tebesir.mobile.data.JobsResponse
import tr.edu.tebesir.mobile.data.Me
import tr.edu.tebesir.mobile.data.RemoteTicket
import tr.edu.tebesir.mobile.data.ScheduleRow
import tr.edu.tebesir.mobile.data.SchoolsResponse
import tr.edu.tebesir.mobile.data.ScriptDetail
import tr.edu.tebesir.mobile.data.ScriptRow
import tr.edu.tebesir.mobile.data.SoftwareResponse
import tr.edu.tebesir.mobile.data.TokenStore
import tr.edu.tebesir.mobile.data.UserRow
import tr.edu.tebesir.mobile.data.Overview
import java.net.URLEncoder

class AppViewModel(app: Application) : AndroidViewModel(app) {
	private val store = TokenStore(app)
	private val api = Api { token }

	var token by mutableStateOf(store.token)
		private set
	var me by mutableStateOf<Me?>(null)
		private set
	var error by mutableStateOf<String?>(null)
		private set

	var overview by mutableStateOf<Overview?>(null)
		private set
	var overviewLoading by mutableStateOf(false)
		private set

	var devices by mutableStateOf(DevicesResponse())
		private set
	var devicesLoading by mutableStateOf(false)
		private set

	var deviceDetail by mutableStateOf<DeviceDetail?>(null)
		private set
	var deviceLoading by mutableStateOf(false)
		private set

	var alerts by mutableStateOf(AlertsResponse())
		private set
	var alertsLoading by mutableStateOf(false)
		private set

	var automations by mutableStateOf<List<AutomationRow>>(emptyList())
		private set
	var schedules by mutableStateOf<List<ScheduleRow>>(emptyList())
		private set
	var automationLoading by mutableStateOf(false)
		private set

	var jobs by mutableStateOf<JobsResponse>(JobsResponse())
		private set
	var jobDetail by mutableStateOf<JobDetailResponse?>(null)
		private set
	var jobsLoading by mutableStateOf(false)
		private set

	var schools by mutableStateOf<SchoolsResponse>(SchoolsResponse())
		private set
	var software by mutableStateOf<SoftwareResponse>(SoftwareResponse())
		private set
	var scripts by mutableStateOf<List<ScriptRow>>(emptyList())
		private set
	var scriptDetail by mutableStateOf<ScriptDetail?>(null)
		private set
	var audit by mutableStateOf<AuditResponse>(AuditResponse())
		private set
	var users by mutableStateOf<List<UserRow>>(emptyList())
		private set
	var moreLoading by mutableStateOf(false)
		private set

	var commandOptions by mutableStateOf<CommandOptions?>(null)
		private set

	var enrollment by mutableStateOf<EnrollmentResponse?>(null)
		private set
	var settings by mutableStateOf<SettingsResponse?>(null)
		private set
	var alertMeta by mutableStateOf<AlertMeta?>(null)
		private set
	var automationOptions by mutableStateOf<AutomationOptions?>(null)
		private set
	var scheduleOptions by mutableStateOf<ScheduleOptions?>(null)
		private set
	var effectiveSchedule by mutableStateOf<EffectiveSchedule?>(null)
		private set
	var softwareDetail by mutableStateOf<SoftwareDetail?>(null)
		private set
	var schoolDetail by mutableStateOf<SchoolDetail?>(null)
		private set

	var busy by mutableStateOf(false)
		private set

	private var currentDeviceId: String? = null
	private var currentRange: String = "6h"
	private var live: EventSource? = null
	private var liveRefresh: Job? = null
	private val json = Json { ignoreUnknownKeys = true }

	init {
		if (token != null) {
			viewModelScope.launch {
				runCatching { api.me() }
					.onSuccess {
						me = it
						loadOverview()
						connectLive()
					}
					.onFailure { fail(it) }
			}
		}
	}

	private fun fail(err: Throwable, quiet: Boolean = false) {
		if (!quiet) {
			error = if (err is ApiException) err.message ?: "İstek başarısız" else "Sunucuya ulaşılamadı"
		}
		// Expired sessions still end, even when the failure came from a background refresh.
		if (err is ApiException && err.code == 401) signOut()
	}

	fun clearError() {
		error = null
	}

	fun reloadMe() {
		if (token == null) return
		viewModelScope.launch {
			error = null
			runCatching { api.me() }
				.onSuccess {
					me = it
					loadOverview()
				}
				.onFailure { fail(it) }
		}
	}

	fun login(email: String, password: String) {
		if (busy) return
		busy = true
		error = null
		viewModelScope.launch {
			try {
				val res = api.login(email.trim(), password)
				val t = res.token
				if (t.isNullOrBlank()) throw ApiException(401, "Giriş başarısız")
				store.token = t
				token = t
				me = api.me()
				loadOverview()
				connectLive()
			} catch (e: Exception) {
				fail(e)
			} finally {
				busy = false
			}
		}
	}

	fun signOut() {
		live?.cancel()
		live = null
		liveRefresh?.cancel()
		store.token = null
		token = null
		me = null
		overview = null
		devices = DevicesResponse()
		deviceDetail = null
		enrollment = null
		settings = null
		alertMeta = null
		automationOptions = null
		scheduleOptions = null
		effectiveSchedule = null
		softwareDetail = null
		schoolDetail = null
		alerts = AlertsResponse()
		automations = emptyList()
		schedules = emptyList()
		jobs = JobsResponse()
		jobDetail = null
		schools = SchoolsResponse()
		software = SoftwareResponse()
		scripts = emptyList()
		scriptDetail = null
		audit = AuditResponse()
		users = emptyList()
	}

	/// [quiet] is used by the live refresh loop: a background failure must not pop a snackbar on
	/// every event. Errors from user-initiated loads still surface.
	fun loadOverview(quiet: Boolean = false) {
		viewModelScope.launch {
			overviewLoading = true
			runCatching { api.get<Overview>("/api/v1/overview") }
				.onSuccess { overview = it }
				.onFailure { fail(it, quiet) }
			overviewLoading = false
		}
	}

	fun loadDevices(query: String = "", status: String = "") {
		viewModelScope.launch {
			devicesLoading = true
			val params = buildList {
				if (query.isNotBlank()) add("q=${URLEncoder.encode(query, "UTF-8")}")
				if (status.isNotBlank()) add("status=$status")
			}
			val path = if (params.isEmpty()) "/api/v1/devices" else "/api/v1/devices?${params.joinToString("&")}"
			runCatching { api.get<DevicesResponse>(path) }
				.onSuccess { devices = it }
				.onFailure { fail(it) }
			devicesLoading = false
		}
	}

	fun loadDevice(id: String, range: String = "6h", quiet: Boolean = false) {
		currentDeviceId = id
		currentRange = range
		viewModelScope.launch {
			deviceLoading = true
			runCatching { api.get<DeviceDetail>("/api/v1/devices/$id?range=$range") }
				.onSuccess { deviceDetail = it }
				.onFailure { fail(it, quiet) }
			deviceLoading = false
		}
	}

	fun loadAlerts(tab: String = "active", severity: String = "", quiet: Boolean = false) {
		viewModelScope.launch {
			alertsLoading = true
			val params = buildList {
				add("tab=$tab")
				if (severity.isNotBlank()) add("severity=$severity")
			}
			runCatching { api.get<AlertsResponse>("/api/v1/alerts?${params.joinToString("&")}") }
				.onSuccess { alerts = it }
				.onFailure { fail(it, quiet) }
			alertsLoading = false
		}
	}

	fun acknowledge(ids: List<String>, done: () -> Unit) {
		viewModelScope.launch {
			busy = true
			try {
				val body = buildJsonObject {
					put("ids", buildJsonArray { ids.forEach { add(it) } })
				}.toString()
				api.post<ActionCount>("/api/v1/alerts/ack", body)
				loadAlerts()
				loadOverview()
				done()
			} catch (e: Exception) {
				fail(e)
			} finally {
				busy = false
			}
		}
	}

	fun deleteAlerts(ids: List<String>, done: () -> Unit) {
		viewModelScope.launch {
			busy = true
			try {
				val body = buildJsonObject {
					put("ids", buildJsonArray { ids.forEach { add(it) } })
				}.toString()
				api.post<ActionCount>("/api/v1/alerts/delete", body)
				loadAlerts()
				loadOverview()
				done()
			} catch (e: Exception) {
				fail(e)
			} finally {
				busy = false
			}
		}
	}

	fun loadAutomation() {
		viewModelScope.launch {
			automationLoading = true
			runCatching {
				val a = api.get<List<AutomationRow>>("/api/v1/automations")
				val s = api.get<List<ScheduleRow>>("/api/v1/schedules")
				a to s
			}.onSuccess { (a, s) ->
				automations = a
				schedules = s
			}.onFailure { fail(it) }
			automationLoading = false
		}
	}

	fun toggleAutomation(id: String, enabled: Boolean) {
		viewModelScope.launch {
			try {
				api.post<JsonElement>("/api/v1/automations/$id/toggle", """{"enabled":$enabled}""")
				loadAutomation()
			} catch (e: Exception) {
				fail(e)
			}
		}
	}

	fun toggleSchedule(id: String, enabled: Boolean) {
		viewModelScope.launch {
			try {
				api.post<JsonElement>("/api/v1/schedules/$id/toggle", """{"enabled":$enabled}""")
				loadAutomation()
			} catch (e: Exception) {
				fail(e)
			}
		}
	}

	fun loadJobs() {
		viewModelScope.launch {
			jobsLoading = true
			runCatching { api.get<JobsResponse>("/api/v1/jobs") }
				.onSuccess { jobs = it }
				.onFailure { fail(it) }
			jobsLoading = false
		}
	}

	fun loadJob(id: String) {
		viewModelScope.launch {
			jobsLoading = true
			runCatching { api.get<JobDetailResponse>("/api/v1/jobs/$id") }
				.onSuccess { jobDetail = it }
				.onFailure { fail(it) }
			jobsLoading = false
		}
	}

	fun loadSchools() {
		viewModelScope.launch {
			runCatching { api.get<SchoolsResponse>("/api/v1/schools") }
				.onSuccess { schools = it }
				.onFailure { fail(it) }
		}
	}

	fun loadMore() {
		viewModelScope.launch {
			moreLoading = true
			runCatching { api.get<SchoolsResponse>("/api/v1/schools") }
				.onSuccess { schools = it }
				.onFailure { fail(it) }
			runCatching { api.get<SoftwareResponse>("/api/v1/software") }
				.onSuccess { software = it }
				.onFailure { fail(it) }
			if (me?.can("manage_scripts") == true || me?.can("manage_software") == true) {
				runCatching { api.get<List<ScriptRow>>("/api/v1/scripts") }
					.onSuccess { scripts = it }
					.onFailure { fail(it) }
			}
			if (me?.can("audit") == true) {
				runCatching { api.get<AuditResponse>("/api/v1/audit") }
					.onSuccess { audit = it }
					.onFailure { fail(it) }
			}
			if (me?.can("manage_users") == true) {
				runCatching { api.get<List<UserRow>>("/api/v1/users") }
					.onSuccess { users = it }
					.onFailure { fail(it) }
			}
			moreLoading = false
		}
	}

	fun loadScript(id: String) {
		viewModelScope.launch {
			runCatching { api.get<ScriptDetail>("/api/v1/scripts/$id") }
				.onSuccess { scriptDetail = it }
				.onFailure { fail(it) }
		}
	}

	fun loadCommandOptions() {
		viewModelScope.launch {
			runCatching { api.get<CommandOptions>("/api/v1/commands/options") }
				.onSuccess { commandOptions = it }
				.onFailure { fail(it) }
		}
	}

	fun sendCommand(
		deviceId: String,
		kind: String,
		args: Map<String, JsonElement> = emptyMap(),
		done: () -> Unit
	) {
		viewModelScope.launch {
			busy = true
			try {
				val body = buildJsonObject {
					put("kind", kind)
					put(
						"args",
						buildJsonObject { args.forEach { (k, v) -> put(k, v) } }
					)
					put(
						"target",
						buildJsonObject {
							put("deviceIds", buildJsonArray { add(deviceId) })
						}
					)
				}.toString()
				api.post<CommandResponse>("/api/v1/commands", body)
				loadDevice(deviceId)
				done()
			} catch (e: Exception) {
				fail(e)
			} finally {
				busy = false
			}
		}
	}

	fun remoteTicket(
		deviceId: String,
		terminal: Boolean,
		viewOnly: Boolean = false,
		scale: String? = null,
		depth: Int? = null,
		cols: Int = 80,
		rows: Int = 24,
		onReady: (RemoteTicket) -> Unit,
		onError: (String) -> Unit = {}
	) {
		viewModelScope.launch {
			busy = true
			try {
				val path = if (terminal) "/api/v1/devices/$deviceId/terminal" else "/api/v1/devices/$deviceId/remote"
				val body = buildJsonObject {
					if (terminal) {
						put("cols", cols)
						put("rows", rows)
					} else {
						put("viewOnly", viewOnly)
						if (!scale.isNullOrBlank()) put("scale", scale)
						if (depth != null) put("depth", depth)
					}
				}.toString()
				onReady(api.post<RemoteTicket>(path, body))
			} catch (e: Exception) {
				fail(e)
				onError(e.message ?: "Bağlantı başlatılamadı")
			} finally {
				busy = false
			}
		}
	}

	// -----------------------------------------------------------------------
	// Live updates (SSE)
	// -----------------------------------------------------------------------

	fun connectLive() {
		if (live != null || token == null) return
		live = api.stream(object : EventSourceListener() {
			override fun onEvent(eventSource: EventSource, id: String?, type: String?, data: String) {
				val deviceId = runCatching {
					json.parseToJsonElement(data).jsonObject["deviceId"]?.jsonPrimitive?.contentOrNull
				}.getOrNull()
				scheduleLiveRefresh(deviceId)
			}

			override fun onFailure(eventSource: EventSource, t: Throwable?, response: Response?) {
				live = null
				if (token != null) {
					viewModelScope.launch {
						delay(5_000)
						if (token != null) connectLive()
					}
				}
			}
		})
	}

	private fun scheduleLiveRefresh(deviceId: String?) {
		// Coalesce a burst without starving the refresh: a busy fleet emits events faster than
		// 900 ms, and cancelling/re-arming on each one meant the screen never refreshed.
		if (liveRefresh?.isActive == true) return
		liveRefresh = viewModelScope.launch {
			delay(900)
			loadOverview(quiet = true)
			if (deviceId != null && deviceId == currentDeviceId)
				loadDevice(deviceId, currentRange, quiet = true)
			if (alerts.items.isNotEmpty()) loadAlerts(quiet = true)
		}
	}

	// -----------------------------------------------------------------------
	// Device actions
	// -----------------------------------------------------------------------

	fun deviceAction(deviceId: String, body: String, done: (() -> Unit)? = null) {
		viewModelScope.launch {
			busy = true
			try {
				api.post<JsonElement>("/api/v1/devices/$deviceId/action", body)
				loadDevice(deviceId, currentRange)
				loadOverview()
				done?.invoke()
			} catch (e: Exception) {
				fail(e)
			} finally {
				busy = false
			}
		}
	}

	fun jobAction(jobId: String, action: String, done: (() -> Unit)? = null) {
		viewModelScope.launch {
			busy = true
			try {
				api.post<JsonElement>("/api/v1/jobs/$jobId/$action", "{}")
				loadJob(jobId)
				done?.invoke()
			} catch (e: Exception) {
				fail(e)
			} finally {
				busy = false
			}
		}
	}

	// -----------------------------------------------------------------------
	// Enrollment
	// -----------------------------------------------------------------------

	fun loadEnrollment() {
		viewModelScope.launch {
			runCatching { api.get<EnrollmentResponse>("/api/v1/enrollment") }
				.onSuccess { enrollment = it }
				.onFailure { fail(it) }
		}
	}

	fun createEnrollment(body: String, done: (CreatedEnrollment) -> Unit) {
		viewModelScope.launch {
			busy = true
			try {
				val created = api.post<CreatedEnrollment>("/api/v1/enrollment", body)
				loadEnrollment()
				done(created)
			} catch (e: Exception) {
				fail(e)
			} finally {
				busy = false
			}
		}
	}

	fun revokeEnrollment(id: String) {
		viewModelScope.launch {
			try {
				api.post<JsonElement>("/api/v1/enrollment/$id/revoke", "{}")
				loadEnrollment()
			} catch (e: Exception) {
				fail(e)
			}
		}
	}

	// -----------------------------------------------------------------------
	// Settings, profile and users
	// -----------------------------------------------------------------------

	fun loadSettings() {
		viewModelScope.launch {
			moreLoading = true
			runCatching { api.get<SettingsResponse>("/api/v1/settings") }
				.onSuccess { settings = it }
				.onFailure { fail(it) }
			moreLoading = false
		}
	}

	fun updateProfile(body: String, done: (() -> Unit)? = null) {
		viewModelScope.launch {
			busy = true
			try {
				api.patch<JsonElement>("/api/v1/settings/profile", body)
				me = api.me()
				loadSettings()
				done?.invoke()
			} catch (e: Exception) {
				fail(e)
			} finally {
				busy = false
			}
		}
	}

	fun changePassword(body: String, done: (() -> Unit)? = null) {
		viewModelScope.launch {
			busy = true
			try {
				api.post<JsonElement>("/api/v1/settings/password", body)
				done?.invoke()
			} catch (e: Exception) {
				fail(e)
			} finally {
				busy = false
			}
		}
	}

	fun saveAgentSettings(body: String) {
		viewModelScope.launch {
			busy = true
			try {
				api.patch<JsonElement>("/api/v1/settings/agent", body)
				loadSettings()
			} catch (e: Exception) {
				fail(e)
			} finally {
				busy = false
			}
		}
	}

	fun createUser(body: String, done: (() -> Unit)? = null) {
		viewModelScope.launch {
			busy = true
			try {
				api.post<JsonElement>("/api/v1/users", body)
				loadSettings()
				done?.invoke()
			} catch (e: Exception) {
				fail(e)
			} finally {
				busy = false
			}
		}
	}

	fun updateUser(id: String, body: String, done: (() -> Unit)? = null) {
		viewModelScope.launch {
			busy = true
			try {
				api.patch<JsonElement>("/api/v1/users/$id", body)
				loadSettings()
				done?.invoke()
			} catch (e: Exception) {
				fail(e)
			} finally {
				busy = false
			}
		}
	}

	fun userAction(id: String, action: String, body: String = "{}", done: (() -> Unit)? = null) {
		viewModelScope.launch {
			busy = true
			try {
				if (action == "delete") {
					api.delete<JsonElement>("/api/v1/users/$id", body)
				} else {
					api.post<JsonElement>("/api/v1/users/$id/$action", body)
				}
				loadSettings()
				done?.invoke()
			} catch (e: Exception) {
				fail(e)
			} finally {
				busy = false
			}
		}
	}

	// -----------------------------------------------------------------------
	// Alert rules / channels
	// -----------------------------------------------------------------------

	fun loadAlertMeta() {
		viewModelScope.launch {
			runCatching { api.get<AlertMeta>("/api/v1/alerts/meta") }
				.onSuccess { alertMeta = it }
				.onFailure { fail(it) }
		}
	}

	fun saveRule(id: String?, body: String, done: (() -> Unit)? = null) {
		viewModelScope.launch {
			busy = true
			try {
				if (id == null) api.post<JsonElement>("/api/v1/alerts/rules", body)
				else api.patch<JsonElement>("/api/v1/alerts/rules/$id", body)
				loadAlertMeta()
				loadAlerts()
				done?.invoke()
			} catch (e: Exception) {
				fail(e)
			} finally {
				busy = false
			}
		}
	}

	fun toggleRule(id: String, enabled: Boolean) {
		viewModelScope.launch {
			try {
				api.post<JsonElement>("/api/v1/alerts/rules/$id/toggle", "{\"enabled\":$enabled}")
				loadAlertMeta()
			} catch (e: Exception) {
				fail(e)
			}
		}
	}

	fun deleteRule(id: String) {
		viewModelScope.launch {
			try {
				api.delete<JsonElement>("/api/v1/alerts/rules/$id")
				loadAlertMeta()
			} catch (e: Exception) {
				fail(e)
			}
		}
	}

	fun saveChannel(id: String?, body: String, done: (() -> Unit)? = null) {
		viewModelScope.launch {
			busy = true
			try {
				if (id == null) api.post<JsonElement>("/api/v1/alerts/channels", body)
				else api.patch<JsonElement>("/api/v1/alerts/channels/$id", body)
				loadAlertMeta()
				done?.invoke()
			} catch (e: Exception) {
				fail(e)
			} finally {
				busy = false
			}
		}
	}

	fun deleteChannel(id: String) {
		viewModelScope.launch {
			try {
				api.delete<JsonElement>("/api/v1/alerts/channels/$id")
				loadAlertMeta()
			} catch (e: Exception) {
				fail(e)
			}
		}
	}

	// -----------------------------------------------------------------------
	// Software
	// -----------------------------------------------------------------------

	fun loadSoftware(tab: String = "updates", query: String = "") {
		viewModelScope.launch {
			moreLoading = true
			val params = buildList {
				add("tab=$tab")
				if (query.isNotBlank()) add("q=${URLEncoder.encode(query, "UTF-8")}")
			}.joinToString("&")
			runCatching { api.get<SoftwareDetail>("/api/v1/software/detail?$params") }
				.onSuccess { softwareDetail = it }
				.onFailure { fail(it) }
			moreLoading = false
		}
	}

	fun savePolicy(id: String?, body: String, done: (() -> Unit)? = null) {
		viewModelScope.launch {
			busy = true
			try {
				if (id == null) api.post<JsonElement>("/api/v1/software/policies", body)
				else api.patch<JsonElement>("/api/v1/software/policies/$id", body)
				loadSoftware("policies")
				done?.invoke()
			} catch (e: Exception) {
				fail(e)
			} finally {
				busy = false
			}
		}
	}

	fun togglePolicy(id: String, enabled: Boolean) {
		viewModelScope.launch {
			try {
				api.post<JsonElement>("/api/v1/software/policies/$id/toggle", "{\"enabled\":$enabled}")
				loadSoftware("policies")
			} catch (e: Exception) {
				fail(e)
			}
		}
	}

	fun deletePolicy(id: String) {
		viewModelScope.launch {
			try {
				api.delete<JsonElement>("/api/v1/software/policies/$id")
				loadSoftware("policies")
			} catch (e: Exception) {
				fail(e)
			}
		}
	}

	// -----------------------------------------------------------------------
	// Scripts
	// -----------------------------------------------------------------------

	fun saveScript(id: String?, body: String, done: (String) -> Unit) {
		viewModelScope.launch {
			busy = true
			try {
				val result = if (id == null) api.post<JsonElement>("/api/v1/scripts", body)
				else api.patch<JsonElement>("/api/v1/scripts/$id", body)
				val scriptId = id ?: result.jsonObject["id"]?.jsonPrimitive?.contentOrNull ?: ""
				loadMore()
				if (scriptId.isNotBlank()) loadScript(scriptId)
				done(scriptId)
			} catch (e: Exception) {
				fail(e)
			} finally {
				busy = false
			}
		}
	}

	fun deleteScript(id: String, done: (() -> Unit)? = null) {
		viewModelScope.launch {
			busy = true
			try {
				api.delete<JsonElement>("/api/v1/scripts/$id")
				loadMore()
				done?.invoke()
			} catch (e: Exception) {
				fail(e)
			} finally {
				busy = false
			}
		}
	}

	fun seedScripts(done: (() -> Unit)? = null) {
		viewModelScope.launch {
			busy = true
			try {
				api.post<JsonElement>("/api/v1/scripts/seed", "{}")
				loadMore()
				done?.invoke()
			} catch (e: Exception) {
				fail(e)
			} finally {
				busy = false
			}
		}
	}

	// -----------------------------------------------------------------------
	// Automations & power schedules
	// -----------------------------------------------------------------------

	fun loadAutomationOptions() {
		viewModelScope.launch {
			runCatching { api.get<AutomationOptions>("/api/v1/automations/options") }
				.onSuccess { automationOptions = it }
				.onFailure { fail(it) }
		}
	}

	fun saveAutomation(id: String?, body: String, done: (() -> Unit)? = null) {
		viewModelScope.launch {
			busy = true
			try {
				if (id == null) api.post<JsonElement>("/api/v1/automations", body)
				else api.patch<JsonElement>("/api/v1/automations/$id", body)
				loadAutomation()
				done?.invoke()
			} catch (e: Exception) {
				fail(e)
			} finally {
				busy = false
			}
		}
	}

	fun deleteAutomation(id: String) {
		viewModelScope.launch {
			try {
				api.delete<JsonElement>("/api/v1/automations/$id")
				loadAutomation()
			} catch (e: Exception) {
				fail(e)
			}
		}
	}

	fun runAutomation(id: String) {
		viewModelScope.launch {
			busy = true
			try {
				api.post<JsonElement>("/api/v1/automations/$id/run", "{}")
				loadAutomation()
				loadOverview()
			} catch (e: Exception) {
				fail(e)
			} finally {
				busy = false
			}
		}
	}

	fun loadScheduleOptions() {
		viewModelScope.launch {
			runCatching { api.get<ScheduleOptions>("/api/v1/schedules/options") }
				.onSuccess { scheduleOptions = it }
				.onFailure { fail(it) }
		}
	}

	fun loadEffectiveSchedule(boardId: String?) {
		if (boardId.isNullOrBlank()) {
			effectiveSchedule = null
			return
		}
		viewModelScope.launch {
			runCatching { api.get<EffectiveSchedule>("/api/v1/schedules/effective?board=$boardId") }
				.onSuccess { effectiveSchedule = it }
				.onFailure { fail(it) }
		}
	}

	fun saveSchedule(id: String?, body: String, done: (() -> Unit)? = null) {
		viewModelScope.launch {
			busy = true
			try {
				if (id == null) api.post<JsonElement>("/api/v1/schedules", body)
				else api.patch<JsonElement>("/api/v1/schedules/$id", body)
				loadAutomation()
				loadEffectiveSchedule(effectiveSchedule?.device?.id)
				done?.invoke()
			} catch (e: Exception) {
				fail(e)
			} finally {
				busy = false
			}
		}
	}

	fun deleteSchedule(id: String) {
		viewModelScope.launch {
			try {
				api.delete<JsonElement>("/api/v1/schedules/$id")
				loadAutomation()
			} catch (e: Exception) {
				fail(e)
			}
		}
	}

	// -----------------------------------------------------------------------
	// Schools
	// -----------------------------------------------------------------------

	fun loadSchool(id: String) {
		viewModelScope.launch {
			moreLoading = true
			runCatching { api.get<SchoolDetail>("/api/v1/schools/$id") }
				.onSuccess { schoolDetail = it }
				.onFailure { fail(it) }
			moreLoading = false
		}
	}

	fun saveSchool(id: String?, body: String, done: (String) -> Unit) {
		viewModelScope.launch {
			busy = true
			try {
				val result = if (id == null) api.post<JsonElement>("/api/v1/schools", body)
				else api.patch<JsonElement>("/api/v1/schools/$id", body)
				val schoolId = id ?: result.jsonObject["id"]?.jsonPrimitive?.contentOrNull ?: ""
				loadMore()
				if (schoolId.isNotBlank()) loadSchool(schoolId)
				done(schoolId)
			} catch (e: Exception) {
				fail(e)
			} finally {
				busy = false
			}
		}
	}

	fun saveRoom(schoolId: String, roomId: String?, body: String, done: (() -> Unit)? = null) {
		viewModelScope.launch {
			busy = true
			try {
				if (roomId == null) api.post<JsonElement>("/api/v1/schools/$schoolId/rooms", body)
				else api.patch<JsonElement>("/api/v1/schools/$schoolId/rooms/$roomId", body)
				loadSchool(schoolId)
				done?.invoke()
			} catch (e: Exception) {
				fail(e)
			} finally {
				busy = false
			}
		}
	}

	fun deleteRoom(schoolId: String, roomId: String) {
		viewModelScope.launch {
			try {
				api.delete<JsonElement>("/api/v1/schools/$schoolId/rooms/$roomId")
				loadSchool(schoolId)
			} catch (e: Exception) {
				fail(e)
			}
		}
	}

	fun saveGroup(schoolId: String, groupId: String?, body: String, done: (() -> Unit)? = null) {
		viewModelScope.launch {
			busy = true
			try {
				if (groupId == null) api.post<JsonElement>("/api/v1/schools/$schoolId/groups", body)
				else api.patch<JsonElement>("/api/v1/schools/$schoolId/groups/$groupId", body)
				loadSchool(schoolId)
				done?.invoke()
			} catch (e: Exception) {
				fail(e)
			} finally {
				busy = false
			}
		}
	}

	fun deleteGroup(schoolId: String, groupId: String) {
		viewModelScope.launch {
			try {
				api.delete<JsonElement>("/api/v1/schools/$schoolId/groups/$groupId")
				loadSchool(schoolId)
			} catch (e: Exception) {
				fail(e)
			}
		}
	}

	fun assignBoards(schoolId: String, body: String, done: (() -> Unit)? = null) {
		viewModelScope.launch {
			busy = true
			try {
				api.post<JsonElement>("/api/v1/schools/$schoolId/assign", body)
				loadSchool(schoolId)
				done?.invoke()
			} catch (e: Exception) {
				fail(e)
			} finally {
				busy = false
			}
		}
	}
}
