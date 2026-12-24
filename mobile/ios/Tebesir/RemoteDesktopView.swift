import SwiftUI

enum RemotePhase: Equatable {
	case idle
	case starting
	case connecting
	case connected
	case ended
	case error
}

/// Fetches the tunnel ticket and follows one `VNCClient`.
@MainActor
final class RemoteDesktopController: ObservableObject {
	@Published private(set) var phase: RemotePhase = .idle
	@Published private(set) var status: String?
	@Published private(set) var image: UIImage?
	@Published private(set) var serverViewOnly = false
	/// Resolution the board sends at; nil = its own.
	@Published private(set) var scale: String?

	private var client: VNCClient?
	/// Counts sessions: a ticket or event of an earlier one is ignored.
	private var run = 0
	private var slowCheck: Task<Void, Never>?

	func start(deviceId: String, model: AppModel, viewOnly: Bool, quality: String, reduced: Bool = false) async {
		close()
		let current = run
		phase = .starting
		status = nil
		image = nil
		serverViewOnly = false
		scale = quality == "speed" || reduced ? "1280x720" : nil

		let ticket = await model.remoteTicket(deviceId: deviceId, terminal: false, viewOnly: viewOnly, scale: scale)
		// The page was left, or the session stopped, while the ticket was on its way.
		guard current == run else { return }
		guard let url = ticket?.url.flatMap(URL.init(string:)) else {
			phase = .error
			status = model.error ?? "Uzak oturum başlatılamadı."
			model.clearError()
			return
		}
		serverViewOnly = !viewOnly && ticket?.viewOnly == true
		phase = .connecting
		let client = VNCClient(url: url, viewOnly: viewOnly || serverViewOnly, deep: quality == "quality") { [weak self] event in
			MainActor.assumeIsolated {
				guard let self, self.run == current else { return }
				self.handle(event)
			}
		}
		self.client = client
		client.connect()

		if quality == "auto", !reduced {
			// Like the web's automatic mode: a link that needs this long for one screen gets fewer pixels.
			slowCheck = Task { [weak self] in
				while self?.phase == .connecting { try? await Task.sleep(for: .milliseconds(200)) }
				try? await Task.sleep(for: .seconds(6))
				guard let self, !Task.isCancelled, self.run == current, self.phase == .connected else { return }
				self.slowCheck = nil
				await self.start(deviceId: deviceId, model: model, viewOnly: viewOnly, quality: quality, reduced: true)
			}
		}
	}

	func stop() {
		let had = isLive
		close()
		image = nil
		if had {
			phase = .ended
			status = TunnelEnd.user.text
		}
	}

	private func close() {
		run += 1
		slowCheck?.cancel()
		slowCheck = nil
		client?.disconnect()
		client = nil
	}

	var isLive: Bool {
		phase == .starting || phase == .connecting || phase == .connected
	}

	func setViewOnly(_ value: Bool) { client?.setViewOnly(value || serverViewOnly) }
	func pointer(x: Int, y: Int, mask: Int) { client?.pointer(x: x, y: y, mask: mask) }
	func key(_ key: RemoteKey) { client?.press([VNCClient.keysym(key)]) }
	func ctrlAltDel() { client?.press([VNCClient.control, VNCClient.alt, VNCClient.keysym(.delete)]) }

	func type(_ text: String) {
		for char in text { if let key = VNCClient.keysym(char) { client?.press([key]) } }
	}

	func control(_ char: Character) {
		if let key = VNCClient.keysym(char) { client?.press([VNCClient.control, key]) }
	}

	private func handle(_ event: VNCClient.Event) {
		switch event {
		case .connected:
			phase = .connected
			status = nil
		case .frame(let image):
			self.image = image
		case .ready:
			slowCheck?.cancel()
			slowCheck = nil
		case .ended(let end):
			close()
			image = nil
			phase = end.failed ? .error : .ended
			status = end.text
		}
	}
}

struct NativeRemoteDesktopView: View {
	let deviceId: String
	let deviceName: String
	let online: Bool
	let hasVnc: Bool
	let canRemote: Bool
	var displayServer: String?
	var autoStart = false

	@Environment(AppModel.self) private var model
	@Environment(\.colorScheme) private var scheme
	@StateObject private var session = RemoteDesktopController()
	@State private var viewOnly = false
	@State private var quality = "auto"
	@State private var fullscreen = false
	@State private var didAutoStart = false
	// Touch lock: keeps the panel at the board from fighting the remote pointer.
	@State private var touchLocked = false
	@State private var typing = false
	@AppStorage("rd.quality") private var savedQuality = "auto"

	private let qualityOptions = [
		WebSelectOption(id: "auto", label: "Otomatik"),
		WebSelectOption(id: "speed", label: "Hız"),
		WebSelectOption(id: "balanced", label: "Dengeli"),
		WebSelectOption(id: "quality", label: "Kalite")
	]

	var body: some View {
		let p = Palette.of(scheme)
		VStack(alignment: .leading, spacing: 8) {
			if !canRemote {
				WebAlert(text: "Uzak masaüstü yetkiniz yok.", tone: p.error, icon: "shield.slash")
			} else if !hasVnc {
				WebAlert(
					text: displayServer == "wayland"
						? "Tahta Wayland oturumunda; uzak masaüstü desteklenmiyor (wayland_unsupported). X11 oturumuna geçilmeli."
						: "Bu tahtanın ajanı uzak masaüstünü desteklemiyor.",
					tone: p.warning,
					icon: "display.slash"
				)
			} else {
				toolbar(p)

				if session.phase == .error {
					WebAlert(
						text: session.status ?? "Uzak oturum başlatılamadı.",
						tone: p.error,
						icon: "bolt"
					)
				}
				if !online && !session.isLive {
					WebAlert(
						text: "Tahta çevrimdışı. Tahta açılıp ağa bağlandığında yeniden deneyin.",
						tone: p.warning,
						icon: "display.slash"
					)
				}

				screen(p)

				WebNotice(text: "Her oturum denetim kaydına yazılır (tahta \(deviceId.prefix(8))…).")
			}
		}
		.fullScreenCover(isPresented: $fullscreen) {
			fullscreenView
		}
		.task {
			guard autoStart, !didAutoStart, online, canRemote, hasVnc, session.phase == .idle else { return }
			didAutoStart = true
			quality = savedQuality
			await start()
		}
		.onAppear { quality = savedQuality }
		.onChange(of: session.phase) { _, phase in
			guard phase == .ended || phase == .error else { return }
			typing = false
			fullscreen = false
			unlockTouch()
		}
		.onDisappear {
			// Full screen covers this view, but the session goes on.
			guard !fullscreen else { return }
			unlockTouch()
			session.stop()
		}
	}

	/// The board must not stay locked once nobody is looking at it.
	private func unlockTouch() {
		guard touchLocked else { return }
		touchLocked = false
		Task { _ = await model.sendCommand(deviceIds: [deviceId], kind: "touch_unlock", notify: false) }
	}

	private func start() async {
		await session.start(deviceId: deviceId, model: model, viewOnly: viewOnly, quality: quality)
	}

	private func setTouchLock(_ on: Bool) {
		touchLocked = on
		Task {
			let sent = await model.sendCommand(deviceIds: [deviceId], kind: on ? "touch_lock" : "touch_unlock", notify: false)
			if sent == nil { touchLocked = !on }
		}
	}

	private func toolbar(_ p: Palette) -> some View {
		FlowLayout(spacing: 8) {
			statusGroup(p)
			WebSelect(options: qualityOptions, selection: $quality, label: "Görüntü kalitesi")
				.onChange(of: quality) { _, value in
					guard value != savedQuality else { return }
					savedQuality = value
					// The board encodes for one resolution per session, so a live one starts again.
					if session.isLive { Task { await start() } }
				}

			if session.isLive {
				WebToggle(label: "Yalnızca izle", checked: $viewOnly, enabled: !session.serverViewOnly)
					.onChange(of: viewOnly) { _, value in session.setViewOnly(value) }
				if model.can("command") {
					WebToggle(
						label: "Dokunmatiği kilitle",
						checked: Binding(get: { touchLocked }, set: setTouchLock),
						enabled: session.phase == .connected
					)
				WebButton(label: "Bildirim gönder", icon: "bell.badge") {
					Task {
						_ = await model.sendCommand(
							deviceIds: [deviceId],
							kind: "message",
							args: [
								"title": .string("Uzaktan destek"),
								"body": .string("Uzaktan destek bağlandı"),
								"style": .string("toast"),
								"durationSec": .number(10)
							]
						)
					}
				}
				}
				WebButton(label: "Ctrl+Alt+Del", icon: "keyboard", enabled: session.phase == .connected && !readOnly) {
					session.ctrlAltDel()
				}
				WebButton(label: "Tam ekran", icon: "arrow.up.left.and.arrow.down.right") {
					fullscreen = true
				}
				WebButton(label: "Bağlantıyı kes", icon: "bolt.slash") {
					session.stop()
				}
			} else {
				WebToggle(label: "Yalnızca izle", checked: $viewOnly)
				WebButton(
					label: session.phase == .ended ? "Yeniden bağlan" : "Uzak bağlantıyı başlat",
					icon: "play.rectangle",
					tone: .primary,
					enabled: online
				) {
					Task { await start() }
				}
			}
		}
		.padding(.horizontal, 12)
		.padding(.vertical, 8)
		.frame(maxWidth: .infinity, alignment: .leading)
		.background(p.base100)
		.clipShape(RoundedRectangle(cornerRadius: 8))
		.overlay(RoundedRectangle(cornerRadius: 8).stroke(p.base300, lineWidth: 1))
	}

	private func statusGroup(_ p: Palette) -> some View {
		HStack(spacing: 6) {
			if session.phase == .connecting || session.phase == .starting {
				ProgressView().controlSize(.mini)
			} else {
				Circle()
					.fill(statusColor(p))
					.frame(width: 8, height: 8)
			}
			Text(statusLabel)
				.font(.system(size: 13))
				.foregroundStyle(p.baseContent)
				.lineLimit(1)
			if session.phase == .connected {
				if session.serverViewOnly || viewOnly {
					WebBadge(text: "Yalnızca izle", icon: "eye")
				}
				if let scale = session.scale {
					WebBadge(text: scale, mono: true)
				}
				if quality == "auto" {
					WebBadge(text: "Otomatik", icon: "gauge.with.dots.needle.33percent")
				}
			}
		}
	}

	private var statusLabel: String {
		switch session.phase {
		case .connected: return "Bağlı"
		case .connecting, .starting: return "Bağlanıyor…"
		case .error: return "Bağlantı kurulamadı"
		case .ended: return session.status ?? "Oturum sona erdi"
		case .idle: return "Bağlı değil"
		}
	}

	private func statusColor(_ p: Palette) -> Color {
		switch session.phase {
		case .connected: return p.success
		case .error: return p.error
		default: return p.baseContent.opacity(0.55)
		}
	}

	private var readOnly: Bool { viewOnly || session.serverViewOnly }

	@ViewBuilder
	private func screen(_ p: Palette) -> some View {
		VStack(spacing: 0) {
			if let image = session.image, session.phase == .connected {
				surface(image, keys: !fullscreen)
					.clipShape(RoundedRectangle(cornerRadius: 4))
					.overlay(RoundedRectangle(cornerRadius: 4).stroke(Color(hex: 0x142223).opacity(0.7), lineWidth: 4))
			} else if session.isLive {
				connectingScreen(p)
			} else {
				StripedScreen(
					text: online
						? "Bağlandığınızda tahtada bir uyarı görünür; ayarlıysa öğretmenden onay istenir."
						: "Tahta çevrimdışı. Tahta açılıp ağa bağlandığında yeniden deneyin."
				)
			}
			chalkTray(p)
		}
	}

	private func surface(_ image: UIImage, keys: Bool) -> some View {
		RemoteCanvas(
			image: image,
			viewOnly: readOnly,
			onPointer: { x, y, mask in session.pointer(x: x, y: y, mask: mask) },
			onTap: { typing = true }
		)
		.background {
			// Only one of the page and the full-screen cover may own the keyboard.
			if keys {
				KeyInput(
					active: $typing,
					onText: { session.type($0) },
					onKey: { session.key($0) },
					onControl: { session.control($0) }
				)
			}
		}
	}

	private func connectingScreen(_ p: Palette) -> some View {
		ZStack {
			p.neutral
			VStack(spacing: 8) {
				ProgressView().tint(Color(hex: 0xE9E8DF))
				Text("Bağlanıyor…")
					.font(.system(size: 13))
					.foregroundStyle(Color(hex: 0xE9E8DF).opacity(0.8))
			}
		}
		.aspectRatio(16 / 9, contentMode: .fit)
		.clipShape(RoundedRectangle(cornerRadius: 4))
		.overlay(RoundedRectangle(cornerRadius: 4).stroke(p.baseContent.opacity(0.7), lineWidth: 4))
	}

	private func chalkTray(_ p: Palette) -> some View {
		Rectangle()
			.fill(p.baseContent.opacity(0.25))
			.frame(width: 160, height: 5)
			.clipShape(RoundedCornerShape(bottom: 4))
	}

	private var fullscreenView: some View {
		ZStack(alignment: .topTrailing) {
			Color(hex: 0x0B1411).ignoresSafeArea()
			if let image = session.image {
				surface(image, keys: true).frame(maxWidth: .infinity, maxHeight: .infinity)
			} else {
				ProgressView().tint(.white).frame(maxWidth: .infinity, maxHeight: .infinity)
			}
			Button {
				typing = false
				fullscreen = false
			} label: {
				Image(systemName: "xmark")
					.foregroundStyle(.white)
					.padding(12)
					.background(.black.opacity(0.4), in: Circle())
			}
			.accessibilityLabel("Tam ekrandan çık")
		}
	}
}

private struct RemoteCanvas: View {
	let image: UIImage
	let viewOnly: Bool
	let onPointer: (Int, Int, Int) -> Void
	let onTap: () -> Void

	@State private var pressed = false
	@State private var last = (0, 0)
	@State private var moved = false

	var body: some View {
		GeometryReader { geo in
			ZStack {
				Color(hex: 0x1B302B)
				Image(uiImage: image)
					.resizable()
					.interpolation(.medium)
					.scaledToFit()
			}
			.contentShape(Rectangle())
			.gesture(
				DragGesture(minimumDistance: 0)
					.onChanged { value in
						let point = map(value.location, in: geo.size)
						if !pressed {
							pressed = true
							moved = false
						} else if point == last {
							return
						}
						if abs(value.translation.width) > 4 || abs(value.translation.height) > 4 { moved = true }
						last = point
						onPointer(point.0, point.1, 1)
					}
					.onEnded { _ in
						guard pressed else { return }
						pressed = false
						onPointer(last.0, last.1, 0)
						if !moved { onTap() }
					},
				including: viewOnly ? .none : .all
			)
		}
		.aspectRatio(image.size, contentMode: .fit)
		.accessibilityLabel("Tahta ekranı")
	}

	private func map(_ location: CGPoint, in size: CGSize) -> (Int, Int) {
		let scale = min(size.width / image.size.width, size.height / image.size.height)
		let originX = (size.width - image.size.width * scale) / 2
		let originY = (size.height - image.size.height * scale) / 2
		let x = Int((location.x - originX) / scale)
		let y = Int((location.y - originY) / scale)
		return (min(max(x, 0), Int(image.size.width) - 1), min(max(y, 0), Int(image.size.height) - 1))
	}
}

struct StripedScreen: View {
	let text: String
	@Environment(\.colorScheme) private var scheme

	var body: some View {
		let p = Palette.of(scheme)
		ZStack {
			p.neutral
			Canvas { context, size in
				let stripe = Color(hex: 0xE9E8DF).opacity(0.07)
				var x = -size.height
				while x < size.width {
					var path = Path()
					path.move(to: CGPoint(x: x, y: 0))
					path.addLine(to: CGPoint(x: x + size.height, y: size.height))
					context.stroke(path, with: .color(stripe), lineWidth: 8)
					x += 18
				}
			}
			Text(text)
				.font(.system(size: 13))
				.multilineTextAlignment(.center)
				.foregroundStyle(Color(hex: 0xE9E8DF).opacity(0.8))
				.padding(20)
		}
		.aspectRatio(16 / 9, contentMode: .fit)
		.clipShape(RoundedRectangle(cornerRadius: 4))
		.overlay(RoundedRectangle(cornerRadius: 4).stroke(p.baseContent.opacity(0.7), lineWidth: 4))
	}
}
