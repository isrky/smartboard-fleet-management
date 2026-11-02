import Combine
import SwiftUI

enum RemotePhase: Equatable {
	case idle
	case starting
	case connecting
	case connected
	case ended
	case error
}

/// Fetches the tunnel ticket and mirrors `VNCClient` so the whole screen observes one object.
@MainActor
final class RemoteDesktopController: ObservableObject {
	@Published private(set) var phase: RemotePhase = .idle
	@Published private(set) var status: String?
	@Published private(set) var image: UIImage?
	@Published private(set) var fbWidth = 0
	@Published private(set) var fbHeight = 0
	@Published private(set) var serverViewOnly = false

	private var client: VNCClient?
	private var bag = Set<AnyCancellable>()

	func start(deviceId: String, model: AppModel, viewOnly: Bool, quality: String) async {
		stop()
		phase = .starting
		status = nil
		image = nil
		fbWidth = 0
		fbHeight = 0
		serverViewOnly = false

		let scale = quality == "speed" ? "1280x720" : nil
		guard let ticket = await model.remoteTicket(deviceId: deviceId, terminal: false, viewOnly: viewOnly, scale: scale) else {
			phase = .error
			status = model.error ?? "Uzak oturum başlatılamadı."
			return
		}
		guard let raw = ticket.url, let url = URL(string: raw) else {
			phase = .error
			status = "Tünel adresi alınamadı"
			return
		}
		serverViewOnly = ticket.viewOnly ?? false
		phase = .connecting
		let client = VNCClient(url: url, viewOnly: viewOnly || serverViewOnly)
		if serverViewOnly { client.markServerViewOnly() }
		self.client = client
		bind(client)
		client.connect()
	}

	func stop() {
		client?.disconnect()
		client = nil
		bag.removeAll()
		phase = .ended
		status = "Oturum kapandı"
		image = nil
	}

	var isLive: Bool {
		phase == .starting || phase == .connecting || phase == .connected
	}

	func setViewOnly(_ value: Bool) {
		client?.setViewOnly(value)
	}

	func pointer(x: Int, y: Int, mask: Int) {
		client?.sendPointer(x: x, y: y, mask: mask)
	}

	func type(_ char: Character) {
		client?.sendChar(char)
	}

	func backspace() {
		client?.sendKey(0xFF08, down: true)
		client?.sendKey(0xFF08, down: false)
	}

	func ctrlAltDel() {
		client?.sendCtrlAltDel()
	}

	private func bind(_ client: VNCClient) {
		client.$phase.sink { [weak self] value in
			Task { @MainActor in
				guard let self else { return }
				switch value {
				case .connecting: self.phase = .connecting
				case .connected:
					self.phase = .connected
					self.status = nil
				case .ended: self.phase = .ended
				case .error: self.phase = .error
				}
			}
		}
		.store(in: &bag)

		client.$status.sink { [weak self] value in
			Task { @MainActor in self?.status = value }
		}
		.store(in: &bag)

		client.$image.sink { [weak self] value in
			Task { @MainActor in self?.image = value }
		}
		.store(in: &bag)

		client.$width.sink { [weak self] value in
			Task { @MainActor in self?.fbWidth = value }
		}
		.store(in: &bag)

		client.$height.sink { [weak self] value in
			Task { @MainActor in self?.fbHeight = value }
		}
		.store(in: &bag)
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
	@State private var typed = ""
	// Touch lock: keeps the panel at the board from fighting the remote pointer.
	@State private var touchLocked = false
	@FocusState private var typing: Bool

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
			await session.start(deviceId: deviceId, model: model, viewOnly: viewOnly, quality: quality)
		}
		.onDisappear {
			if touchLocked {
				touchLocked = false
				Task { await model.sendCommand(deviceId: deviceId, kind: "touch_unlock") }
			}
			session.stop()
		}
	}

	private func toolbar(_ p: Palette) -> some View {
		FlowLayout(spacing: 8) {
			statusGroup(p)
			WebSelect(options: qualityOptions, selection: $quality, label: "Görüntü kalitesi")

			if session.isLive {
				WebToggle(label: "Yalnızca izle", checked: $viewOnly, enabled: !session.serverViewOnly)
					.onChange(of: viewOnly) { _, value in session.setViewOnly(value) }
				WebToggle(label: "Dokunmatiği kilitle", checked: $touchLocked, enabled: session.phase == .connected)
					.onChange(of: touchLocked) { _, value in
						Task {
							await model.sendCommand(
								deviceId: deviceId,
								kind: value ? "touch_lock" : "touch_unlock"
							)
						}
					}
				WebButton(label: "Bildirim gönder", icon: "bell.badge") {
					Task {
						await model.sendCommand(
							deviceId: deviceId,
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
				WebButton(label: "Ctrl+Alt+Del", icon: "keyboard", enabled: session.phase == .connected && !viewOnly) {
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
					Task { await session.start(deviceId: deviceId, model: model, viewOnly: viewOnly, quality: quality) }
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
				if quality == "speed" {
					WebBadge(text: "1280x720", mono: true)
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
		case .ended: return "Oturum sona erdi"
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

	@ViewBuilder
	private func screen(_ p: Palette) -> some View {
		if session.phase == .connected || session.phase == .connecting {
			if session.image != nil || session.phase == .connected {
				VStack(spacing: 0) {
					RemoteCanvas(
						image: session.image,
						fbWidth: session.fbWidth,
						fbHeight: session.fbHeight,
						viewOnly: viewOnly || session.serverViewOnly,
						onPointer: { x, y, mask in session.pointer(x: x, y: y, mask: mask) },
						onTap: { typing = true }
					)
					.overlay {
						TextField("", text: $typed)
							.focused($typing)
							.textInputAutocapitalization(.never)
							.autocorrectionDisabled()
							.opacity(0.01)
							.frame(width: 1, height: 1)
							.onChange(of: typed) { old, new in
								if new.hasPrefix(old), new.count > old.count {
									for char in new.dropFirst(old.count) {
										session.type(char)
									}
									if new.count > 40 { typed = "" }
								} else if old.hasPrefix(new), new.count < old.count {
									for _ in 0..<(old.count - new.count) { session.backspace() }
									typed = new
								} else {
									typed = new
								}
							}
					}
					chalkTray(p)
				}
			} else {
				VStack(spacing: 0) {
					connectingScreen(p)
					chalkTray(p)
				}
			}
		} else {
			VStack(spacing: 0) {
				StripedScreen(
					text: online
						? "Bağlandığınızda tahtada bir uyarı görünür; ayarlıysa öğretmenden onay istenir."
						: "Tahta çevrimdışı. Tahta açılıp ağa bağlandığında yeniden deneyin."
				)
				chalkTray(p)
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
			if let image = session.image, session.fbWidth > 0, session.fbHeight > 0 {
				RemoteCanvas(
					image: image,
					fbWidth: session.fbWidth,
					fbHeight: session.fbHeight,
					viewOnly: viewOnly || session.serverViewOnly,
					onPointer: { x, y, mask in session.pointer(x: x, y: y, mask: mask) },
					onTap: {}
				)
				.frame(maxWidth: .infinity, maxHeight: .infinity)
			}
			Button {
				fullscreen = false
			} label: {
				Image(systemName: "xmark")
					.foregroundStyle(.white)
					.padding(12)
			}
		}
	}
}

private struct RemoteCanvas: View {
	let image: UIImage?
	let fbWidth: Int
	let fbHeight: Int
	let viewOnly: Bool
	let onPointer: (Int, Int, Int) -> Void
	let onTap: () -> Void

	@State private var pressed = false
	@State private var last = (0, 0)
	@State private var moved = false

	var body: some View {
		let ratio = fbWidth > 0 && fbHeight > 0 ? CGFloat(fbWidth) / CGFloat(fbHeight) : 16 / 9
		GeometryReader { geo in
			ZStack {
				Color(hex: 0x1B302B)
				if let image {
					Image(uiImage: image)
						.resizable()
						.interpolation(.none)
						.scaledToFit()
				}
			}
			.contentShape(Rectangle())
			.gesture(
				DragGesture(minimumDistance: 0)
					.onChanged { value in
						guard !viewOnly, fbWidth > 0, fbHeight > 0 else { return }
						if !pressed {
							pressed = true
							moved = false
						}
						if abs(value.translation.width) > 2 || abs(value.translation.height) > 2 {
							moved = true
						}
						let point = map(value.location, in: geo.size)
						if point != last {
							last = point
							onPointer(point.0, point.1, 1)
						}
					}
					.onEnded { _ in
						if pressed {
							onPointer(last.0, last.1, 0)
							pressed = false
						}
						if !moved { onTap() }
					}
			)
		}
		.aspectRatio(ratio, contentMode: .fit)
		.clipShape(RoundedRectangle(cornerRadius: 4))
		.overlay(RoundedRectangle(cornerRadius: 4).stroke(Color(hex: 0x142223).opacity(0.7), lineWidth: 4))
	}

	private func map(_ location: CGPoint, in size: CGSize) -> (Int, Int) {
		let fw = CGFloat(max(fbWidth, 1))
		let fh = CGFloat(max(fbHeight, 1))
		let scale = min(size.width / fw, size.height / fh)
		let drawWidth = fw * scale
		let drawHeight = fh * scale
		let originX = (size.width - drawWidth) / 2
		let originY = (size.height - drawHeight) / 2
		let x = Int(((location.x - originX) / scale).rounded())
		let y = Int(((location.y - originY) / scale).rounded())
		return (min(max(x, 0), fbWidth - 1), min(max(y, 0), fbHeight - 1))
	}
}

struct StripedScreen: View {
	let text: String
	@Environment(\.colorScheme) private var scheme
	@State private var tick = 0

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
