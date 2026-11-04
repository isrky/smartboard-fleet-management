import Foundation

struct APIError: LocalizedError {
	let status: Int
	let message: String
	var errorDescription: String? { message }
}

/// API base URL. Release builds use the production mobile API host; the login screen can override
/// it on the device and the choice is persisted in UserDefaults.
enum ServerConfig {
	static let defaultBaseURL = "https://tebesir-mobile.isrky.dev"
	private static let key = "mobile.api.url"
	/// The API used to live here. Installs that saved this address would keep failing after the
	/// hostname move, so they are migrated on read.
	private static let legacyHosts: Set<String> = ["mobile-api.isrky.dev"]

	static var baseURLString: String {
		let stored = UserDefaults.standard.string(forKey: key)
		let value = migrate(normalize(stored ?? defaultBaseURL))
		if let stored, stored != value {
			UserDefaults.standard.set(value, forKey: key)
		}
		return value
	}

	static func migrate(_ value: String) -> String {
		guard let host = URL(string: value)?.host, legacyHosts.contains(host) else { return value }
		return defaultBaseURL
	}

	static func save(_ value: String) {
		UserDefaults.standard.set(migrate(normalize(value)), forKey: key)
	}

	static func normalize(_ value: String) -> String {
		var trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
		while trimmed.hasSuffix("/") { trimmed.removeLast() }
		if trimmed.isEmpty { return defaultBaseURL }
		if !trimmed.hasPrefix("http://") && !trimmed.hasPrefix("https://") {
			return "https://\(trimmed)"
		}
		return trimmed
	}

	static var baseURL: URL {
		URL(string: baseURLString) ?? URL(string: defaultBaseURL)!
	}
}

struct APIClient {
	static var baseURL: URL { ServerConfig.baseURL }
	var token: String?

	private let decoder = JSONDecoder()
	private let encoder = JSONEncoder()

	private func request<T: Decodable>(
		_ path: String,
		method: String = "GET",
		body: Data? = nil
	) async throws -> T {
		guard let url = URL(string: path, relativeTo: APIClient.baseURL) else {
			throw APIError(status: 0, message: "Geçersiz adres")
		}
		var req = URLRequest(url: url)
		req.httpMethod = method
		req.setValue("application/json", forHTTPHeaderField: "accept")
		if let token, !token.isEmpty {
			req.setValue("Bearer \(token)", forHTTPHeaderField: "authorization")
		}
		if let body {
			req.httpBody = body
			req.setValue("application/json; charset=utf-8", forHTTPHeaderField: "content-type")
		}
		do {
			let (data, response) = try await URLSession.shared.data(for: req)
			guard let http = response as? HTTPURLResponse else {
				throw APIError(status: 0, message: "Sunucu yanıtı okunamadı")
			}
			guard (200..<300).contains(http.statusCode) else {
				let message = (try? JSONDecoder().decode(APIErrorBody.self, from: data).error) ?? "HTTP \(http.statusCode)"
				throw APIError(status: http.statusCode, message: message)
			}
			do {
				return try decoder.decode(T.self, from: data)
			} catch {
				// A model mismatch is not a network failure; say so and keep the details in the log.
				print("API decode failed for \(path): \(error)")
				throw APIError(status: http.statusCode, message: "Sunucu yanıtı okunamadı")
			}
		} catch let error as APIError {
			throw error
		} catch {
			throw APIError(status: 0, message: "Sunucuya ulaşılamadı")
		}
	}

	func get<T: Decodable>(_ path: String) async throws -> T {
		try await request(path)
	}

	func post<T: Decodable>(_ path: String, body: Data = Data("{}".utf8)) async throws -> T {
		try await request(path, method: "POST", body: body)
	}

	func patch<T: Decodable>(_ path: String, body: Data = Data("{}".utf8)) async throws -> T {
		try await request(path, method: "PATCH", body: body)
	}

	func delete<T: Decodable>(_ path: String, body: Data = Data("{}".utf8)) async throws -> T {
		try await request(path, method: "DELETE", body: body)
	}

	func login(email: String, password: String) async throws -> LoginResponse {
		let body = try encoder.encode(LoginRequest(email: email, password: password))
		return try await request("/api/v1/login", method: "POST", body: body)
	}

	func acknowledge(ids: [String]) async throws -> ActionCount {
		let body = try encoder.encode(IDsRequest(ids: ids))
		return try await post("/api/v1/alerts/ack", body: body)
	}

	func deleteAlerts(ids: [String]) async throws -> ActionCount {
		let body = try encoder.encode(IDsRequest(ids: ids))
		return try await post("/api/v1/alerts/delete", body: body)
	}

	func toggleAutomation(id: String, enabled: Bool) async throws -> ActionCount {
		let body = try encoder.encode(EnabledRequest(enabled: enabled))
		return try await post("/api/v1/automations/\(id)/toggle", body: body)
	}

	func toggleSchedule(id: String, enabled: Bool) async throws -> ActionCount {
		let body = try encoder.encode(EnabledRequest(enabled: enabled))
		return try await post("/api/v1/schedules/\(id)/toggle", body: body)
	}

	func sendCommand(deviceId: String, kind: String, args: [String: JSONValue] = [:]) async throws -> CommandResponse {
		let request = CommandRequest(
			kind: kind,
			args: args,
			target: CommandTarget(deviceIds: [deviceId]),
			name: nil
		)
		let body = try encoder.encode(request)
		return try await post("/api/v1/commands", body: body)
	}

	func remoteTicket(
		deviceId: String,
		terminal: Bool,
		viewOnly: Bool = false,
		scale: String? = nil,
		depth: Int? = nil,
		cols: Int = 80,
		rows: Int = 24
	) async throws -> RemoteTicket {
		let path = terminal
			? "/api/v1/devices/\(deviceId)/terminal"
			: "/api/v1/devices/\(deviceId)/remote"
		let body = try encoder.encode(
			RemoteTicketRequest(
				viewOnly: viewOnly,
				scale: scale,
				depth: depth,
				cols: cols,
				rows: rows
			)
		)
		return try await post(path, body: body)
	}
}

private struct APIErrorBody: Decodable {
	let error: String?
}

private struct IDsRequest: Encodable {
	let ids: [String]
}

private struct EnabledRequest: Encodable {
	let enabled: Bool
}

private struct RemoteTicketRequest: Encodable {
	let viewOnly: Bool
	let scale: String?
	let depth: Int?
	let cols: Int
	let rows: Int
}

enum Keychain {
	private static let service = "tr.edu.tebesir.mobile"
	private static let account = "session"

	static func save(_ token: String) {
		delete()
		let data = Data(token.utf8)
		let query: [String: Any] = [
			kSecClass as String: kSecClassGenericPassword,
			kSecAttrService as String: service,
			kSecAttrAccount as String: account,
			kSecValueData as String: data,
			kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
		]
		SecItemAdd(query as CFDictionary, nil)
	}

	static func load() -> String? {
		let query: [String: Any] = [
			kSecClass as String: kSecClassGenericPassword,
			kSecAttrService as String: service,
			kSecAttrAccount as String: account,
			kSecReturnData as String: true,
			kSecMatchLimit as String: kSecMatchLimitOne
		]
		var result: AnyObject?
		guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
			let data = result as? Data
		else { return nil }
		return String(data: data, encoding: .utf8)
	}

	static func delete() {
		let query: [String: Any] = [
			kSecClass as String: kSecClassGenericPassword,
			kSecAttrService as String: service,
			kSecAttrAccount as String: account
		]
		SecItemDelete(query as CFDictionary)
	}
}
