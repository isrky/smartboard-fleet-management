import Foundation
import Observation

/// Screens that follow the live event stream while they are visible.
enum LiveScreen: Hashable {
	case overview
	case boards
	case device
	case alerts
	case jobs
	case job
}

/// Filters of a paged list. The model keeps the last one, so a refresh or an action reloads what the
/// user is looking at instead of the unfiltered first page.
struct DeviceQuery: Equatable {
	var text = ""
	var status = ""
	var school = ""
	var page = 1
}

struct AlertQuery: Equatable {
	var tab = "active"
	var severity = ""
	var status = ""
	var school = ""
	var rule = ""
	var page = 1
}

struct JobQuery: Equatable {
	var kind = ""
	var status = ""
	var mine = false
	var page = 1
}

struct AuditQuery: Equatable {
	var text = ""
	var user = ""
	var action = ""
	var target = ""
	var from = ""
	var to = ""
	var page = 1
}

@MainActor
@Observable
final class AppModel {
	var token: String?
	var me: Me?
	/// Shown as an alert, or inside the open sheet (see `WebSheet`).
	var error: String?
	/// Short confirmation shown at the bottom of the screen.
	var notice: String?
	/// Sheets currently open; the root alert stays quiet while one of them can show the error.
	var openSheets = 0
	var busy = false
	var loading = false

	var overview: Overview?
	var devices: DevicesResponse?
	var device: DeviceDetail?
	var alerts: AlertsResponse?
	var automations: [AutomationRow]?
	var schedules: [ScheduleRow]?
	var jobs: JobsResponse?
	var jobDetail: JobDetailResponse?
	var schools: SchoolsResponse?
	var scripts: [ScriptRow]?
	var scriptDetail: ScriptDetail?
	var audit: AuditResponse?
	var commandOptions: CommandOptions?
	var enrollment: EnrollmentResponse?
	var settings: SettingsResponse?
	var alertMeta: AlertMeta?
	var automationOptions: AutomationOptions?
	var scheduleOptions: ScheduleOptions?
	var effectiveSchedule: EffectiveSchedule?
	var softwareDetail: SoftwareDetail?
	var schoolDetail: SchoolDetail?
	var debugRoute: String?
	/// null until read, or when the server is older than push notifications.
	var push: PushStatus?
	/// The user turned notifications off for this app in the iOS settings.
	var pushDenied = false
	/// Board or alert list a tapped notification asks for.
	var opened: OpenedNotification?

	private(set) var deviceQuery = DeviceQuery()
	private(set) var alertQuery = AlertQuery()
	private(set) var jobQuery = JobQuery()
	private(set) var auditQuery = AuditQuery()

	private var currentDeviceId: String?
	private var currentRange = "6h"
	private var currentJobId: String?
	private var softwareQuery: (tab: String, text: String) = ("updates", "")

	private var visible: [LiveScreen: Int] = [:]
	private var liveTask: Task<Void, Never>?
	private var liveRefresh: Task<Void, Never>?
	private var pending: Set<LiveScreen> = []
	private var noticeTask: Task<Void, Never>?

	init() {
		token = Keychain.load()
		#if DEBUG
		// Test hooks: let the simulator be driven without typing credentials.
		let env = ProcessInfo.processInfo.environment
		debugRoute = env["TEBESIR_ROUTE"]
		if let server = env["TEBESIR_SERVER"], !server.isEmpty { ServerConfig.save(server) }
		if let injected = env["TEBESIR_TOKEN"], !injected.isEmpty {
			token = injected
			Keychain.save(injected)
		}
		#endif
		if token != nil {
			Task { await bootstrap() }
		}
	}

	var api: APIClient { APIClient(token: token) }

	func can(_ action: String) -> Bool { me?.can(action) == true }
	var canManageGlobal: Bool { me?.canManageGlobal == true }

	/// `quiet` is for automatic refreshes: show no alert, but still sign out when the session ended.
	func handle(_ err: Error, quiet: Bool = false) {
		if err is CancellationError { return }
		guard let apiError = err as? APIError else {
			if !quiet { error = "Beklenmeyen bir hata oluştu" }
			return
		}
		if apiError.status == 401 {
			// Several requests can fail together; only the first one ends the session.
			guard token != nil else { return }
			clearSession()
			error = apiError.message
		} else if !quiet {
			error = apiError.message
		}
	}

	/// Runs a change and reports whether it worked, so a sheet closes only on success.
	@discardableResult
	func change(_ notice: String? = nil, _ work: () async throws -> Void) async -> Bool {
		error = nil
		do {
			try await work()
			if let notice { show(notice) }
			return true
		} catch {
			handle(error)
			return false
		}
	}

	private func fetch(quiet: Bool = false, _ work: () async throws -> Void) async {
		if !quiet { loading = true }
		defer { if !quiet { loading = false } }
		do { try await work() } catch { handle(error, quiet: quiet) }
	}

	func show(_ text: String) {
		notice = text
		noticeTask?.cancel()
		noticeTask = Task { [weak self] in
			try? await Task.sleep(for: .seconds(3))
			guard !Task.isCancelled else { return }
			self?.notice = nil
		}
	}

	func clearError() {
		error = nil
	}

	// -----------------------------------------------------------------------
	// Session
	// -----------------------------------------------------------------------

	func bootstrap() async {
		guard token != nil else { return }
		error = nil
		do {
			me = try await api.get("/api/v1/me")
			connectLive()
			Task { await startPush() }
		} catch {
			handle(error)
			return
		}
		await loadOverview()
	}

	func login(email: String, password: String) async {
		guard !busy else { return }
		busy = true
		error = nil
		defer { busy = false }
		do {
			let res = try await APIClient().login(email: email, password: password)
			guard let newToken = res.token, !newToken.isEmpty else {
				throw APIError(status: 0, message: "Oturum açılamadı. Lütfen tekrar deneyin.")
			}
			token = newToken
			if !Keychain.save(newToken) {
				show("Oturum bu cihazda saklanamadı; uygulama kapanınca yeniden giriş gerekir.")
			}
		} catch let apiError as APIError {
			// Also a wrong password: that is a 401, but there is no session to end.
			error = apiError.message
			return
		} catch {
			return
		}
		await bootstrap()
	}

	func signOut() {
		let old = api
		// Best effort: without a connection the session still ends on this device.
		Task { let _: ActionOK? = try? await old.post("/api/v1/logout") }
		clearSession()
		error = nil
	}

	private func clearSession() {
		liveTask?.cancel()
		liveTask = nil
		liveRefresh?.cancel()
		liveRefresh = nil
		pending = []
		stopPush()
		Keychain.delete()
		token = nil
		me = nil
		overview = nil
		devices = nil
		device = nil
		alerts = nil
		automations = nil
		schedules = nil
		jobs = nil
		jobDetail = nil
		schools = nil
		scripts = nil
		scriptDetail = nil
		audit = nil
		commandOptions = nil
		enrollment = nil
		settings = nil
		alertMeta = nil
		automationOptions = nil
		scheduleOptions = nil
		effectiveSchedule = nil
		softwareDetail = nil
		schoolDetail = nil
		deviceQuery = DeviceQuery()
		alertQuery = AlertQuery()
		jobQuery = JobQuery()
		auditQuery = AuditQuery()
		currentDeviceId = nil
		currentJobId = nil
	}

	// -----------------------------------------------------------------------
	// Overview and boards
	// -----------------------------------------------------------------------

	func loadOverview(quiet: Bool = false) async {
		await fetch(quiet: quiet) { overview = try await api.get("/api/v1/overview") }
	}

	func loadDevices(_ query: DeviceQuery? = nil, quiet: Bool = false) async {
		if let query { deviceQuery = query }
		let q = deviceQuery
		await fetch(quiet: quiet) {
			let result: DevicesResponse = try await api.get(
				APIClient.path("/api/v1/devices", [
					("q", q.text), ("status", q.status), ("school", q.school), ("page", pageText(q.page))
				])
			)
			// A slower answer to an older filter must not replace the current one.
			if q == deviceQuery { devices = result }
		}
	}

	func loadDevice(id: String, range: String? = nil, quiet: Bool = false) async {
		if currentDeviceId != id { device = nil }
		currentDeviceId = id
		if let range { currentRange = range }
		let range = currentRange
		await fetch(quiet: quiet) {
			let result: DeviceDetail = try await api.get("/api/v1/devices/\(id)?range=\(range)")
			if currentDeviceId == id && currentRange == range { device = result }
		}
	}

	func deviceAction(_ deviceId: String, _ object: [String: Any], notice: String? = nil) async -> Bool {
		await change(notice) {
			let _: ActionOK = try await api.post("/api/v1/devices/\(deviceId)/action", body: payload(object))
			await loadDevice(id: deviceId, quiet: true)
		}
	}

	private func pageText(_ page: Int) -> String { page > 1 ? String(page) : "" }

	// -----------------------------------------------------------------------
	// Alerts
	// -----------------------------------------------------------------------

	func loadAlerts(_ query: AlertQuery? = nil, quiet: Bool = false) async {
		if let query { alertQuery = query }
		let q = alertQuery
		await fetch(quiet: quiet) {
			let result: AlertsResponse = try await api.get(
				APIClient.path("/api/v1/alerts", [
					("tab", q.tab), ("severity", q.severity), ("status", q.status),
					("school", q.school), ("rule", q.rule), ("page", pageText(q.page))
				])
			)
			if q == alertQuery { alerts = result }
		}
	}

	func acknowledge(_ ids: [String]) async {
		guard !ids.isEmpty else { return }
		await change("\(ids.count) uyarı onaylandı") {
			_ = try await api.acknowledge(ids: ids)
			await loadAlerts(quiet: true)
		}
	}

	func deleteAlerts(_ ids: [String]) async {
		guard !ids.isEmpty else { return }
		await change("\(ids.count) uyarı silindi") {
			_ = try await api.deleteAlerts(ids: ids)
			await loadAlerts(quiet: true)
		}
	}

	func loadAlertMeta() async {
		guard can("manage_alerts") else { return }
		await fetch { alertMeta = try await api.get("/api/v1/alerts/meta") }
	}

	func saveRule(_ id: String?, _ object: [String: Any]) async -> Bool {
		await change(id == nil ? "Kural oluşturuldu" : "Kural kaydedildi") {
			try await save("/api/v1/alerts/rules", id, object)
			await loadAlertMeta()
			await loadAlerts(quiet: true)
		}
	}

	func toggleRule(_ id: String, enabled: Bool) async {
		await change {
			let _: ActionOK = try await api.post("/api/v1/alerts/rules/\(id)/toggle", body: payload(["enabled": enabled]))
			await loadAlertMeta()
		}
	}

	func deleteRule(_ id: String) async {
		await change("Kural silindi") {
			let _: ActionOK = try await api.delete("/api/v1/alerts/rules/\(id)")
			await loadAlertMeta()
			await loadAlerts(quiet: true)
		}
	}

	func saveChannel(_ id: String?, _ object: [String: Any]) async -> Bool {
		await change(id == nil ? "Kanal oluşturuldu" : "Kanal kaydedildi") {
			try await save("/api/v1/alerts/channels", id, object)
			await loadAlertMeta()
		}
	}

	func testChannel(_ id: String) async {
		await change("Test bildirimi gönderildi") {
			let _: ActionOK = try await api.post("/api/v1/alerts/channels/\(id)/test")
		}
	}

	func deleteChannel(_ id: String) async {
		await change("Kanal silindi") {
			let _: ActionOK = try await api.delete("/api/v1/alerts/channels/\(id)")
			await loadAlertMeta()
		}
	}

	// -----------------------------------------------------------------------
	// Commands and jobs
	// -----------------------------------------------------------------------

	func loadCommandOptions() async {
		guard can("command") else { return }
		await fetch(quiet: commandOptions != nil) {
			commandOptions = try await api.get("/api/v1/commands/options")
		}
	}

	/// Sends a command, uploading `file` first for `push_file`. Returns the created command ids.
	func sendCommand(
		deviceIds: [String],
		kind: String,
		args: [String: JSONValue] = [:],
		file: URL? = nil,
		notify: Bool = true
	) async -> [String]? {
		var ids: [String]?
		await change {
			var args = args
			if let file {
				let saved: UploadedFile = try await api.upload("/api/v1/files", file: file)
				args["fileId"] = .string(saved.id)
			}
			let result = try await api.sendCommand(deviceIds: deviceIds, kind: kind, args: args, name: commandLabel(kind))
			ids = result.commandIds ?? []
			if notify { show("\(result.count ?? deviceIds.count) tahtaya komut gönderildi") }
			if let currentDeviceId, deviceIds.contains(currentDeviceId) {
				await loadDevice(id: currentDeviceId, quiet: true)
			}
		}
		return ids
	}

	/// Waits until a command finishes; nil when it cannot be followed any more.
	func waitForCommand(_ commandId: String, on deviceId: String, timeout: TimeInterval = 90) async -> CommandRow? {
		let deadline = Date().addingTimeInterval(timeout)
		var last: CommandRow?
		while Date() < deadline {
			do {
				last = try await commandDetail(commandId, on: deviceId)
				if ["succeeded", "failed", "expired", "cancelled"].contains(last?.status ?? "") { return last }
				try await Task.sleep(for: .milliseconds(1200))
			} catch is CancellationError {
				return nil
			} catch {
				handle(error, quiet: true)
				if token == nil { return nil }
				try? await Task.sleep(for: .seconds(2))
				if Task.isCancelled { return nil }
			}
		}
		return last
	}

	func commandDetail(_ commandId: String, on deviceId: String) async throws -> CommandRow {
		try await api.get("/api/v1/devices/\(deviceId)/commands/\(commandId)")
	}

	func loadJobs(_ query: JobQuery? = nil, quiet: Bool = false) async {
		if let query { jobQuery = query }
		let q = jobQuery
		await fetch(quiet: quiet) {
			let result: JobsResponse = try await api.get(
				APIClient.path("/api/v1/jobs", [
					("kind", q.kind), ("status", q.status), ("mine", q.mine ? "1" : ""), ("page", pageText(q.page))
				])
			)
			if q == jobQuery { jobs = result }
		}
	}

	func loadJob(id: String, quiet: Bool = false) async {
		if currentJobId != id { jobDetail = nil }
		currentJobId = id
		await fetch(quiet: quiet) {
			let result: JobDetailResponse = try await api.get("/api/v1/jobs/\(id)")
			if currentJobId == id { jobDetail = result }
		}
	}

	/// Retrying creates a new job; its id is returned so the screen can open it.
	func jobAction(_ jobId: String, _ action: String) async -> Bool {
		await change(action == "retry" ? "Komutlar yeniden gönderildi" : "Bekleyen komutlar iptal edildi") {
			let _: ActionOK = try await api.post("/api/v1/jobs/\(jobId)/\(action)")
			await loadJob(id: jobId, quiet: true)
		}
	}

	// -----------------------------------------------------------------------
	// Live updates (SSE)
	// -----------------------------------------------------------------------

	func screenAppeared(_ screen: LiveScreen) { visible[screen, default: 0] += 1 }
	func screenDisappeared(_ screen: LiveScreen) { visible[screen] = max(0, (visible[screen] ?? 0) - 1) }
	private func isVisible(_ screen: LiveScreen) -> Bool { (visible[screen] ?? 0) > 0 }

	func connectLive() {
		guard liveTask == nil, token != nil else { return }
		liveTask = Task { [weak self] in
			var delay = 2.0
			while !Task.isCancelled {
				guard let api = self?.api, api.token != nil else { return }
				do {
					let (bytes, status) = try await api.events()
					if status == 401 {
						self?.handle(APIError(status: 401, message: "Oturumunuz sona erdi. Yeniden giriş yapın."))
						return
					}
					if status == 200 {
						delay = 2
						for try await line in bytes.lines {
							if Task.isCancelled { return }
							guard line.hasPrefix("data:") else { continue }
							self?.received(line.dropFirst(5))
						}
					}
				} catch {
					if Task.isCancelled { return }
				}
				try? await Task.sleep(for: .seconds(delay))
				delay = min(delay * 2, 60)
			}
		}
	}

	/// iOS cuts the stream while the app is in the background: reconnect and catch up.
	func becameActive() {
		guard me != nil else { return }
		liveTask?.cancel()
		liveTask = nil
		connectLive()
		Task { await checkPushPermission() }
		pending.formUnion([.overview, .boards, .device, .alerts, .jobs, .job])
		scheduleRefresh(after: 0.2)
	}

	private struct LiveEvent: Decodable {
		let type: String
		let deviceId: String?
		let jobId: String?
	}

	private func received(_ payload: Substring) {
		guard let event = try? JSONDecoder().decode(LiveEvent.self, from: Data(payload.utf8)) else { return }
		let here = event.deviceId != nil && event.deviceId == currentDeviceId
		var delay = 1.0
		switch event.type {
		case "device.telemetry":
			// Every board reports all the time: follow the open one, and the list only now and then.
			if here { pending.insert(.device) }
			else if isVisible(.boards) { pending.insert(.boards); delay = 10 }
		case "device.status", "device.inventory":
			pending.formUnion([.overview, .boards])
			if here { pending.insert(.device) }
		case "device.event":
			if here { pending.insert(.device) }
		case "command.update":
			pending.formUnion([.overview, .jobs])
			if here { pending.insert(.device) }
			if let jobId = event.jobId, jobId == currentJobId { pending.insert(.job) }
		case "alert":
			pending.formUnion([.overview, .alerts, .boards])
			if here { pending.insert(.device) }
		default:
			return
		}
		pending = pending.filter(isVisible)
		if !pending.isEmpty { scheduleRefresh(after: delay) }
	}

	/// Coalesces a burst without starving the refresh: re-arming on every event would mean a busy
	/// fleet never refreshes the screen at all.
	private func scheduleRefresh(after delay: Double) {
		guard liveRefresh == nil else { return }
		liveRefresh = Task { [weak self] in
			try? await Task.sleep(for: .seconds(delay))
			guard let self, !Task.isCancelled else { return }
			let due = self.pending.filter(self.isVisible)
			self.pending = []
			if due.contains(.overview) { await self.loadOverview(quiet: true) }
			if due.contains(.boards) { await self.loadDevices(quiet: true) }
			if due.contains(.alerts) { await self.loadAlerts(quiet: true) }
			if due.contains(.jobs) { await self.loadJobs(quiet: true) }
			if due.contains(.device), let id = self.currentDeviceId { await self.loadDevice(id: id, quiet: true) }
			if due.contains(.job), let id = self.currentJobId { await self.loadJob(id: id, quiet: true) }
			guard !Task.isCancelled else { return }
			self.liveRefresh = nil
			if !self.pending.isEmpty { self.scheduleRefresh(after: 1) }
		}
	}

	// -----------------------------------------------------------------------
	// Small JSON helpers
	// -----------------------------------------------------------------------

	func payload(_ object: [String: Any]) throws -> Data {
		try JSONSerialization.data(withJSONObject: object, options: [])
	}

	/// POST to create, PATCH to update; returns the record's id.
	@discardableResult
	private func save(_ path: String, _ id: String?, _ object: [String: Any]) async throws -> String? {
		let body = try payload(object)
		let result: IDResponse = if let id {
			try await api.patch("\(path)/\(id)", body: body)
		} else {
			try await api.post(path, body: body)
		}
		return id ?? result.id
	}

	func remoteTicket(
		deviceId: String,
		terminal: Bool,
		viewOnly: Bool = false,
		scale: String? = nil,
		depth: Int? = nil,
		cols: Int = 80,
		rows: Int = 24
	) async -> RemoteTicket? {
		error = nil
		do {
			return try await api.remoteTicket(
				deviceId: deviceId,
				terminal: terminal,
				viewOnly: viewOnly,
				scale: scale,
				depth: depth,
				cols: cols,
				rows: rows
			)
		} catch {
			handle(error)
			return nil
		}
	}

	// -----------------------------------------------------------------------
	// Enrollment
	// -----------------------------------------------------------------------

	func loadEnrollment(quiet: Bool = false) async {
		await fetch(quiet: quiet) { enrollment = try await api.get("/api/v1/enrollment") }
	}

	func createEnrollment(_ object: [String: Any]) async -> CreatedEnrollment? {
		var created: CreatedEnrollment?
		await change {
			created = try await api.post("/api/v1/enrollment", body: payload(object))
			await loadEnrollment(quiet: true)
		}
		return created
	}

	func revokeEnrollment(_ id: String) async {
		await change("Kayıt kodu iptal edildi") {
			let _: ActionOK = try await api.post("/api/v1/enrollment/\(id)/revoke")
			await loadEnrollment(quiet: true)
		}
	}

	// -----------------------------------------------------------------------
	// Settings, users and audit
	// -----------------------------------------------------------------------

	func loadSettings() async {
		await fetch { settings = try await api.get("/api/v1/settings") }
	}

	func updateProfile(_ object: [String: Any]) async -> Bool {
		await change("Profil kaydedildi") {
			let _: ActionOK = try await api.patch("/api/v1/settings/profile", body: payload(object))
			me = try await api.get("/api/v1/me")
			await loadSettings()
		}
	}

	func changePassword(_ object: [String: Any]) async -> Bool {
		await change("Şifre değiştirildi") {
			let result: PasswordResponse = try await api.post("/api/v1/settings/password", body: payload(object))
			guard let fresh = result.token, !fresh.isEmpty else { return }
			token = fresh
			Keychain.save(fresh)
			// The old stream was opened with a session that no longer exists.
			liveTask?.cancel()
			liveTask = nil
			connectLive()
		}
	}

	func saveAgentSettings(_ object: [String: Any]) async -> Bool {
		await change("Ajan ayarları kaydedildi") {
			let _: ActionOK = try await api.patch("/api/v1/settings/agent", body: payload(object))
			await loadSettings()
		}
	}

	func createUser(_ object: [String: Any]) async -> Bool {
		await change("Kullanıcı oluşturuldu") {
			let _: ActionOK = try await api.post("/api/v1/users", body: payload(object))
			await loadSettings()
		}
	}

	func updateUser(_ id: String, _ object: [String: Any]) async -> Bool {
		await change("Kullanıcı kaydedildi") {
			let _: ActionOK = try await api.patch("/api/v1/users/\(id)", body: payload(object))
			await loadSettings()
		}
	}

	func userAction(_ id: String, _ action: String, _ object: [String: Any] = [:]) async -> Bool {
		let done = switch action {
		case "delete": "Kullanıcı silindi"
		case "lock": "Kullanıcının oturumları kapatıldı"
		default: "Şifre sıfırlandı"
		}
		return await change(done) {
			if action == "delete" {
				let _: ActionOK = try await api.delete("/api/v1/users/\(id)", body: payload(object))
			} else {
				let _: ActionOK = try await api.post("/api/v1/users/\(id)/\(action)", body: payload(object))
			}
			await loadSettings()
		}
	}

	func loadAudit(_ query: AuditQuery? = nil) async {
		if let query { auditQuery = query }
		let q = auditQuery
		await fetch {
			let result: AuditResponse = try await api.get(
				APIClient.path("/api/v1/audit", [
					("q", q.text), ("user", q.user), ("action", q.action), ("target", q.target),
					("from", q.from), ("to", q.to), ("page", pageText(q.page))
				])
			)
			if q == auditQuery { audit = result }
		}
	}

	// -----------------------------------------------------------------------
	// Software
	// -----------------------------------------------------------------------

	func loadSoftware(tab: String? = nil, query: String = "") async {
		if let tab { softwareQuery = (tab, query) }
		let q = softwareQuery
		await fetch {
			let result: SoftwareDetail = try await api.get(
				APIClient.path("/api/v1/software/detail", [("tab", q.tab), ("q", q.text)])
			)
			if q == softwareQuery { softwareDetail = result }
		}
	}

	func savePolicy(_ id: String?, _ object: [String: Any]) async -> Bool {
		await change("Politika kaydedildi") {
			try await save("/api/v1/software/policies", id, object)
			await loadSoftware(tab: "policies")
		}
	}

	func togglePolicy(_ id: String, enabled: Bool) async {
		await change {
			let _: ActionOK = try await api.post("/api/v1/software/policies/\(id)/toggle", body: payload(["enabled": enabled]))
			await loadSoftware(tab: "policies")
		}
	}

	func deletePolicy(_ id: String) async {
		await change("Politika silindi") {
			let _: ActionOK = try await api.delete("/api/v1/software/policies/\(id)")
			await loadSoftware(tab: "policies")
		}
	}

	// -----------------------------------------------------------------------
	// Scripts
	// -----------------------------------------------------------------------

	func loadScripts() async {
		await fetch { scripts = try await api.get("/api/v1/scripts") }
	}

	func loadScript(id: String) async {
		if scriptDetail?.id != id { scriptDetail = nil }
		await fetch { scriptDetail = try await api.get("/api/v1/scripts/\(id)") }
	}

	func saveScript(_ id: String?, _ object: [String: Any]) async -> String? {
		var saved: String?
		await change("Betik kaydedildi") {
			saved = try await save("/api/v1/scripts", id, object)
			await loadScripts()
			if let saved { await loadScript(id: saved) }
		}
		return saved
	}

	func deleteScript(_ id: String) async -> Bool {
		await change("Betik silindi") {
			let _: ActionOK = try await api.delete("/api/v1/scripts/\(id)")
			await loadScripts()
		}
	}

	func seedScripts() async {
		await change("Örnek betikler eklendi") {
			let _: ActionOK = try await api.post("/api/v1/scripts/seed")
			await loadScripts()
		}
	}

	// -----------------------------------------------------------------------
	// Automation & power schedules
	// -----------------------------------------------------------------------

	func loadAutomation() async {
		await fetch {
			async let rows: [AutomationRow] = api.get("/api/v1/automations")
			async let plans: [ScheduleRow] = api.get("/api/v1/schedules")
			automations = try await rows
			schedules = try await plans
		}
	}

	func loadAutomationOptions() async {
		guard can("manage_alerts") else { return }
		await fetch { automationOptions = try await api.get("/api/v1/automations/options") }
	}

	func toggleAutomation(id: String, enabled: Bool) async {
		await change {
			_ = try await api.toggleAutomation(id: id, enabled: enabled)
			await loadAutomation()
		}
	}

	func saveAutomation(_ id: String?, _ object: [String: Any]) async -> Bool {
		await change("Otomasyon kaydedildi") {
			try await save("/api/v1/automations", id, object)
			await loadAutomation()
		}
	}

	func deleteAutomation(_ id: String) async {
		await change("Otomasyon silindi") {
			let _: ActionOK = try await api.delete("/api/v1/automations/\(id)")
			await loadAutomation()
		}
	}

	func runAutomation(_ id: String) async {
		await change("Otomasyon çalıştırıldı") {
			let _: ActionOK = try await api.post("/api/v1/automations/\(id)/run")
			await loadAutomation()
		}
	}

	func loadScheduleOptions() async {
		await fetch { scheduleOptions = try await api.get("/api/v1/schedules/options") }
	}

	func loadEffectiveSchedule(_ boardId: String?) async {
		guard let boardId, !boardId.isEmpty else { effectiveSchedule = nil; return }
		await fetch {
			effectiveSchedule = try await api.get(APIClient.path("/api/v1/schedules/effective", [("board", boardId)]))
		}
	}

	func toggleSchedule(id: String, enabled: Bool) async {
		await change {
			_ = try await api.toggleSchedule(id: id, enabled: enabled)
			await reloadSchedules()
		}
	}

	func saveSchedule(_ id: String?, _ object: [String: Any]) async -> Bool {
		await change("Güç takvimi kaydedildi") {
			try await save("/api/v1/schedules", id, object)
			await reloadSchedules()
		}
	}

	func deleteSchedule(_ id: String) async {
		await change("Güç takvimi silindi") {
			let _: ActionOK = try await api.delete("/api/v1/schedules/\(id)")
			await reloadSchedules()
		}
	}

	private func reloadSchedules() async {
		await loadAutomation()
		if let board = effectiveSchedule?.device?.id { await loadEffectiveSchedule(board) }
	}

	// -----------------------------------------------------------------------
	// Schools
	// -----------------------------------------------------------------------

	func loadSchools() async {
		await fetch { schools = try await api.get("/api/v1/schools") }
	}

	func loadSchool(_ id: String) async {
		if schoolDetail?.school?.id != id { schoolDetail = nil }
		await fetch { schoolDetail = try await api.get("/api/v1/schools/\(id)") }
	}

	func saveSchool(_ id: String?, _ object: [String: Any]) async -> String? {
		var saved: String?
		await change("Okul kaydedildi") {
			saved = try await save("/api/v1/schools", id, object)
			await loadSchools()
			if id != nil, let saved { await loadSchool(saved) }
		}
		return saved
	}

	func deleteSchool(_ id: String) async -> Bool {
		await change("Okul silindi") {
			let _: ActionOK = try await api.delete("/api/v1/schools/\(id)")
			await loadSchools()
		}
	}

	func saveRoom(_ schoolId: String, _ roomId: String?, _ object: [String: Any]) async -> Bool {
		await change("Sınıf kaydedildi") {
			try await save("/api/v1/schools/\(schoolId)/rooms", roomId, object)
			await loadSchool(schoolId)
		}
	}

	func deleteRoom(_ schoolId: String, _ roomId: String) async {
		await change("Sınıf silindi") {
			let _: ActionOK = try await api.delete("/api/v1/schools/\(schoolId)/rooms/\(roomId)")
			await loadSchool(schoolId)
		}
	}

	func saveGroup(_ schoolId: String, _ groupId: String?, _ object: [String: Any]) async -> Bool {
		await change("Grup kaydedildi") {
			try await save("/api/v1/schools/\(schoolId)/groups", groupId, object)
			await loadSchool(schoolId)
		}
	}

	func deleteGroup(_ schoolId: String, _ groupId: String) async {
		await change("Grup silindi") {
			let _: ActionOK = try await api.delete("/api/v1/schools/\(schoolId)/groups/\(groupId)")
			await loadSchool(schoolId)
		}
	}

	func assignBoards(_ schoolId: String, _ object: [String: Any]) async -> Bool {
		await change("Tahtalar kaydedildi") {
			let _: ActionOK = try await api.post("/api/v1/schools/\(schoolId)/assign", body: payload(object))
			await loadSchool(schoolId)
		}
	}
}
