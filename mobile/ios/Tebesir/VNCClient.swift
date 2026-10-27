import Foundation
import UIKit

/// Minimal RFB 3.3/3.8 client for the native iOS remote-desktop screen.
/// The gateway tunnel is a transparent byte pipe, so this speaks the same protocol as noVNC in
/// the web console. Only Raw, CopyRect and DesktopSize are advertised; x11vnc honours that list.
@MainActor
final class VNCClient: ObservableObject {
	enum Phase: Equatable {
		case connecting
		case connected
		case ended
		case error
	}

	@Published private(set) var phase: Phase = .connecting
	@Published private(set) var status: String?
	@Published private(set) var image: UIImage?
	@Published private(set) var width = 0
	@Published private(set) var height = 0
	@Published private(set) var tick = 0

	var viewOnly: Bool
	private(set) var sessionViewOnly = false

	private let url: URL
	private var task: URLSessionWebSocketTask?
	private var closedByUser = false
	private var terminated = false
	private var queue = ByteQueue()
	private enum Handshake { case version, security, securityResult, clientInit, serverInit, ready }
	private var handshake: Handshake = .version
	private var minor = 8
	private var pixels: [UInt32] = []
	private var lastRender = Date.distantPast
	private var renderScheduled = false

	init(url: URL, viewOnly: Bool) {
		self.url = url
		self.viewOnly = viewOnly
	}

	func connect() {
		phase = .connecting
		status = nil
		closedByUser = false
		terminated = false
		handshake = .version
		queue = ByteQueue()
		var request = URLRequest(url: url)
		request.setValue("binary", forHTTPHeaderField: "Sec-WebSocket-Protocol")
		let task = URLSession.shared.webSocketTask(with: request)
		self.task = task
		task.resume()
		receiveLoop()
	}

	func disconnect() {
		closedByUser = true
		task?.cancel(with: .normalClosure, reason: Data("user".utf8))
		task = nil
		phase = .ended
		status = "Oturum kapandı"
	}

	func setViewOnly(_ value: Bool) {
		viewOnly = value || sessionViewOnly
	}

	/// The gateway ticket can force read-only (RBAC); the local switch then stays off.
	func markServerViewOnly() {
		sessionViewOnly = true
		viewOnly = true
	}

	func sendPointer(x: Int, y: Int, mask: Int) {
		guard !viewOnly, handshake == .ready, width > 0, height > 0 else { return }
		let px = min(max(x, 0), width - 1)
		let py = min(max(y, 0), height - 1)
		let bytes: [UInt8] = [5, UInt8(mask & 0xff), UInt8(px >> 8), UInt8(px & 0xff), UInt8(py >> 8), UInt8(py & 0xff)]
		send(bytes)
	}

	func sendKey(_ keysym: Int, down: Bool) {
		guard !viewOnly, handshake == .ready else { return }
		send([4, down ? 1 : 0, 0, 0, UInt8((keysym >> 24) & 0xff), UInt8((keysym >> 16) & 0xff), UInt8((keysym >> 8) & 0xff), UInt8(keysym & 0xff)])
	}

	func sendChar(_ char: Character, ctrl: Bool = false, alt: Bool = false) {
		guard !viewOnly else { return }
		let scalar = char.unicodeScalars.first?.value ?? 32
		let keysym = scalar >= 32 && scalar <= 126 ? Int(scalar) : 0x01000000 | Int(scalar)
		var mods: [Int] = []
		if ctrl { mods.append(0xFFE3) }
		if alt { mods.append(0xFFE9) }
		mods.forEach { sendKey($0, down: true) }
		sendKey(keysym, down: true)
		sendKey(keysym, down: false)
		mods.reversed().forEach { sendKey($0, down: false) }
	}

	func sendCtrlAltDel() {
		guard !viewOnly else { return }
		let keys = [0xFFE3, 0xFFE9, 0xFFFF]
		keys.forEach { sendKey($0, down: true) }
		keys.reversed().forEach { sendKey($0, down: false) }
	}

	// -----------------------------------------------------------------------
	// Receive / handshake
	// -----------------------------------------------------------------------

	private func receiveLoop() {
		task?.receive { [weak self] result in
			Task { @MainActor in
				guard let self else { return }
				switch result {
				case .success(.data(let data)):
					self.feed(data)
					self.receiveLoop()
				case .success(.string(let text)):
					self.feed(Data(text.utf8))
					self.receiveLoop()
				case .failure(let error):
					self.finishWithError(error)
				@unknown default:
					self.finishWithError(nil)
				}
			}
		}
	}

	private func feed(_ data: Data) {
		queue.append(data)
		do {
			try pump()
		} catch {
			terminated = true
			task?.cancel(with: .goingAway, reason: Data("protocol".utf8))
			phase = .error
			status = error.localizedDescription
		}
	}

	private func pump() throws {
		while true {
			switch handshake {
			case .version:
				guard let banner = queue.take(12) else { return }
				let text = String(decoding: banner, as: UTF8.self)
				let part = text.components(separatedBy: "RFB 003.").last?.prefix(3) ?? "008"
				minor = Int(String(part)) ?? 8
				sendRaw(Data((minor >= 8 ? "RFB 003.008\n" : "RFB 003.003\n").utf8))
				handshake = .security
			case .security:
				if minor >= 8 {
					guard let count = queue.readU8() else { return }
					if count == 0 {
						throw NSError(domain: "VNC", code: 1, userInfo: [NSLocalizedDescriptionKey: readReason() ?? "Sunucu bağlantıyı kapattı"])
					}
					guard let types = queue.take(count) else { return }
					if !types.contains(1) {
						throw NSError(domain: "VNC", code: 1, userInfo: [NSLocalizedDescriptionKey: "Sunucu parola istiyor; tahtada parolasız VNC bekleniyordu"])
					}
					sendRaw(Data([1]))
					handshake = .securityResult
				} else {
					guard let type = queue.readU32() else { return }
					if type != 1 {
						throw NSError(domain: "VNC", code: 1, userInfo: [NSLocalizedDescriptionKey: "Desteklenmeyen VNC güvenlik türü: \(type)"])
					}
					handshake = .clientInit
				}
			case .securityResult:
				guard let result = queue.readU32() else { return }
				if result != 0 {
					throw NSError(domain: "VNC", code: 1, userInfo: [NSLocalizedDescriptionKey: readReason() ?? "VNC kimlik doğrulaması başarısız"])
				}
				handshake = .clientInit
			case .clientInit:
				sendRaw(Data([1]))
				handshake = .serverInit
			case .serverInit:
				guard let header = queue.take(24) else { return }
				let w = Int(header[header.startIndex]) << 8 | Int(header[header.startIndex + 1])
				let h = Int(header[header.startIndex + 2]) << 8 | Int(header[header.startIndex + 3])
				let nameLen = Int(header[header.startIndex + 20]) << 24
					| Int(header[header.startIndex + 21]) << 16
					| Int(header[header.startIndex + 22]) << 8
					| Int(header[header.startIndex + 23])
				guard let name = queue.take(nameLen) else { return }
				guard w > 0, h > 0 else { throw NSError(domain: "VNC", code: 1, userInfo: [NSLocalizedDescriptionKey: "Geçersiz ekran boyutu"]) }
				resize(w, h)
				sendPixelFormat()
				sendEncodings()
				handshake = .ready
				phase = .connected
				_ = String(decoding: name, as: UTF8.self)
				request(incremental: false)
			case .ready:
				if !readMessage() { return }
			}
		}
	}

	private func readMessage() -> Bool {
		queue.mark()
		guard let type = queue.readU8() else {
			queue.reset()
			return false
		}
		switch type {
		case 0:
			guard readFramebuffer() else {
				queue.reset()
				return false
			}
		case 1:
			guard let rest = queue.take(5) else { queue.reset(); return false }
			let count = Int(rest[rest.startIndex + 3]) << 8 | Int(rest[rest.startIndex + 4])
			guard queue.take(count * 6) != nil else { queue.reset(); return false }
		case 2:
			break
		case 3:
			guard let head = queue.take(7) else { queue.reset(); return false }
			let len = Int(head[head.startIndex + 3]) << 24
				| Int(head[head.startIndex + 4]) << 16
				| Int(head[head.startIndex + 5]) << 8
				| Int(head[head.startIndex + 6])
			guard queue.take(len) != nil else { queue.reset(); return false }
		default:
			throwErr("Bilinmeyen RFB mesajı: \(type)")
			return false
		}
		return true
	}

	private func readFramebuffer() -> Bool {
		guard let head = queue.take(3) else { return false }
		let count = Int(head[head.startIndex + 1]) << 8 | Int(head[head.startIndex + 2])
		var full = false
		for _ in 0..<count {
			guard let rect = queue.take(12) else { return false }
			let x = Int(rect[rect.startIndex]) << 8 | Int(rect[rect.startIndex + 1])
			let y = Int(rect[rect.startIndex + 2]) << 8 | Int(rect[rect.startIndex + 3])
			let w = Int(rect[rect.startIndex + 4]) << 8 | Int(rect[rect.startIndex + 5])
			let h = Int(rect[rect.startIndex + 6]) << 8 | Int(rect[rect.startIndex + 7])
			let enc = Int32(bitPattern: UInt32(rect[rect.startIndex + 8]) << 24
				| UInt32(rect[rect.startIndex + 9]) << 16
				| UInt32(rect[rect.startIndex + 10]) << 8
				| UInt32(rect[rect.startIndex + 11]))
			switch enc {
			case 0:
				guard let data = queue.take(w * h * 4) else { return false }
				applyRaw(x: x, y: y, w: w, h: h, data: data)
			case 1:
				guard let data = queue.take(4) else { return false }
				let sx = Int(data[data.startIndex]) << 8 | Int(data[data.startIndex + 1])
				let sy = Int(data[data.startIndex + 2]) << 8 | Int(data[data.startIndex + 3])
				applyCopy(x: x, y: y, w: w, h: h, sx: sx, sy: sy)
			case -223:
				if w > 0, h > 0, w != width || h != height {
					resize(w, h)
					full = true
				}
			default:
				throwErr("Desteklenmeyen VNC kodlaması: \(enc)")
				return false
			}
		}
		request(incremental: !full)
		return true
	}

	private func applyRaw(x: Int, y: Int, w: Int, h: Int, data: ArraySlice<UInt8>) {
		guard x >= 0, y >= 0, x + w <= width, y + h <= height else { return }
		var i = data.startIndex
		for row in 0..<h {
			var p = (y + row) * width + x
			for _ in 0..<w {
				let r = UInt32(data[i + 1])
				let g = UInt32(data[i + 2])
				let b = UInt32(data[i + 3])
				pixels[p] = 0xFF00_0000 | (r << 16) | (g << 8) | b
				p += 1
				i += 4
			}
		}
		scheduleRender()
	}

	private func applyCopy(x: Int, y: Int, w: Int, h: Int, sx: Int, sy: Int) {
		guard x >= 0, y >= 0, sx >= 0, sy >= 0, x + w <= width, y + h <= height, sx + w <= width, sy + h <= height else { return }
		var row = [UInt32](repeating: 0, count: w)
		let range = y > sy ? Array((0..<h).reversed()) : Array(0..<h)
		for dy in range {
			let src = (sy + dy) * width + sx
			row.withUnsafeMutableBufferPointer { dst in
				pixels.withUnsafeBufferPointer { srcBuf in
					dst.baseAddress?.update(from: srcBuf.baseAddress!.advanced(by: src), count: w)
				}
			}
			pixels.withUnsafeMutableBufferPointer { dst in
				row.withUnsafeBufferPointer { srcRow in
					dst.baseAddress?.advanced(by: (y + dy) * width + x).update(from: srcRow.baseAddress!, count: w)
				}
			}
		}
		scheduleRender()
	}

	private func resize(_ w: Int, _ h: Int) {
		width = w
		height = h
		pixels = [UInt32](repeating: 0xFF00_0000, count: w * h)
		scheduleRender(force: true)
	}

	private func scheduleRender(force: Bool = false) {
		let now = Date()
		if !force, now.timeIntervalSince(lastRender) < 0.08 {
			if renderScheduled { return }
			renderScheduled = true
			Task { @MainActor in
				try? await Task.sleep(for: .milliseconds(80))
				self.renderScheduled = false
				self.render()
			}
			return
		}
		render()
	}

	private func render() {
		guard width > 0, height > 0, pixels.count == width * height else { return }
		lastRender = Date()
		var rgba = [UInt8](repeating: 0, count: width * height * 4)
		for i in 0..<pixels.count {
			let p = pixels[i]
			rgba[i * 4] = UInt8((p >> 16) & 0xff)
			rgba[i * 4 + 1] = UInt8((p >> 8) & 0xff)
			rgba[i * 4 + 2] = UInt8(p & 0xff)
			rgba[i * 4 + 3] = 0xff
		}
		guard let provider = CGDataProvider(data: Data(rgba) as CFData),
			let cg = CGImage(
				width: width,
				height: height,
				bitsPerComponent: 8,
				bitsPerPixel: 32,
				bytesPerRow: width * 4,
				space: CGColorSpaceCreateDeviceRGB(),
				bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
				provider: provider,
				decode: nil,
				shouldInterpolate: false,
				intent: .defaultIntent
			)
		else { return }
		image = UIImage(cgImage: cg)
		tick += 1
	}

	// -----------------------------------------------------------------------
	// Outgoing RFB
	// -----------------------------------------------------------------------

	private func sendPixelFormat() {
		var msg = [UInt8](repeating: 0, count: 20)
		msg[4] = 32
		msg[5] = 24
		msg[6] = 1
		msg[7] = 1
		setU16(&msg, 8, 255)
		setU16(&msg, 10, 255)
		setU16(&msg, 12, 255)
		msg[14] = 16
		msg[15] = 8
		msg[16] = 0
		sendRaw(Data(msg))
	}

	private func sendEncodings() {
		var msg = [UInt8](repeating: 0, count: 16)
		msg[0] = 2
		setU16(&msg, 2, 3)
		setI32(&msg, 4, 0)
		setI32(&msg, 8, 1)
		setI32(&msg, 12, -223)
		sendRaw(Data(msg))
	}

	private func request(incremental: Bool) {
		guard handshake == .ready, width > 0, height > 0 else { return }
		var msg = [UInt8](repeating: 0, count: 10)
		msg[0] = 3
		msg[1] = incremental ? 1 : 0
		setU16(&msg, 6, width)
		setU16(&msg, 8, height)
		sendRaw(Data(msg))
	}

	private func readReason() -> String? {
		guard let len = queue.readU32(), let data = queue.take(len) else { return nil }
		return String(decoding: data, as: UTF8.self)
	}

	private func send(_ bytes: [UInt8]) {
		sendRaw(Data(bytes))
	}

	private func sendRaw(_ data: Data) {
		task?.send(.data(data)) { _ in }
	}

	private func finishWithError(_ error: Error?) {
		if closedByUser || terminated { return }
		terminated = true
		phase = .error
		let code = task?.closeCode.rawValue ?? 0
		let reason = task?.closeReason.flatMap { String(data: $0, encoding: .utf8) } ?? ""
		if !reason.isEmpty || code != 0 {
			status = explain(code, reason)
		} else {
			status = error?.localizedDescription ?? "Bağlantı kesildi"
		}
	}

	private func throwErr(_ message: String) {
		terminated = true
		phase = .error
		status = message
	}

	private func explain(_ code: Int, _ reason: String) -> String {
		if code == 1000 || reason == "user" || reason == "browser_closed" { return "Oturum kapandı" }
		if code == 4404 || reason.contains("offline") { return "Tahta çevrimdışı" }
		if code == 4409 { return "Bu tahtada zaten açık bir uzak oturum var" }
		if code == 4401 || code == 4403 { return "Oturum bileti geçersiz" }
		if reason.contains("wayland") { return "Wayland oturumunda uzak masaüstü desteklenmiyor" }
		if code == 4500 || reason.contains("refused") || reason.contains("denied") { return "Tahta bağlantıyı reddetti: \(reason)" }
		return "Bağlantı kesildi: \(reason.isEmpty ? String(code) : reason)"
	}

	private func setU16(_ bytes: inout [UInt8], _ offset: Int, _ value: Int) {
		bytes[offset] = UInt8((value >> 8) & 0xff)
		bytes[offset + 1] = UInt8(value & 0xff)
	}

	private func setI32(_ bytes: inout [UInt8], _ offset: Int, _ value: Int) {
		let v = UInt32(bitPattern: Int32(value))
		bytes[offset] = UInt8((v >> 24) & 0xff)
		bytes[offset + 1] = UInt8((v >> 16) & 0xff)
		bytes[offset + 2] = UInt8((v >> 8) & 0xff)
		bytes[offset + 3] = UInt8(v & 0xff)
	}
}

private struct ByteQueue {
	private var bytes: [UInt8] = []
	private var start = 0
	private var markPos = 0

	mutating func append(_ data: Data) {
		if start > 0, start > 64 * 1024 || start > bytes.count / 2 {
			bytes.removeFirst(start)
			markPos = max(0, markPos - start)
			start = 0
		}
		bytes.append(contentsOf: data)
	}

	mutating func mark() { markPos = start }
	mutating func reset() { start = markPos }

	var available: Int { bytes.count - start }

	mutating func readU8() -> Int? {
		guard available >= 1 else { return nil }
		defer { start += 1 }
		return Int(bytes[start])
	}

	mutating func readU32() -> Int? {
		guard available >= 4 else { return nil }
		let value = Int(bytes[start]) << 24 | Int(bytes[start + 1]) << 16 | Int(bytes[start + 2]) << 8 | Int(bytes[start + 3])
		start += 4
		return value
	}

	mutating func take(_ n: Int) -> ArraySlice<UInt8>? {
		guard n >= 0, available >= n else { return nil }
		let slice = bytes[start..<start + n]
		start += n
		return slice
	}
}
