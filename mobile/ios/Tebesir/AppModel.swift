import Foundation
import Observation

@MainActor
@Observable
final class AppModel {
	var token: String?
	var me: Me?
	var error: String?
	var busy = false
	var loading = false

	var overview: Overview?
	var devices: DevicesResponse?
	var device: DeviceDetail?
	var alerts: AlertsResponse?
	var automations: [AutomationRow] = []
	var schedules: [ScheduleRow] = []
	var jobs: JobsResponse?
	var jobDetail: JobDetailResponse?
	var schools: SchoolsResponse?
	var software: SoftwareResponse?
	var scripts: [ScriptRow] = []
	var scriptDetail: ScriptDetail?
	var audit: AuditResponse?
	var users: [UserRow] = []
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

	private var currentDeviceId: String?
	private var currentRange = "6h"
	private var liveTask: Task<Void, Never>?
	private var liveRefresh: Task<Void, Never>?

	init() {
		token = Keychain.load()
		#if DEBUG
		debugRoute = ProcessInfo.processInfo.environment["TEBESIR_ROUTE"]
		#endif
		#if DEBUG
		// Test hook: lets the simulator be driven without typing credentials.
		if token == nil,
			let injected = ProcessInfo.processInfo.environment["TEBESIR_TOKEN"],
			!injected.isEmpty
		{
			token = injected
			Keychain.save(injected)
		}
		#endif
		if token != nil {
			Task { await bootstrap() }
		}
	}

	private var api: APIClient { APIClient(token: token) }

	/// `quiet` is for automatic refreshes: show no alert, but still sign out on 401.
	private func handle(_ err: Error, quiet: Bool = false) {
		if let apiError = err as? APIError {
			if apiError.status == 401 {
				signOut()
				return
			}
			if !quiet { error = apiError.message }
		} else if !quiet {
			error = "Sunucuya ulaşılamadı"
		}
	}

	func clearError() {
		error = nil
	}

	func bootstrap() async {
		guard token != nil else { return }
		do {
			me = try await api.get("/api/v1/me")
			await loadOverview()
			connectLive()
		} catch {
			handle(error)
		}
	}

	func login(email: String, password: String) async {
		guard !busy else { return }
		busy = true
		error = nil
		defer { busy = false }
		do {
			let res = try await APIClient().login(email: email, password: password)
			guard let newToken = res.token, !newToken.isEmpty else {
				throw APIError(status: 401, message: "Giriş başarısız")
			}
			token = newToken
			Keychain.save(newToken)
			me = try await api.get("/api/v1/me")
			await loadOverview()
			connectLive()
		} catch {
			handle(error)
		}
	}

	func signOut() {
		liveTask?.cancel()
		liveTask = nil
		liveRefresh?.cancel()
		liveRefresh = nil
		Keychain.delete()
		token = nil
		me = nil
		overview = nil
		devices = nil
		device = nil
		alerts = nil
		automations = []
		schedules = []
		jobs = nil
		jobDetail = nil
		schools = nil
		software = nil
		scripts = []
		scriptDetail = nil
		audit = nil
		users = []
		enrollment = nil
		settings = nil
		alertMeta = nil
		automationOptions = nil
		scheduleOptions = nil
		effectiveSchedule = nil
		softwareDetail = nil
		schoolDetail = nil
	}

	func loadOverview(quiet: Bool = false) async {
		do { overview = try await api.get("/api/v1/overview") } catch { handle(error, quiet: quiet) }
	}

	func loadDevices(query: String = "", status: String = "", page: Int = 1) async {
		loading = true
		defer { loading = false }
		var parts: [String] = []
		if !query.isEmpty,
			let encoded = query.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed)
		{
			parts.append("q=\(encoded)")
		}
		if !status.isEmpty { parts.append("status=\(status)") }
		if page > 1 { parts.append("page=\(page)") }
		let path = parts.isEmpty ? "/api/v1/devices" : "/api/v1/devices?\(parts.joined(separator: "&"))"
		do { devices = try await api.get(path) } catch { handle(error) }
	}

	func loadDevice(id: String, range: String = "6h", quiet: Bool = false) async {
		currentDeviceId = id
		currentRange = range
		loading = true
		defer { loading = false }
		do { device = try await api.get("/api/v1/devices/\(id)?range=\(range)") } catch { handle(error, quiet: quiet) }
	}

	func loadAlerts(tab: String = "active", severity: String = "", quiet: Bool = false) async {
		loading = true
		defer { loading = false }
		var parts = ["tab=\(tab)"]
		if !severity.isEmpty { parts.append("severity=\(severity)") }
		do { alerts = try await api.get("/api/v1/alerts?\(parts.joined(separator: "&"))") } catch { handle(error, quiet: quiet) }
	}

	func acknowledge(_ ids: [String]) async {
		guard !ids.isEmpty else { return }
		do {
			_ = try await api.acknowledge(ids: ids)
			await loadAlerts()
			await loadOverview()
		} catch { handle(error) }
	}

	func deleteAlerts(_ ids: [String]) async {
		guard !ids.isEmpty else { return }
		do {
			_ = try await api.deleteAlerts(ids: ids)
			await loadAlerts()
			await loadOverview()
		} catch { handle(error) }
	}

	func loadAutomation() async {
		loading = true
		defer { loading = false }
		do {
			automations = try await api.get("/api/v1/automations")
			schedules = try await api.get("/api/v1/schedules")
		} catch { handle(error) }
	}

	func toggleAutomation(id: String, enabled: Bool) async {
		do {
			_ = try await api.toggleAutomation(id: id, enabled: enabled)
			await loadAutomation()
		} catch { handle(error) }
	}

	func toggleSchedule(id: String, enabled: Bool) async {
		do {
			_ = try await api.toggleSchedule(id: id, enabled: enabled)
			await loadAutomation()
		} catch { handle(error) }
	}

	func loadJobs(page: Int = 1) async {
		loading = true
		defer { loading = false }
		let path = page > 1 ? "/api/v1/jobs?page=\(page)" : "/api/v1/jobs"
		do { jobs = try await api.get(path) } catch { handle(error) }
	}

	func loadJob(id: String) async {
		loading = true
		defer { loading = false }
		do { jobDetail = try await api.get("/api/v1/jobs/\(id)") } catch { handle(error) }
	}

	func loadSchools() async {
		do { schools = try await api.get("/api/v1/schools") } catch { handle(error) }
	}

	func loadMore() async {
		loading = true
		defer { loading = false }
		do {
			schools = try await api.get("/api/v1/schools")
			software = try await api.get("/api/v1/software")
			if me?.can("manage_scripts") == true || me?.can("manage_software") == true {
				scripts = try await api.get("/api/v1/scripts")
			}
			if me?.can("audit") == true {
				audit = try await api.get("/api/v1/audit")
			}
			if me?.can("manage_users") == true {
				users = try await api.get("/api/v1/users")
			}
		} catch { handle(error) }
	}

	func loadAudit(page: Int = 1) async {
		loading = true
		defer { loading = false }
		let path = page > 1 ? "/api/v1/audit?page=\(page)" : "/api/v1/audit"
		do { audit = try await api.get(path) } catch { handle(error) }
	}

	func loadScript(id: String) async {
		do { scriptDetail = try await api.get("/api/v1/scripts/\(id)") } catch { handle(error) }
	}

	func loadCommandOptions() async {
		do { commandOptions = try await api.get("/api/v1/commands/options") } catch { handle(error) }
	}

	func sendCommand(deviceId: String, kind: String, args: [String: JSONValue] = [:]) async {
		do {
			_ = try await api.sendCommand(deviceId: deviceId, kind: kind, args: args)
			await loadDevice(id: deviceId)
		} catch { handle(error) }
	}

	// -----------------------------------------------------------------------
	// Live updates (SSE)
	// -----------------------------------------------------------------------

	func connectLive() {
		guard liveTask == nil, let token, !token.isEmpty else { return }
		liveTask = Task { [weak self] in
			while !Task.isCancelled {
				guard let self, let current = self.token else { return }
				do {
					var request = URLRequest(url: URL(string: "/api/v1/stream", relativeTo: APIClient.baseURL)!)
					request.setValue("text/event-stream", forHTTPHeaderField: "accept")
					request.setValue("Bearer \(current)", forHTTPHeaderField: "authorization")
					let (bytes, response) = try await URLSession.shared.bytes(for: request)
					guard (response as? HTTPURLResponse)?.statusCode == 200 else {
						try await Task.sleep(for: .seconds(5))
						continue
					}
					for try await line in bytes.lines {
						if Task.isCancelled { return }
						guard line.hasPrefix("data: ") else { continue }
						self.scheduleLiveRefresh(line.dropFirst(6))
					}
				} catch {
					if Task.isCancelled { return }
				}
				try? await Task.sleep(for: .seconds(4))
			}
		}
	}

	private func scheduleLiveRefresh(_ payload: Substring) {
		// Coalesce a burst without starving the refresh: with a busy fleet the events arrive
		// faster than 900 ms, and cancelling/re-arming on every one meant the screen never
		// refreshed at all.
		guard liveRefresh == nil else { return }
		let data = Data(payload.utf8)
		let deviceId = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["deviceId"] as? String
		liveRefresh = Task { [weak self] in
			try? await Task.sleep(for: .milliseconds(900))
			guard let self, !Task.isCancelled else { return }
			await self.loadOverview(quiet: true)
			if let deviceId, deviceId == self.currentDeviceId {
				await self.loadDevice(id: deviceId, range: self.currentRange, quiet: true)
			}
			if !(self.alerts?.items ?? []).isEmpty {
				await self.loadAlerts(quiet: true)
			}
			self.liveRefresh = nil
		}
	}

	// -----------------------------------------------------------------------
	// Small JSON helpers
	// -----------------------------------------------------------------------

	private func payload(_ object: [String: Any]) throws -> Data {
		try JSONSerialization.data(withJSONObject: object, options: [])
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

	func deviceAction(_ deviceId: String, _ object: [String: Any]) async {
		do {
			let _: ActionOK = try await api.post("/api/v1/devices/\(deviceId)/action", body: payload(object))
			await loadDevice(id: deviceId, range: currentRange)
			await loadOverview()
		} catch { handle(error) }
	}

	func jobAction(_ jobId: String, _ action: String) async {
		do {
			let _: ActionOK = try await api.post("/api/v1/jobs/\(jobId)/\(action)")
			await loadJob(id: jobId)
		} catch { handle(error) }
	}

	// -----------------------------------------------------------------------
	// Enrollment
	// -----------------------------------------------------------------------

	func loadEnrollment() async {
		do { enrollment = try await api.get("/api/v1/enrollment") } catch { handle(error) }
	}

	func createEnrollment(_ object: [String: Any]) async -> CreatedEnrollment? {
		do {
			let created: CreatedEnrollment = try await api.post("/api/v1/enrollment", body: payload(object))
			await loadEnrollment()
			return created
		} catch {
			handle(error)
			return nil
		}
	}

	func revokeEnrollment(_ id: String) async {
		do {
			let _: ActionOK = try await api.post("/api/v1/enrollment/\(id)/revoke")
			await loadEnrollment()
		} catch { handle(error) }
	}

	// -----------------------------------------------------------------------
	// Settings & users
	// -----------------------------------------------------------------------

	func loadSettings() async {
		do { settings = try await api.get("/api/v1/settings") } catch { handle(error) }
	}

	func updateProfile(_ object: [String: Any]) async {
		do {
			let _: ActionOK = try await api.patch("/api/v1/settings/profile", body: payload(object))
			me = try await api.get("/api/v1/me")
			await loadSettings()
		} catch { handle(error) }
	}

	func changePassword(_ object: [String: Any]) async -> Bool {
		do {
			let _: ActionOK = try await api.post("/api/v1/settings/password", body: payload(object))
			return true
		} catch {
			handle(error)
			return false
		}
	}

	func saveAgentSettings(_ object: [String: Any]) async {
		do {
			let _: ActionOK = try await api.patch("/api/v1/settings/agent", body: payload(object))
			await loadSettings()
		} catch { handle(error) }
	}

	func createUser(_ object: [String: Any]) async -> Bool {
		do {
			let _: ActionOK = try await api.post("/api/v1/users", body: payload(object))
			await loadSettings()
			return true
		} catch {
			handle(error)
			return false
		}
	}

	func updateUser(_ id: String, _ object: [String: Any]) async -> Bool {
		do {
			let _: ActionOK = try await api.patch("/api/v1/users/\(id)", body: payload(object))
			await loadSettings()
			return true
		} catch {
			handle(error)
			return false
		}
	}

	func userAction(_ id: String, _ action: String, _ object: [String: Any] = [:]) async -> Bool {
		do {
			if action == "delete" {
				let _: ActionOK = try await api.delete("/api/v1/users/\(id)", body: payload(object))
			} else {
				let _: ActionOK = try await api.post("/api/v1/users/\(id)/\(action)", body: payload(object))
			}
			await loadSettings()
			return true
		} catch {
			handle(error)
			return false
		}
	}

	// -----------------------------------------------------------------------
	// Alert rules & channels
	// -----------------------------------------------------------------------

	func loadAlertMeta() async {
		do { alertMeta = try await api.get("/api/v1/alerts/meta") } catch { handle(error) }
	}

	func saveRule(_ id: String?, _ object: [String: Any]) async -> Bool {
		do {
			if let id {
				let _: ActionOK = try await api.patch("/api/v1/alerts/rules/\(id)", body: payload(object))
			} else {
				let _: ActionOK = try await api.post("/api/v1/alerts/rules", body: payload(object))
			}
			await loadAlertMeta()
			await loadAlerts()
			return true
		} catch {
			handle(error)
			return false
		}
	}

	func toggleRule(_ id: String, enabled: Bool) async {
		do {
			let _: ActionOK = try await api.post("/api/v1/alerts/rules/\(id)/toggle", body: payload(["enabled": enabled]))
			await loadAlertMeta()
		} catch { handle(error) }
	}

	func deleteRule(_ id: String) async {
		do {
			let _: ActionOK = try await api.delete("/api/v1/alerts/rules/\(id)")
			await loadAlertMeta()
		} catch { handle(error) }
	}

	func saveChannel(_ id: String?, _ object: [String: Any]) async -> Bool {
		do {
			if let id {
				let _: ActionOK = try await api.patch("/api/v1/alerts/channels/\(id)", body: payload(object))
			} else {
				let _: ActionOK = try await api.post("/api/v1/alerts/channels", body: payload(object))
			}
			await loadAlertMeta()
			return true
		} catch {
			handle(error)
			return false
		}
	}

	func deleteChannel(_ id: String) async {
		do {
			let _: ActionOK = try await api.delete("/api/v1/alerts/channels/\(id)")
			await loadAlertMeta()
		} catch { handle(error) }
	}

	// -----------------------------------------------------------------------
	// Software
	// -----------------------------------------------------------------------

	func loadSoftware(tab: String = "updates", query: String = "") async {
		var path = "/api/v1/software/detail?tab=\(tab)"
		if !query.isEmpty,
			let encoded = query.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed)
		{
			path += "&q=\(encoded)"
		}
		do { softwareDetail = try await api.get(path) } catch { handle(error) }
	}

	func savePolicy(_ id: String?, _ object: [String: Any]) async -> Bool {
		do {
			if let id {
				let _: ActionOK = try await api.patch("/api/v1/software/policies/\(id)", body: payload(object))
			} else {
				let _: ActionOK = try await api.post("/api/v1/software/policies", body: payload(object))
			}
			await loadSoftware(tab: "policies")
			return true
		} catch {
			handle(error)
			return false
		}
	}

	func togglePolicy(_ id: String, enabled: Bool) async {
		do {
			let _: ActionOK = try await api.post("/api/v1/software/policies/\(id)/toggle", body: payload(["enabled": enabled]))
			await loadSoftware(tab: "policies")
		} catch { handle(error) }
	}

	func deletePolicy(_ id: String) async {
		do {
			let _: ActionOK = try await api.delete("/api/v1/software/policies/\(id)")
			await loadSoftware(tab: "policies")
		} catch { handle(error) }
	}

	// -----------------------------------------------------------------------
	// Scripts
	// -----------------------------------------------------------------------

	func saveScript(_ id: String?, _ object: [String: Any]) async -> String? {
		do {
			let result: IDResponse
			if let id {
				result = try await api.patch("/api/v1/scripts/\(id)", body: payload(object))
			} else {
				result = try await api.post("/api/v1/scripts", body: payload(object))
			}
			await loadMore()
			let scriptId = id ?? result.id
			if let scriptId { await loadScript(id: scriptId) }
			return scriptId
		} catch {
			handle(error)
			return nil
		}
	}

	func deleteScript(_ id: String) async -> Bool {
		do {
			let _: ActionOK = try await api.delete("/api/v1/scripts/\(id)")
			await loadMore()
			return true
		} catch {
			handle(error)
			return false
		}
	}

	func seedScripts() async {
		do {
			let _: ActionOK = try await api.post("/api/v1/scripts/seed")
			await loadMore()
		} catch { handle(error) }
	}

	// -----------------------------------------------------------------------
	// Automation & power schedules
	// -----------------------------------------------------------------------

	func loadAutomationOptions() async {
		do { automationOptions = try await api.get("/api/v1/automations/options") } catch { handle(error) }
	}

	func saveAutomation(_ id: String?, _ object: [String: Any]) async -> Bool {
		do {
			if let id {
				let _: ActionOK = try await api.patch("/api/v1/automations/\(id)", body: payload(object))
			} else {
				let _: ActionOK = try await api.post("/api/v1/automations", body: payload(object))
			}
			await loadAutomation()
			return true
		} catch {
			handle(error)
			return false
		}
	}

	func deleteAutomation(_ id: String) async {
		do {
			let _: ActionOK = try await api.delete("/api/v1/automations/\(id)")
			await loadAutomation()
		} catch { handle(error) }
	}

	func runAutomation(_ id: String) async {
		do {
			let _: ActionOK = try await api.post("/api/v1/automations/\(id)/run")
			await loadAutomation()
			await loadOverview()
		} catch { handle(error) }
	}

	func loadScheduleOptions() async {
		do { scheduleOptions = try await api.get("/api/v1/schedules/options") } catch { handle(error) }
	}

	func loadEffectiveSchedule(_ boardId: String?) async {
		guard let boardId, !boardId.isEmpty else { effectiveSchedule = nil; return }
		do { effectiveSchedule = try await api.get("/api/v1/schedules/effective?board=\(boardId)") } catch { handle(error) }
	}

	func saveSchedule(_ id: String?, _ object: [String: Any]) async -> Bool {
		do {
			if let id {
				let _: ActionOK = try await api.patch("/api/v1/schedules/\(id)", body: payload(object))
			} else {
				let _: ActionOK = try await api.post("/api/v1/schedules", body: payload(object))
			}
			await loadAutomation()
			await loadEffectiveSchedule(effectiveSchedule?.device?.id)
			return true
		} catch {
			handle(error)
			return false
		}
	}

	func deleteSchedule(_ id: String) async {
		do {
			let _: ActionOK = try await api.delete("/api/v1/schedules/\(id)")
			await loadAutomation()
		} catch { handle(error) }
	}

	// -----------------------------------------------------------------------
	// Schools
	// -----------------------------------------------------------------------

	func loadSchool(_ id: String) async {
		do { schoolDetail = try await api.get("/api/v1/schools/\(id)") } catch { handle(error) }
	}

	func saveSchool(_ id: String?, _ object: [String: Any]) async -> String? {
		do {
			let result: IDResponse
			if let id {
				result = try await api.patch("/api/v1/schools/\(id)", body: payload(object))
			} else {
				result = try await api.post("/api/v1/schools", body: payload(object))
			}
			await loadMore()
			let schoolId = id ?? result.id
			if let schoolId { await loadSchool(schoolId) }
			return schoolId
		} catch {
			handle(error)
			return nil
		}
	}

	func saveRoom(_ schoolId: String, _ roomId: String?, _ object: [String: Any]) async -> Bool {
		do {
			if let roomId {
				let _: ActionOK = try await api.patch("/api/v1/schools/\(schoolId)/rooms/\(roomId)", body: payload(object))
			} else {
				let _: ActionOK = try await api.post("/api/v1/schools/\(schoolId)/rooms", body: payload(object))
			}
			await loadSchool(schoolId)
			return true
		} catch {
			handle(error)
			return false
		}
	}

	func deleteRoom(_ schoolId: String, _ roomId: String) async {
		do {
			let _: ActionOK = try await api.delete("/api/v1/schools/\(schoolId)/rooms/\(roomId)")
			await loadSchool(schoolId)
		} catch { handle(error) }
	}

	func saveGroup(_ schoolId: String, _ groupId: String?, _ object: [String: Any]) async -> Bool {
		do {
			if let groupId {
				let _: ActionOK = try await api.patch("/api/v1/schools/\(schoolId)/groups/\(groupId)", body: payload(object))
			} else {
				let _: ActionOK = try await api.post("/api/v1/schools/\(schoolId)/groups", body: payload(object))
			}
			await loadSchool(schoolId)
			return true
		} catch {
			handle(error)
			return false
		}
	}

	func deleteGroup(_ schoolId: String, _ groupId: String) async {
		do {
			let _: ActionOK = try await api.delete("/api/v1/schools/\(schoolId)/groups/\(groupId)")
			await loadSchool(schoolId)
		} catch { handle(error) }
	}

	func assignBoards(_ schoolId: String, _ object: [String: Any]) async {
		do {
			let _: ActionOK = try await api.post("/api/v1/schools/\(schoolId)/assign", body: payload(object))
			await loadSchool(schoolId)
		} catch { handle(error) }
	}
}
