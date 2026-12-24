import Foundation
import UIKit

/// Small RFB 3.3/3.7/3.8 client for the native remote-desktop screen. The gateway tunnel is a
/// transparent byte pipe, so this speaks the same protocol as noVNC in the web console. Only Raw,
/// CopyRect and DesktopSize are advertised; x11vnc honours that list.
///
/// Reading, decoding and drawing happen on `queue`; `onEvent` is called on the main queue.
final class VNCClient: @unchecked Sendable {
	enum Event {
		case connected
		case frame(UIImage)
		/// The first whole screen has arrived.
		case ready
		case ended(TunnelEnd)
	}

	private struct ProtocolError: Error { let text: String }
	private struct Rect { let x, y, w, h: Int }
	private enum Step {
		case version, security, securityResult, serverInit
		case message
		case rects(left: Int)
		case raw(Rect, row: Int, left: Int)
	}

	private let url: URL
	private let deep: Bool
	private let onEvent: (Event) -> Void
	private let queue = DispatchQueue(label: "tr.edu.tebesir.vnc", qos: .userInitiated)
	private var socket: TunnelSocket?

	private var viewOnly: Bool
	private var live = false
	private var input = ByteQueue()
	private var step = Step.version
	private var minor = 8
	private var width = 0
	private var height = 0
	/// 0RGB, exactly as a 32-bit Raw rectangle arrives.
	private var pixels: [UInt8] = []
	private var resized = false
	private var firstDone = false
	private var dirty = false
	private var lastDraw = DispatchTime(uptimeNanoseconds: 0)

	/// `deep` asks for 24-bit colour; otherwise 16-bit, which halves the traffic.
	init(url: URL, viewOnly: Bool, deep: Bool, onEvent: @escaping (Event) -> Void) {
		self.url = url
		self.viewOnly = viewOnly
		self.deep = deep
		self.onEvent = onEvent
	}

	func connect() {
		queue.async { [self] in
			let socket = TunnelSocket(
				queue: queue,
				onData: { [weak self] in self?.receive($0) },
				onEnd: { [weak self] end in
					self?.live = false
					self?.emit(.ended(end))
				}
			)
			self.socket = socket
			socket.open(url)
		}
	}

	func disconnect() {
		queue.async { [self] in socket?.close() }
	}

	func setViewOnly(_ value: Bool) {
		queue.async { [self] in viewOnly = value }
	}

	func pointer(x: Int, y: Int, mask: Int) {
		queue.async { [self] in
			guard live, !viewOnly, width > 0, height > 0 else { return }
			let px = min(max(x, 0), width - 1)
			let py = min(max(y, 0), height - 1)
			socket?.send([5, UInt8(mask & 0xFF)] + be16(px) + be16(py))
		}
	}

	/// Presses the keys in order and releases them in reverse.
	func press(_ keysyms: [Int]) {
		queue.async { [self] in
			guard live, !viewOnly else { return }
			for key in keysyms { socket?.send([4, 1, 0, 0] + be32(key)) }
			for key in keysyms.reversed() { socket?.send([4, 0, 0, 0] + be32(key)) }
		}
	}

	static func keysym(_ char: Character) -> Int? {
		guard let value = char.unicodeScalars.first.map({ Int($0.value) }), value >= 0x20 else { return nil }
		// Latin-1 has its own keysyms; everything else (ş, ğ, ı, €…) uses the Unicode range.
		return value < 0x7F || (0xA0...0xFF).contains(value) ? value : 0x0100_0000 | value
	}

	static func keysym(_ key: RemoteKey) -> Int {
		switch key {
		case .enter: return 0xFF0D
		case .backspace: return 0xFF08
		case .tab: return 0xFF09
		case .escape: return 0xFF1B
		case .home: return 0xFF50
		case .left: return 0xFF51
		case .up: return 0xFF52
		case .right: return 0xFF53
		case .down: return 0xFF54
		case .pageUp: return 0xFF55
		case .pageDown: return 0xFF56
		case .end: return 0xFF57
		case .delete: return 0xFFFF
		}
	}

	static let control = 0xFFE3
	static let alt = 0xFFE9

	// MARK: - Protocol

	private func emit(_ event: Event) {
		let onEvent = onEvent
		DispatchQueue.main.async { onEvent(event) }
	}

	private func receive(_ data: Data) {
		input.append(data)
		do {
			while try advance() {}
		} catch let error as ProtocolError {
			socket?.close(TunnelEnd(text: error.text, failed: true))
		} catch {
			socket?.close(TunnelEnd(text: "Bağlantı kesildi", failed: true))
		}
	}

	/// Handles one step; false when more bytes are needed. Nothing is consumed in that case.
	private func advance() throws -> Bool {
		switch step {
		case .version:
			guard let banner = input.take(12) else { return false }
			let text = String(decoding: banner, as: UTF8.self)
			guard text.hasPrefix("RFB ") else { throw ProtocolError(text: "Tahtadaki sunucu VNC konuşmuyor") }
			let server = Int(text.dropFirst(8).prefix(3)) ?? 3
			minor = server >= 8 ? 8 : server == 7 ? 7 : 3
			socket?.send(Array("RFB 003.00\(minor)\n".utf8))
			step = .security
		case .security:
			if minor == 3 {
				guard let type = input.peek32() else { return false }
				if type == 0 { return try refuse(after: 4) }
				guard type == 1 else { throw ProtocolError(text: "Desteklenmeyen VNC güvenlik türü: \(type)") }
				input.skip(4)
				startClient()
			} else {
				guard let count = input.peek(0) else { return false }
				if count == 0 { return try refuse(after: 1) }
				guard input.count > Int(count), let types = input.take(1 + Int(count)) else { return false }
				guard types.dropFirst().contains(1) else {
					throw ProtocolError(text: "Sunucu parola istiyor; tahtada parolasız VNC bekleniyordu")
				}
				socket?.send([1])
				if minor == 8 { step = .securityResult } else { startClient() }
			}
		case .securityResult:
			guard let result = input.peek32() else { return false }
			if result != 0 { return try refuse(after: 4) }
			input.skip(4)
			startClient()
		case .serverInit:
			guard input.count >= 24, let name = input.peek32(at: 20) else { return false }
			guard input.count >= 24 + name, let head = input.take(24 + name) else { return false }
			resize(be(head, 0), be(head, 2))
			guard width > 0, height > 0 else { throw ProtocolError(text: "Geçersiz ekran boyutu") }
			sendSetup()
			live = true
			step = .message
			emit(.connected)
			request(incremental: false)
		case .message:
			return try readMessage()
		case .rects(let left):
			if left == 0 {
				step = .message
				if !firstDone {
					firstDone = true
					emit(.ready)
				}
				request(incremental: !resized)
				resized = false
				return true
			}
			return try readRect(left)
		case .raw(let rect, let row, let left):
			let size = deep ? 4 : 2
			let rows = min(rect.h - row, input.count / (rect.w * size))
			guard rows > 0, let data = input.take(rows * rect.w * size) else { return false }
			draw(data, rect, row, rows)
			step = row + rows == rect.h ? .rects(left: left - 1) : .raw(rect, row: row + rows, left: left)
		}
		return true
	}

	/// The server sends a reason after a refusal.
	private func refuse(after offset: Int) throws -> Bool {
		// RFB 3.3 and 3.7 close without a reason after a failed security result.
		if case .securityResult = step, minor != 8 { throw ProtocolError(text: "VNC kimlik doğrulaması başarısız") }
		guard let length = input.peek32(at: offset) else { return false }
		guard input.count >= offset + 4 + length, let data = input.take(offset + 4 + length) else { return false }
		let reason = String(decoding: data.dropFirst(offset + 4), as: UTF8.self)
		throw ProtocolError(text: reason.isEmpty ? "Sunucu bağlantıyı kapattı" : "Sunucu bağlantıyı reddetti: \(reason)")
	}

	private func startClient() {
		// Shared: never disconnect another viewer.
		socket?.send([1])
		step = .serverInit
	}

	private func readMessage() throws -> Bool {
		guard let type = input.peek(0) else { return false }
		switch type {
		case 0:
			guard let head = input.take(4) else { return false }
			step = .rects(left: be(head, 2))
		case 1:
			guard input.count >= 6, let colors = input.peek16(at: 4) else { return false }
			guard input.count >= 6 + colors * 6 else { return false }
			input.skip(6 + colors * 6)
		case 2:
			input.skip(1)
		case 3:
			guard let length = input.peek32(at: 4) else { return false }
			guard input.count >= 8 + length else { return false }
			input.skip(8 + length)
		default:
			throw ProtocolError(text: "Bilinmeyen RFB mesajı: \(type)")
		}
		return true
	}

	private func readRect(_ left: Int) throws -> Bool {
		guard let encoding = input.peek32(at: 8) else { return false }
		let copy = encoding == 1
		guard input.count >= (copy ? 16 : 12), let head = input.take(copy ? 16 : 12) else { return false }
		let rect = Rect(x: be(head, 0), y: be(head, 2), w: be(head, 4), h: be(head, 6))
		if Int32(truncatingIfNeeded: encoding) == -223 {
			if rect.w > 0, rect.h > 0, rect.w != width || rect.h != height {
				resize(rect.w, rect.h)
				resized = true
			}
			step = .rects(left: left - 1)
			return true
		}
		guard rect.x + rect.w <= width, rect.y + rect.h <= height else {
			throw ProtocolError(text: "Tahta ekran dışında bir alan gönderdi")
		}
		if copy {
			try copyRect(rect, fromX: be(head, 12), fromY: be(head, 14))
			step = .rects(left: left - 1)
		} else if encoding == 0 {
			step = rect.w > 0 && rect.h > 0 ? .raw(rect, row: 0, left: left) : .rects(left: left - 1)
		} else {
			throw ProtocolError(text: "Desteklenmeyen VNC kodlaması: \(Int32(truncatingIfNeeded: encoding))")
		}
		return true
	}

	private func sendSetup() {
		// SetPixelFormat, big-endian true colour: 0RGB in 32 bits or 5-6-5 in 16 bits.
		socket?.send(
			deep
				? [0, 0, 0, 0, 32, 24, 1, 1] + be16(255) + be16(255) + be16(255) + [16, 8, 0, 0, 0, 0]
				: [0, 0, 0, 0, 16, 16, 1, 1] + be16(31) + be16(63) + be16(31) + [11, 5, 0, 0, 0, 0]
		)
		// SetEncodings: CopyRect, Raw, DesktopSize.
		socket?.send([2, 0] + be16(3) + be32(1) + be32(0) + be32(-223))
	}

	private func request(incremental: Bool) {
		socket?.send([3, incremental ? 1 : 0, 0, 0, 0, 0] + be16(width) + be16(height))
	}

	// MARK: - Drawing

	private func resize(_ w: Int, _ h: Int) {
		width = w
		height = h
		pixels = [UInt8](repeating: 0, count: w * h * 4)
		changed()
	}

	private func draw(_ data: ArraySlice<UInt8>, _ rect: Rect, _ firstRow: Int, _ rows: Int) {
		let stride = width * 4
		pixels.withUnsafeMutableBufferPointer { out in
			data.withUnsafeBufferPointer { source in
				guard let to = out.baseAddress, let from = source.baseAddress else { return }
				for row in 0..<rows {
					var target = to + (rect.y + firstRow + row) * stride + rect.x * 4
					if deep {
						target.update(from: from + row * rect.w * 4, count: rect.w * 4)
						continue
					}
					var pixel = from + row * rect.w * 2
					for _ in 0..<rect.w {
						let value = UInt16(pixel[0]) << 8 | UInt16(pixel[1])
						let r = UInt8(value >> 11), g = UInt8((value >> 5) & 63), b = UInt8(value & 31)
						target[1] = r << 3 | r >> 2
						target[2] = g << 2 | g >> 4
						target[3] = b << 3 | b >> 2
						target += 4
						pixel += 2
					}
				}
			}
		}
		changed()
	}

	private func copyRect(_ rect: Rect, fromX: Int, fromY: Int) throws {
		guard fromX + rect.w <= width, fromY + rect.h <= height else {
			throw ProtocolError(text: "Tahta ekran dışında bir alan gönderdi")
		}
		let stride = width * 4
		// Bottom-up when moving down, so a row is read before it is overwritten.
		let rows = rect.y > fromY ? Array((0..<rect.h).reversed()) : Array(0..<rect.h)
		pixels.withUnsafeMutableBytes { buffer in
			guard let base = buffer.baseAddress else { return }
			for row in rows {
				memmove(
					base + (rect.y + row) * stride + rect.x * 4,
					base + (fromY + row) * stride + fromX * 4,
					rect.w * 4
				)
			}
		}
		changed()
	}

	/// Draws at most about 15 times a second, always ending with the newest state.
	private func changed() {
		guard !dirty else { return }
		dirty = true
		queue.asyncAfter(deadline: max(.now(), lastDraw + .milliseconds(66))) { [weak self] in self?.render() }
	}

	private func render() {
		dirty = false
		lastDraw = .now()
		guard live, let provider = CGDataProvider(data: Data(pixels) as CFData) else { return }
		let format = CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Big.rawValue
		guard let image = CGImage(
			width: width,
			height: height,
			bitsPerComponent: 8,
			bitsPerPixel: 32,
			bytesPerRow: width * 4,
			space: CGColorSpaceCreateDeviceRGB(),
			bitmapInfo: CGBitmapInfo(rawValue: format),
			provider: provider,
			decode: nil,
			shouldInterpolate: true,
			intent: .defaultIntent
		) else { return }
		emit(.frame(UIImage(cgImage: image)))
	}
}

private func be(_ bytes: ArraySlice<UInt8>, _ offset: Int) -> Int {
	Int(bytes[bytes.startIndex + offset]) << 8 | Int(bytes[bytes.startIndex + offset + 1])
}

private func be16(_ value: Int) -> [UInt8] { [UInt8(value >> 8 & 0xFF), UInt8(value & 0xFF)] }

private func be32(_ value: Int) -> [UInt8] {
	[UInt8(value >> 24 & 0xFF), UInt8(value >> 16 & 0xFF), UInt8(value >> 8 & 0xFF), UInt8(value & 0xFF)]
}

/// Received bytes that have not been handled yet.
private struct ByteQueue {
	private var bytes: [UInt8] = []
	private var start = 0

	var count: Int { bytes.count - start }

	mutating func append(_ data: Data) {
		if start > 0, start >= bytes.count / 2 {
			bytes.removeFirst(start)
			start = 0
		}
		bytes.append(contentsOf: data)
	}

	func peek(_ offset: Int) -> UInt8? { offset < count ? bytes[start + offset] : nil }

	func peek16(at offset: Int) -> Int? {
		guard count >= offset + 2 else { return nil }
		return Int(bytes[start + offset]) << 8 | Int(bytes[start + offset + 1])
	}

	func peek32(at offset: Int = 0) -> Int? {
		guard let high = peek16(at: offset), let low = peek16(at: offset + 2) else { return nil }
		return high << 16 | low
	}

	mutating func skip(_ n: Int) { start += min(n, count) }

	mutating func take(_ n: Int) -> ArraySlice<UInt8>? {
		guard count >= n else { return nil }
		defer { start += n }
		return bytes[start..<start + n]
	}
}
