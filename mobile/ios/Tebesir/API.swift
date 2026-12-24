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

	/// Why an address cannot be used, or nil. The password and the session token go to this server,
	/// so plain HTTP is accepted only on the local network (development).
	static func problem(_ value: String) -> String? {
		guard let url = URL(string: normalize(value)), let host = url.host, !host.isEmpty else {
			return "Geçerli bir sunucu adresi girin."
		}
		if url.scheme == "http" && !isLocal(host) {
			return "Sunucu adresi https:// ile başlamalı."
		}
		return nil
	}

	private static func isLocal(_ host: String) -> Bool {
		if host == "localhost" || host == "::1" || host.hasSuffix(".local") { return true }
		let parts = host.split(separator: ".").compactMap { UInt8($0) }
		guard parts.count == 4, host.split(separator: ".").count == 4 else { return false }
		switch (parts[0], parts[1]) {
		case (127, _), (10, _), (192, 168), (169, 254): return true
		case (172, 16...31): return true
		default: return false
		}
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

	/// Appends a query string. Empty values are left out, so callers can pass filters as they are.
	static func path(_ base: String, _ query: [(String, String)]) -> String {
		var parts = URLComponents()
		parts.queryItems = query.filter { !$0.1.isEmpty }.map { URLQueryItem(name: $0.0, value: $0.1) }
		// URLComponents leaves "+" alone, but servers read it as a space.
		guard let encoded = parts.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B"),
			!encoded.isEmpty
		else { return base }
		return "\(base)?\(encoded)"
	}

	private func makeRequest(_ path: String, method: String) throws -> URLRequest {
		guard let url = URL(string: path, relativeTo: APIClient.baseURL) else {
			throw APIError(status: 0, message: "Geçersiz adres")
		}
		var req = URLRequest(url: url)
		req.httpMethod = method
		req.setValue("application/json", forHTTPHeaderField: "accept")
		if let token, !token.isEmpty {
			req.setValue("Bearer \(token)", forHTTPHeaderField: "authorization")
		}
		return req
	}

	private func request<T: Decodable>(
		_ path: String,
		method: String = "GET",
		body: Data? = nil
	) async throws -> T {
		var req = try makeRequest(path, method: method)
		if let body {
			req.httpBody = body
			req.setValue("application/json; charset=utf-8", forHTTPHeaderField: "content-type")
		}
		return try await perform(path) { try await URLSession.shared.data(for: req) }
	}

	private func perform<T: Decodable>(
		_ path: String,
		_ send: () async throws -> (Data, URLResponse)
	) async throws -> T {
		do {
			let (data, response) = try await send()
			guard let http = response as? HTTPURLResponse else {
				throw APIError(status: 0, message: "Sunucu yanıtı okunamadı")
			}
			guard (200..<300).contains(http.statusCode) else {
				let message = (try? JSONDecoder().decode(APIErrorBody.self, from: data).error)
					?? "Sunucu isteği tamamlayamadı (HTTP \(http.statusCode))."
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
		} catch is CancellationError {
			throw CancellationError()
		} catch let error as URLError where error.code == .cancelled {
			// The screen went away while loading; that is not a network failure.
			throw CancellationError()
		} catch let error as URLError where error.code == .timedOut {
			throw APIError(status: 0, message: "Sunucu zamanında yanıt vermedi")
		} catch {
			throw APIError(status: 0, message: "Sunucuya ulaşılamadı")
		}
	}

	/// Uploads one file as multipart/form-data. The body is written to disk first, so a 95 MB file
	/// never has to fit in memory.
	func upload<T: Decodable>(_ path: String, file: URL) async throws -> T {
		let boundary = "tebesir-\(UUID().uuidString)"
		let body = FileManager.default.temporaryDirectory.appendingPathComponent(boundary)
		defer { try? FileManager.default.removeItem(at: body) }
		do {
			try Self.writeMultipart(file: file, boundary: boundary, to: body)
		} catch {
			throw APIError(status: 0, message: "Dosya okunamadı")
		}
		var req = try makeRequest(path, method: "POST")
		req.timeoutInterval = 600
		req.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "content-type")
		return try await perform(path) { try await URLSession.shared.upload(for: req, fromFile: body) }
	}

	private static func writeMultipart(file: URL, boundary: String, to target: URL) throws {
		let scoped = file.startAccessingSecurityScopedResource()
		defer { if scoped { file.stopAccessingSecurityScopedResource() } }
		let input = try FileHandle(forReadingFrom: file)
		defer { try? input.close() }
		_ = FileManager.default.createFile(atPath: target.path, contents: nil)
		let output = try FileHandle(forWritingTo: target)
		defer { try? output.close() }
		let name = file.lastPathComponent
			.replacingOccurrences(of: "\"", with: "%22")
			.components(separatedBy: .newlines).joined(separator: " ")
		try output.write(contentsOf: Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(name)\"\r\nContent-Type: application/octet-stream\r\n\r\n".utf8))
		while let chunk = try input.read(upToCount: 1 << 20), !chunk.isEmpty {
			try output.write(contentsOf: chunk)
		}
		try output.write(contentsOf: Data("\r\n--\(boundary)--\r\n".utf8))
	}

	/// Opens the live event stream. The server pings well within the timeout.
	func events() async throws -> (URLSession.AsyncBytes, Int) {
		var req = try makeRequest("/api/v1/stream", method: "GET")
		req.setValue("text/event-stream", forHTTPHeaderField: "accept")
		req.timeoutInterval = 90
		let (bytes, response) = try await URLSession.shared.bytes(for: req)
		return (bytes, (response as? HTTPURLResponse)?.statusCode ?? 0)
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

	func sendCommand(
		deviceIds: [String],
		kind: String,
		args: [String: JSONValue],
		name: String?
	) async throws -> CommandResponse {
		let request = CommandRequest(
			kind: kind,
			args: args,
			target: CommandTarget(deviceIds: deviceIds),
			name: name
		)
		return try await post("/api/v1/commands", body: try encoder.encode(request))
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

	@discardableResult
	static func save(_ token: String) -> Bool {
		delete()
		let data = Data(token.utf8)
		let query: [String: Any] = [
			kSecClass as String: kSecClassGenericPassword,
			kSecAttrService as String: service,
			kSecAttrAccount as String: account,
			kSecValueData as String: data,
			kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
		]
		return SecItemAdd(query as CFDictionary, nil) == errSecSuccess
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
