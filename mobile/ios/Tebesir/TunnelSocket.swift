import Foundation

/// How a remote session ended, in words the user can act on.
struct TunnelEnd {
	let text: String
	let failed: Bool

	static let user = TunnelEnd(text: "Oturum kapandı", failed: false)

	init(text: String, failed: Bool) {
		self.text = text
		self.failed = failed
	}

	/// Close codes come from `gateway/src/tunnel.ts`, reasons from the agent.
	init(code: Int, reason: String) {
		switch code {
		case 1000:
			self.init(text: reason == "shell_exited" ? "Kabuk kapandı" : "Oturum kapandı", failed: false)
		case 4404: self.init(text: "Tahta çevrimdışı", failed: true)
		case 4409: self.init(text: "Bu tahtada zaten açık bir oturum var", failed: true)
		case 4401, 4403: self.init(text: "Oturum bileti geçersiz veya süresi dolmuş", failed: true)
		case 4500 where reason.contains("wayland"):
			self.init(text: "Wayland oturumunda uzak masaüstü desteklenmiyor", failed: true)
		case 4500 where reason.contains("pty"): self.init(text: "Kabuk başlatılamadı: \(reason)", failed: true)
		case 4500: self.init(text: "Tahta bağlantıyı reddetti: \(reason)", failed: true)
		default: self.init(text: reason.isEmpty ? "Bağlantı kesildi" : "Bağlantı kesildi: \(reason)", failed: true)
		}
	}
}

/// WebSocket to the gateway's byte tunnel, shared by the remote desktop and the terminal.
/// Everything runs on `queue`, in the order it arrived; the next message is only read once the
/// previous one has been handled, so a slow phone slows the board down instead of filling memory.
final class TunnelSocket: NSObject, URLSessionWebSocketDelegate, @unchecked Sendable {
	private let queue: DispatchQueue
	private let onData: (Data) -> Void
	private let onEnd: (TunnelEnd) -> Void
	private var session: URLSession?
	private var task: URLSessionWebSocketTask?
	private var opened = false
	private var ended = false

	init(queue: DispatchQueue, onData: @escaping (Data) -> Void, onEnd: @escaping (TunnelEnd) -> Void) {
		self.queue = queue
		self.onData = onData
		self.onEnd = onEnd
	}

	/// Call on `queue`, like every other method here.
	func open(_ url: URL) {
		let config = URLSessionConfiguration.ephemeral
		// A quiet session is normal; the pings below notice a dead one.
		config.timeoutIntervalForRequest = 24 * 3600
		let session = URLSession(configuration: config, delegate: self, delegateQueue: nil)
		let task = session.webSocketTask(with: url, protocols: ["binary"])
		// The default of 1 MB is less than one full screen.
		task.maximumMessageSize = 64 << 20
		self.session = session
		self.task = task
		task.resume()
		receive()
		queue.asyncAfter(deadline: .now() + 20) { [weak self] in
			guard let self, !self.opened else { return }
			self.finish(TunnelEnd(text: "Tünel açılamadı; ağ geçidine ulaşılamıyor", failed: true))
		}
	}

	func send(_ bytes: [UInt8]) {
		task?.send(.data(Data(bytes))) { _ in }
	}

	func close(_ end: TunnelEnd = .user) {
		finish(end)
	}

	private func receive() {
		task?.receive { [weak self] result in
			guard let self else { return }
			self.queue.async {
				guard !self.ended else { return }
				switch result {
				case .success(.data(let data)): self.onData(data)
				case .success(.string(let text)): self.onData(Data(text.utf8))
				case .success: break
				case .failure:
					let code = self.task?.closeCode.rawValue ?? 0
					let reason = self.task?.closeReason.map { String(decoding: $0, as: UTF8.self) } ?? ""
					return self.finish(TunnelEnd(code: code, reason: reason))
				}
				self.receive()
			}
		}
	}

	private func ping() {
		queue.asyncAfter(deadline: .now() + 25) { [weak self] in
			guard let self, !self.ended else { return }
			self.task?.sendPing { error in
				guard error != nil else { return }
				self.queue.async { self.finish(TunnelEnd(text: "Bağlantı kesildi", failed: true)) }
			}
			self.ping()
		}
	}

	private func finish(_ end: TunnelEnd) {
		guard !ended else { return }
		ended = true
		task?.cancel(with: .normalClosure, reason: Data("user".utf8))
		session?.finishTasksAndInvalidate()
		onEnd(end)
	}

	func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol protocol: String?) {
		queue.async {
			self.opened = true
			self.ping()
		}
	}
}
