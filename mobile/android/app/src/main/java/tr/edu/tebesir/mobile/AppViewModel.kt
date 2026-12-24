package tr.edu.tebesir.mobile

import android.app.Application
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import okhttp3.Response
import okhttp3.sse.EventSource
import okhttp3.sse.EventSourceListener
import okio.source
import tr.edu.tebesir.mobile.data.AlertMeta
import tr.edu.tebesir.mobile.data.AlertsResponse
import tr.edu.tebesir.mobile.data.Api
import tr.edu.tebesir.mobile.data.ApiException
import tr.edu.tebesir.mobile.data.AuditResponse
import tr.edu.tebesir.mobile.data.AutomationOptions
import tr.edu.tebesir.mobile.data.AutomationRow
import tr.edu.tebesir.mobile.data.CommandOptions
import tr.edu.tebesir.mobile.data.CommandResponse
import tr.edu.tebesir.mobile.data.CommandRow
import tr.edu.tebesir.mobile.data.CreatedEnrollment
import tr.edu.tebesir.mobile.data.DeviceDetail
import tr.edu.tebesir.mobile.data.DevicesResponse
import tr.edu.tebesir.mobile.data.EffectiveSchedule
import tr.edu.tebesir.mobile.data.EnrollmentResponse
import tr.edu.tebesir.mobile.data.IdResponse
import tr.edu.tebesir.mobile.data.JobDetailResponse
import tr.edu.tebesir.mobile.data.JobsResponse
import tr.edu.tebesir.mobile.data.LoginResponse
import tr.edu.tebesir.mobile.data.Me
import tr.edu.tebesir.mobile.data.Overview
import tr.edu.tebesir.mobile.data.PasswordResponse
import tr.edu.tebesir.mobile.data.PickedFile
import tr.edu.tebesir.mobile.data.RemoteTicket
import tr.edu.tebesir.mobile.data.ScheduleOptions
import tr.edu.tebesir.mobile.data.ScheduleRow
import tr.edu.tebesir.mobile.data.SchoolDetail
import tr.edu.tebesir.mobile.data.SchoolsResponse
import tr.edu.tebesir.mobile.data.ScriptDetail
import tr.edu.tebesir.mobile.data.ScriptRow
import tr.edu.tebesir.mobile.data.SettingsResponse
import tr.edu.tebesir.mobile.data.SoftwareDetail
import tr.edu.tebesir.mobile.data.TokenStore
import tr.edu.tebesir.mobile.data.apiPath
import tr.edu.tebesir.mobile.data.jsonOf
import tr.edu.tebesir.mobile.ui.commandLabel
import tr.edu.tebesir.mobile.ui.text

/** Screens that follow the live event stream while they are visible. */
enum class LiveScreen { Overview, Boards, Device, Alerts, Jobs, Job }

// Filters of the paged lists. The view model keeps the last one, so a refresh or an action reloads
// what the user is looking at instead of the unfiltered first page.

data class DeviceQuery(val text: String = "", val status: String = "", val school: String = "", val page: Int = 1)

data class AlertQuery(
	val tab: String = "active",
	val severity: String = "",
	val status: String = "",
	val school: String = "",
	val rule: String = "",
	val page: Int = 1
)

data class JobQuery(val kind: String = "", val status: String = "", val mine: Boolean = false, val page: Int = 1)

data class AuditQuery(
	val text: String = "",
	val user: String = "",
	val action: String = "",
	val target: String = "",
	val from: String = "",
	val to: String = "",
	val page: Int = 1
)

data class SoftwareQuery(val tab: String = "updates", val text: String = "")

class AppViewModel(app: Application) : AndroidViewModel(app) {
	private val store = TokenStore(app)
	private val api = Api { token }

	var token by mutableStateOf(store.token)
		private set
	var me by mutableStateOf<Me?>(null)
		private set

	/** Shown as a snackbar, or inside the open dialog (see `FormDialog`). */
	var error by mutableStateOf<String?>(null)
		private set

	/** Short confirmation shown as a snackbar. */
	var notice by mutableStateOf<String?>(null)
		private set

	/** Dialogs currently open; the snackbar stays quiet while one of them can show the error. */
	var openDialogs by mutableIntStateOf(0)

	private var loads by mutableIntStateOf(0)
	private var changes by mutableIntStateOf(0)
	val loading: Boolean get() = loads > 0
	val busy: Boolean get() = changes > 0

	var overview by mutableStateOf<Overview?>(null)
		private set
	var devices by mutableStateOf<DevicesResponse?>(null)
		private set
	var deviceDetail by mutableStateOf<DeviceDetail?>(null)
		private set
	var alerts by mutableStateOf<AlertsResponse?>(null)
		private set
	var automations by mutableStateOf<List<AutomationRow>?>(null)
		private set
	var schedules by mutableStateOf<List<ScheduleRow>?>(null)
		private set
	var jobs by mutableStateOf<JobsResponse?>(null)
		private set
	var jobDetail by mutableStateOf<JobDetailResponse?>(null)
		private set
	var schools by mutableStateOf<SchoolsResponse?>(null)
		private set
	var scripts by mutableStateOf<List<ScriptRow>?>(null)
		private set
	var scriptDetail by mutableStateOf<ScriptDetail?>(null)
		private set
	var audit by mutableStateOf<AuditResponse?>(null)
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

	var deviceQuery by mutableStateOf(DeviceQuery())
		private set
	var alertQuery by mutableStateOf(AlertQuery())
		private set
	var jobQuery by mutableStateOf(JobQuery())
		private set
	var auditQuery by mutableStateOf(AuditQuery())
		private set
	private var softwareQuery = SoftwareQuery()

	private var currentDeviceId: String? = null
	private var currentRange = "6h"
	private var currentJobId: String? = null

	private val visible = mutableMapOf<LiveScreen, Int>()
	private val pending = mutableSetOf<LiveScreen>()
	private var foreground = false
	private var live: EventSource? = null
	private var reconnect: Job? = null
	private var reconnectDelay = RECONNECT_MIN
	private var liveRefresh: Job? = null
	private val json = Json { ignoreUnknownKeys = true }

	init {
		if (token != null) viewModelScope.launch { bootstrap() }
	}

	fun can(action: String): Boolean = me?.can(action) == true

	/** [quiet] is for automatic refreshes: show nothing, but still sign out when the session ended. */
	private fun handle(e: Exception, quiet: Boolean = false) {
		if (e is ApiException && e.code == 401) {
			// Several requests can fail together; only the first one ends the session.
			if (token == null) return
			clearSession()
			error = e.message
		} else if (!quiet) {
			error = if (e is ApiException) e.message else "Beklenmeyen bir hata oluştu"
		}
	}

	private suspend fun attempt(quiet: Boolean = false, work: suspend () -> Unit): Boolean = try {
		work()
		true
	} catch (e: CancellationException) {
		throw e
	} catch (e: Exception) {
		handle(e, quiet)
		false
	}

	private suspend fun load(quiet: Boolean, work: suspend () -> Unit) {
		if (!quiet) loads++
		try {
			attempt(quiet, work)
		} finally {
			if (!quiet) loads--
		}
	}

	private fun fetch(quiet: Boolean = false, work: suspend () -> Unit): Job =
		viewModelScope.launch { load(quiet, work) }

	/** Runs a change; [done] is called only when it worked, so a dialog closes only on success. */
	private fun change(notice: String? = null, done: (() -> Unit)? = null, work: suspend () -> Unit) {
		viewModelScope.launch {
			changes++
			error = null
			try {
				if (attempt(work = work)) {
					notice?.let { this@AppViewModel.notice = it }
					done?.invoke()
				}
			} finally {
				changes--
			}
		}
	}

	fun clearError() {
		error = null
	}

	fun clearNotice() {
		notice = null
	}

	/** POST to create, PATCH to update; returns the record's id. */
	private suspend fun save(path: String, id: String?, body: JsonObject): String? {
		if (id == null) return api.post<IdResponse>(path, body).id
		api.run("PATCH", "$path/$id", body)
		return id
	}

	private fun page(value: Int) = if (value > 1) value.toString() else ""

	// -----------------------------------------------------------------------
	// Session
	// -----------------------------------------------------------------------

	private suspend fun bootstrap() {
		error = null
		val loaded = attempt {
			me = api.get<Me>("/api/v1/me")
		}
		if (!loaded) return
		connectLive()
		loadOverview()
	}

	fun retrySession() {
		if (token != null) viewModelScope.launch { bootstrap() }
	}

	fun login(email: String, password: String) {
		if (busy) return
		viewModelScope.launch {
			changes++
			error = null
			try {
				val body = jsonOf("email" to email.trim(), "password" to password)
				val fresh = api.post<LoginResponse>("/api/v1/login", body).token
				if (fresh.isNullOrBlank()) {
					error = "Oturum açılamadı. Lütfen tekrar deneyin."
				} else {
					keepToken(fresh)
					bootstrap()
				}
			} catch (e: ApiException) {
				// Also a wrong password: that is a 401, but there is no session to end.
				error = e.message
			} finally {
				changes--
			}
		}
	}

	private fun keepToken(value: String) {
		token = value
		if (!store.save(value)) notice = "Oturum bu cihazda saklanamadı; uygulama kapanınca yeniden giriş gerekir."
	}

	fun signOut() {
		val old = token
		// Best effort: without a connection the session still ends on this device.
		CoroutineScope(Dispatchers.IO).launch { runCatching { Api { old }.run("POST", "/api/v1/logout") } }
		clearSession()
		error = null
	}

	private fun clearSession() {
		disconnectLive()
		liveRefresh?.cancel()
		liveRefresh = null
		pending.clear()
		store.save(null)
		token = null
		me = null
		overview = null
		devices = null
		deviceDetail = null
		alerts = null
		automations = null
		schedules = null
		jobs = null
		jobDetail = null
		schools = null
		scripts = null
		scriptDetail = null
		audit = null
		commandOptions = null
		enrollment = null
		settings = null
		alertMeta = null
		automationOptions = null
		scheduleOptions = null
		effectiveSchedule = null
		softwareDetail = null
		schoolDetail = null
		deviceQuery = DeviceQuery()
		alertQuery = AlertQuery()
		jobQuery = JobQuery()
		auditQuery = AuditQuery()
		softwareQuery = SoftwareQuery()
		currentDeviceId = null
		currentJobId = null
	}

	// -----------------------------------------------------------------------
	// Overview and boards
	// -----------------------------------------------------------------------

	fun loadOverview(quiet: Boolean = false): Job = fetch(quiet) { overview = api.get<Overview>("/api/v1/overview") }

	fun loadDevices(query: DeviceQuery = deviceQuery, quiet: Boolean = false): Job {
		deviceQuery = query
		return fetch(quiet) {
			val result = api.get<DevicesResponse>(
				apiPath(
					"/api/v1/devices",
					"q" to query.text, "status" to query.status, "school" to query.school, "page" to page(query.page)
				)
			)
			// A slower answer to an older filter must not replace the current one.
			if (query == deviceQuery) devices = result
		}
	}

	fun loadDevice(id: String, range: String = currentRange, quiet: Boolean = false): Job {
		if (currentDeviceId != id) deviceDetail = null
		currentDeviceId = id
		currentRange = range
		return fetch(quiet) {
			val result = api.get<DeviceDetail>("/api/v1/devices/$id?range=$range")
			if (currentDeviceId == id && currentRange == range) deviceDetail = result
		}
	}

	fun deviceAction(deviceId: String, body: JsonObject, notice: String? = null, done: (() -> Unit)? = null) =
		change(notice, done) {
			api.run("POST", "/api/v1/devices/$deviceId/action", body)
			loadDevice(deviceId, quiet = true).join()
		}

	// -----------------------------------------------------------------------
	// Alerts
	// -----------------------------------------------------------------------

	fun loadAlerts(query: AlertQuery = alertQuery, quiet: Boolean = false): Job {
		alertQuery = query
		return fetch(quiet) {
			val result = api.get<AlertsResponse>(
				apiPath(
					"/api/v1/alerts",
					"tab" to query.tab, "severity" to query.severity, "status" to query.status,
					"school" to query.school, "rule" to query.rule, "page" to page(query.page)
				)
			)
			if (query == alertQuery) alerts = result
		}
	}

	fun acknowledge(ids: List<String>, done: () -> Unit) = change("${ids.size} uyarı onaylandı", done) {
		api.run("POST", "/api/v1/alerts/ack", jsonOf("ids" to ids))
		loadAlerts(quiet = true)
		loadOverview(quiet = true)
	}

	fun deleteAlerts(ids: List<String>, done: () -> Unit) = change("${ids.size} uyarı silindi", done) {
		api.run("POST", "/api/v1/alerts/delete", jsonOf("ids" to ids))
		loadAlerts(quiet = true)
		loadOverview(quiet = true)
	}

	fun loadAlertMeta() {
		if (can("manage_alerts")) fetch { alertMeta = api.get<AlertMeta>("/api/v1/alerts/meta") }
	}

	fun saveRule(id: String?, body: JsonObject, done: () -> Unit) =
		change(if (id == null) "Kural oluşturuldu" else "Kural kaydedildi", done) {
			save("/api/v1/alerts/rules", id, body)
			loadAlertMeta()
			loadAlerts(quiet = true)
		}

	fun toggleRule(id: String, enabled: Boolean) = change {
		api.run("POST", "/api/v1/alerts/rules/$id/toggle", jsonOf("enabled" to enabled))
		loadAlertMeta()
	}

	fun deleteRule(id: String) = change("Kural silindi") {
		api.run("DELETE", "/api/v1/alerts/rules/$id")
		loadAlertMeta()
		loadAlerts(quiet = true)
	}

	fun saveChannel(id: String?, body: JsonObject, done: () -> Unit) =
		change(if (id == null) "Kanal oluşturuldu" else "Kanal kaydedildi", done) {
			save("/api/v1/alerts/channels", id, body)
			loadAlertMeta()
		}

	fun testChannel(id: String) = change("Test bildirimi gönderildi") {
		api.run("POST", "/api/v1/alerts/channels/$id/test")
	}

	fun deleteChannel(id: String) = change("Kanal silindi") {
		api.run("DELETE", "/api/v1/alerts/channels/$id")
		loadAlertMeta()
	}

	// -----------------------------------------------------------------------
	// Commands and jobs
	// -----------------------------------------------------------------------

	fun loadCommandOptions() {
		if (can("command")) fetch(quiet = commandOptions != null) {
			commandOptions = api.get<CommandOptions>("/api/v1/commands/options")
		}
	}

	/** Sends a command, uploading [file] first for `push_file`. [done] gets the created command ids. */
	fun sendCommand(
		deviceIds: List<String>,
		kind: String,
		args: Map<String, Any?> = emptyMap(),
		file: PickedFile? = null,
		notify: Boolean = true,
		failed: () -> Unit = {},
		done: (List<String>) -> Unit = {}
	) {
		var ids: List<String>? = null
		viewModelScope.launch {
			changes++
			error = null
			try {
				attempt {
					val all = args.toMutableMap()
					if (file != null) {
						all["fileId"] = api.upload("/api/v1/files", getApplication<Application>().contentResolver, file).id
					}
					val result = api.post<CommandResponse>(
						"/api/v1/commands",
						jsonOf(
							"kind" to kind,
							"args" to all,
							"target" to jsonOf("deviceIds" to deviceIds),
							"name" to commandLabel(kind)
						)
					)
					ids = result.commandIds
					if (notify) notice = "${result.count} tahtaya komut gönderildi"
					currentDeviceId?.takeIf { it in deviceIds }?.let { loadDevice(it, quiet = true) }
				}
			} finally {
				changes--
			}
			ids?.let(done) ?: failed()
		}
	}

	/** Waits until a command finishes; null when it cannot be followed any more. */
	suspend fun waitForCommand(deviceId: String, commandId: String): CommandRow? {
		var last: CommandRow? = null
		withTimeoutOrNull(90_000) {
			while (token != null) {
				val read = attempt(quiet = true) { last = commandDetail(deviceId, commandId) }
				if (last?.status in FINISHED) break
				delay(if (read) 1_200 else 2_000)
			}
		}
		return last
	}

	suspend fun commandDetail(deviceId: String, commandId: String): CommandRow =
		api.get<CommandRow>("/api/v1/devices/$deviceId/commands/$commandId")

	fun loadJobs(query: JobQuery = jobQuery, quiet: Boolean = false): Job {
		jobQuery = query
		return fetch(quiet) {
			val result = api.get<JobsResponse>(
				apiPath(
					"/api/v1/jobs",
					"kind" to query.kind, "status" to query.status,
					"mine" to if (query.mine) "1" else "", "page" to page(query.page)
				)
			)
			if (query == jobQuery) jobs = result
		}
	}

	fun loadJob(id: String, quiet: Boolean = false): Job {
		if (currentJobId != id) jobDetail = null
		currentJobId = id
		return fetch(quiet) {
			val result = api.get<JobDetailResponse>("/api/v1/jobs/$id")
			if (currentJobId == id) jobDetail = result
		}
	}

	fun jobAction(jobId: String, action: String) =
		change(if (action == "retry") "Komutlar yeniden gönderildi" else "Bekleyen komutlar iptal edildi") {
			api.run("POST", "/api/v1/jobs/$jobId/$action")
			loadJob(jobId, quiet = true).join()
		}

	suspend fun remoteTicket(
		deviceId: String,
		terminal: Boolean,
		viewOnly: Boolean = false,
		scale: String? = null,
		depth: Int? = null,
		cols: Int = 80,
		rows: Int = 24
	): RemoteTicket? {
		var ticket: RemoteTicket? = null
		error = null
		attempt {
			val body = if (terminal) mapOf("cols" to cols, "rows" to rows)
			else mapOf("viewOnly" to viewOnly, "scale" to scale, "depth" to depth).filterValues { it != null }
			ticket = api.post<RemoteTicket>(
				"/api/v1/devices/$deviceId/${if (terminal) "terminal" else "remote"}",
				jsonOf(*body.toList().toTypedArray())
			)
		}
		return ticket
	}

	// -----------------------------------------------------------------------
	// Live updates (SSE)
	// -----------------------------------------------------------------------

	fun screenShown(screen: LiveScreen) {
		visible[screen] = (visible[screen] ?: 0) + 1
	}

	fun screenHidden(screen: LiveScreen) {
		visible[screen] = ((visible[screen] ?: 0) - 1).coerceAtLeast(0)
	}

	private fun isVisible(screen: LiveScreen) = (visible[screen] ?: 0) > 0

	/** Called when the app comes to the front: reconnect and catch up with what was missed. */
	fun becameActive() {
		foreground = true
		if (me == null) return
		connectLive()
		pending += LiveScreen.entries
		scheduleRefresh(200)
	}

	/** No stream in the background: it would drain the battery for a screen nobody sees. */
	fun becameInactive() {
		foreground = false
		disconnectLive()
	}

	private fun disconnectLive() {
		reconnect?.cancel()
		reconnect = null
		reconnectDelay = RECONNECT_MIN
		live?.cancel()
		live = null
	}

	private fun connectLive() {
		if (live != null || token == null || !foreground) return
		reconnect?.cancel()
		reconnect = null
		live = try {
			api.stream(object : EventSourceListener() {
				override fun onOpen(eventSource: EventSource, response: Response) {
					onMain(eventSource) { reconnectDelay = RECONNECT_MIN }
				}

				override fun onEvent(eventSource: EventSource, id: String?, type: String?, data: String) {
					onMain(eventSource) { received(data) }
				}

				// The server closes streams normally when it restarts.
				override fun onClosed(eventSource: EventSource) {
					onMain(eventSource) { lostLive(0) }
				}

				override fun onFailure(eventSource: EventSource, t: Throwable?, response: Response?) {
					val status = response?.code ?: 0
					onMain(eventSource) { lostLive(status) }
				}
			})
		} catch (e: ApiException) {
			null
		}
	}

	/** Runs on the main thread, and only for the stream that is still the current one. */
	private fun onMain(source: EventSource, action: () -> Unit) {
		viewModelScope.launch(Dispatchers.Main) { if (source === live) action() }
	}

	private fun lostLive(status: Int) {
		live = null
		if (status == 401) {
			handle(ApiException(401, "Oturumunuz sona erdi. Yeniden giriş yapın."))
			return
		}
		val wait = reconnectDelay
		reconnectDelay = (reconnectDelay * 2).coerceAtMost(RECONNECT_MAX)
		reconnect = viewModelScope.launch {
			delay(wait)
			reconnect = null
			connectLive()
		}
	}

	@Serializable
	private data class LiveEvent(val type: String = "", val deviceId: String? = null, val jobId: String? = null)

	private fun received(data: String) {
		val event = runCatching { json.decodeFromString<LiveEvent>(data) }.getOrNull() ?: return
		val here = event.deviceId != null && event.deviceId == currentDeviceId
		var wait = 1_000L
		when (event.type) {
			// Every board reports all the time: follow the open one, and the list only now and then.
			"device.telemetry" -> if (here) pending += LiveScreen.Device
			else if (isVisible(LiveScreen.Boards)) {
				pending += LiveScreen.Boards
				wait = 10_000
			}
			"device.status", "device.inventory" -> {
				pending += listOf(LiveScreen.Overview, LiveScreen.Boards)
				if (here) pending += LiveScreen.Device
			}
			"device.event" -> if (here) pending += LiveScreen.Device
			"command.update" -> {
				pending += listOf(LiveScreen.Overview, LiveScreen.Jobs)
				if (here) pending += LiveScreen.Device
				if (event.jobId != null && event.jobId == currentJobId) pending += LiveScreen.Job
			}
			"alert" -> {
				pending += listOf(LiveScreen.Overview, LiveScreen.Alerts, LiveScreen.Boards)
				if (here) pending += LiveScreen.Device
			}
			else -> return
		}
		pending.retainAll(::isVisible)
		if (pending.isNotEmpty()) scheduleRefresh(wait)
	}

	/**
	 * Coalesces a burst without starving the refresh: re-arming on every event would mean a busy
	 * fleet never refreshes the screen at all.
	 */
	private fun scheduleRefresh(wait: Long) {
		if (liveRefresh != null) return
		liveRefresh = viewModelScope.launch {
			delay(wait)
			val due = pending.filter(::isVisible)
			pending.clear()
			due.mapNotNull { screen ->
				when (screen) {
					LiveScreen.Overview -> loadOverview(quiet = true)
					LiveScreen.Boards -> loadDevices(quiet = true)
					LiveScreen.Alerts -> loadAlerts(quiet = true)
					LiveScreen.Jobs -> loadJobs(quiet = true)
					LiveScreen.Device -> currentDeviceId?.let { loadDevice(it, quiet = true) }
					LiveScreen.Job -> currentJobId?.let { loadJob(it, quiet = true) }
				}
			}.forEach { it.join() }
			liveRefresh = null
			if (pending.isNotEmpty()) scheduleRefresh(1_000)
		}
	}

	// -----------------------------------------------------------------------
	// Enrollment
	// -----------------------------------------------------------------------

	fun loadEnrollment(quiet: Boolean = false): Job = fetch(quiet) {
		enrollment = api.get<EnrollmentResponse>("/api/v1/enrollment")
	}

	fun createEnrollment(body: JsonObject, done: (CreatedEnrollment) -> Unit) = change {
		val created = api.post<CreatedEnrollment>("/api/v1/enrollment", body)
		loadEnrollment(quiet = true)
		done(created)
	}

	fun revokeEnrollment(id: String) = change("Kayıt kodu iptal edildi") {
		api.run("POST", "/api/v1/enrollment/$id/revoke")
		loadEnrollment(quiet = true)
	}

	// -----------------------------------------------------------------------
	// Settings, users and audit
	// -----------------------------------------------------------------------

	fun loadSettings(): Job = fetch { settings = api.get<SettingsResponse>("/api/v1/settings") }

	fun updateProfile(body: JsonObject) = change("Profil kaydedildi") {
		api.run("PATCH", "/api/v1/settings/profile", body)
		me = api.get<Me>("/api/v1/me")
		loadSettings()
	}

	fun changePassword(body: JsonObject, done: () -> Unit) = change("Şifre değiştirildi", done) {
		val fresh = api.post<PasswordResponse>("/api/v1/settings/password", body).token
		if (!fresh.isNullOrBlank()) {
			keepToken(fresh)
			// The old stream was opened with a session that no longer exists.
			disconnectLive()
			connectLive()
		}
	}

	fun saveAgentSettings(body: JsonObject) = change("Ajan ayarları kaydedildi") {
		api.run("PATCH", "/api/v1/settings/agent", body)
		loadSettings()
	}

	fun createUser(body: JsonObject, done: () -> Unit) = change("Kullanıcı oluşturuldu", done) {
		api.run("POST", "/api/v1/users", body)
		loadSettings()
	}

	fun updateUser(id: String, body: JsonObject, done: () -> Unit) = change("Kullanıcı kaydedildi", done) {
		api.run("PATCH", "/api/v1/users/$id", body)
		loadSettings()
	}

	fun deleteUser(id: String) = change("Kullanıcı silindi") {
		api.run("DELETE", "/api/v1/users/$id")
		loadSettings()
	}

	fun lockUser(id: String) = change("Kullanıcının oturumları kapatıldı") {
		api.run("POST", "/api/v1/users/$id/lock")
		loadSettings()
	}

	fun resetUserPassword(id: String, password: String, done: () -> Unit) = change("Şifre sıfırlandı", done) {
		api.run("POST", "/api/v1/users/$id/reset-password", jsonOf("password" to password))
		loadSettings()
	}

	fun loadAudit(query: AuditQuery = auditQuery): Job {
		auditQuery = query
		return fetch {
			val result = api.get<AuditResponse>(
				apiPath(
					"/api/v1/audit",
					"q" to query.text, "user" to query.user, "action" to query.action, "target" to query.target,
					"from" to query.from, "to" to query.to, "page" to page(query.page)
				)
			)
			if (query == auditQuery) audit = result
		}
	}

	// -----------------------------------------------------------------------
	// Software
	// -----------------------------------------------------------------------

	fun loadSoftware(query: SoftwareQuery = softwareQuery): Job {
		softwareQuery = query
		return fetch {
			val result = api.get<SoftwareDetail>(
				apiPath("/api/v1/software/detail", "tab" to query.tab, "q" to query.text)
			)
			if (query == softwareQuery) softwareDetail = result
		}
	}

	fun savePolicy(id: String?, body: JsonObject, done: () -> Unit) = change("Politika kaydedildi", done) {
		save("/api/v1/software/policies", id, body)
		loadSoftware()
	}

	fun togglePolicy(id: String, enabled: Boolean) = change {
		api.run("POST", "/api/v1/software/policies/$id/toggle", jsonOf("enabled" to enabled))
		loadSoftware()
	}

	fun deletePolicy(id: String) = change("Politika silindi") {
		api.run("DELETE", "/api/v1/software/policies/$id")
		loadSoftware()
	}

	// -----------------------------------------------------------------------
	// Scripts
	// -----------------------------------------------------------------------

	fun loadScripts(): Job = fetch { scripts = api.get<List<ScriptRow>>("/api/v1/scripts") }

	fun loadScript(id: String): Job {
		if (scriptDetail?.id != id) scriptDetail = null
		return fetch { scriptDetail = api.get<ScriptDetail>("/api/v1/scripts/$id") }
	}

	fun saveScript(id: String?, body: JsonObject, done: () -> Unit) = change("Betik kaydedildi", done) {
		val saved = save("/api/v1/scripts", id, body)
		loadScripts()
		saved?.let { loadScript(it) }
	}

	fun deleteScript(id: String, done: () -> Unit) = change("Betik silindi", done) {
		api.run("DELETE", "/api/v1/scripts/$id")
		loadScripts()
	}

	fun seedScripts() = change("Örnek betikler eklendi") {
		api.run("POST", "/api/v1/scripts/seed")
		loadScripts()
	}

	// -----------------------------------------------------------------------
	// Automations & power schedules
	// -----------------------------------------------------------------------

	fun loadAutomation(): Job = fetch {
		coroutineScope {
			val rows = async { api.get<List<AutomationRow>>("/api/v1/automations") }
			val plans = async { api.get<List<ScheduleRow>>("/api/v1/schedules") }
			automations = rows.await()
			schedules = plans.await()
		}
	}

	fun loadAutomationOptions() {
		if (can("manage_alerts")) fetch {
			automationOptions = api.get<AutomationOptions>("/api/v1/automations/options")
		}
	}

	fun toggleAutomation(id: String, enabled: Boolean) = change {
		api.run("POST", "/api/v1/automations/$id/toggle", jsonOf("enabled" to enabled))
		loadAutomation()
	}

	fun saveAutomation(id: String?, body: JsonObject, done: () -> Unit) = change("Otomasyon kaydedildi", done) {
		save("/api/v1/automations", id, body)
		loadAutomation()
	}

	fun deleteAutomation(id: String) = change("Otomasyon silindi") {
		api.run("DELETE", "/api/v1/automations/$id")
		loadAutomation()
	}

	fun runAutomation(id: String) = change("Otomasyon çalıştırıldı") {
		api.run("POST", "/api/v1/automations/$id/run")
		loadAutomation()
	}

	fun loadScheduleOptions(): Job = fetch {
		scheduleOptions = api.get<ScheduleOptions>("/api/v1/schedules/options")
	}

	fun loadEffectiveSchedule(boardId: String?) {
		if (boardId.isNullOrBlank()) {
			effectiveSchedule = null
			return
		}
		fetch {
			effectiveSchedule = api.get<EffectiveSchedule>(apiPath("/api/v1/schedules/effective", "board" to boardId))
		}
	}

	private fun reloadSchedules() {
		loadAutomation()
		effectiveSchedule?.let { loadEffectiveSchedule(it.device.id) }
	}

	fun toggleSchedule(id: String, enabled: Boolean) = change {
		api.run("POST", "/api/v1/schedules/$id/toggle", jsonOf("enabled" to enabled))
		reloadSchedules()
	}

	fun saveSchedule(id: String?, body: JsonObject, done: () -> Unit) = change("Güç takvimi kaydedildi", done) {
		save("/api/v1/schedules", id, body)
		reloadSchedules()
	}

	fun deleteSchedule(id: String) = change("Güç takvimi silindi") {
		api.run("DELETE", "/api/v1/schedules/$id")
		reloadSchedules()
	}

	// -----------------------------------------------------------------------
	// Schools
	// -----------------------------------------------------------------------

	fun loadSchools(): Job = fetch { schools = api.get<SchoolsResponse>("/api/v1/schools") }

	fun loadSchool(id: String): Job {
		if (schoolDetail?.school?.id != id) schoolDetail = null
		return fetch { schoolDetail = api.get<SchoolDetail>("/api/v1/schools/$id") }
	}

	fun saveSchool(id: String?, body: JsonObject, done: () -> Unit) = change("Okul kaydedildi", done) {
		save("/api/v1/schools", id, body)
		loadSchools()
		id?.let { loadSchool(it) }
	}

	fun deleteSchool(id: String, done: () -> Unit = {}) = change("Okul silindi", done) {
		api.run("DELETE", "/api/v1/schools/$id")
		loadSchools()
	}

	fun saveRoom(schoolId: String, roomId: String?, body: JsonObject, done: () -> Unit) = change("Sınıf kaydedildi", done) {
		save("/api/v1/schools/$schoolId/rooms", roomId, body)
		loadSchool(schoolId)
	}

	fun deleteRoom(schoolId: String, roomId: String) = change("Sınıf silindi") {
		api.run("DELETE", "/api/v1/schools/$schoolId/rooms/$roomId")
		loadSchool(schoolId)
	}

	fun saveGroup(schoolId: String, groupId: String?, body: JsonObject, done: () -> Unit) = change("Grup kaydedildi", done) {
		save("/api/v1/schools/$schoolId/groups", groupId, body)
		loadSchool(schoolId)
	}

	fun deleteGroup(schoolId: String, groupId: String) = change("Grup silindi") {
		api.run("DELETE", "/api/v1/schools/$schoolId/groups/$groupId")
		loadSchool(schoolId)
	}

	fun assignBoards(schoolId: String, body: JsonObject, done: () -> Unit) = change("Tahtalar kaydedildi", done) {
		api.run("POST", "/api/v1/schools/$schoolId/assign", body)
		loadSchool(schoolId)
	}

	override fun onCleared() {
		disconnectLive()
	}

	private companion object {
		const val RECONNECT_MIN = 2_000L
		const val RECONNECT_MAX = 60_000L
		val FINISHED = setOf("succeeded", "failed", "expired", "cancelled")
	}
}
