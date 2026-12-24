import SwiftUI
import UIKit

private let termDefaultFg = Color(hex: 0xE9E8DF)
private let termDefaultBg = Color(hex: 0x1B302B)

private let termAnsi: [Color] = [
	Color(hex: 0x1B302B), Color(hex: 0xB74747), Color(hex: 0x3F9A64), Color(hex: 0xB48A2E),
	Color(hex: 0x3C6E9A), Color(hex: 0x96619C), Color(hex: 0x35848C), Color(hex: 0xD7D7CF),
	Color(hex: 0x60756E), Color(hex: 0xEF7770), Color(hex: 0x6DCC8E), Color(hex: 0xFAC053),
	Color(hex: 0x6EA6D9), Color(hex: 0xC18CCB), Color(hex: 0x62C0C8), Color(hex: 0xF7F7EF)
]

/// The grid is laid out in cells of this font.
private enum TermFont {
	static let size: CGFloat = 12.5
	static let cell: CGSize = {
		let font = UIFont.monospacedSystemFont(ofSize: size, weight: .regular)
		return CGSize(width: ("M" as NSString).size(withAttributes: [.font: font]).width, height: ceil(font.lineHeight))
	}()

	static func grid(_ size: CGSize) -> (cols: Int, rows: Int) {
		(min(max(Int(size.width / cell.width), 20), 200), min(max(Int(size.height / cell.height), 10), 120))
	}
}

/// Fetches the tunnel ticket and follows one `TerminalClient`.
@MainActor
final class TerminalController: ObservableObject {
	enum Phase: Equatable {
		case idle
		case starting
		case connecting
		case connected
		case ended
		case error
	}

	@Published private(set) var phase: Phase = .idle
	@Published private(set) var status: String?
	/// Kept after the end, so the last output can still be read.
	@Published private(set) var snapshot: TerminalSnapshot?

	private var client: TerminalClient?
	private var grid = (cols: 80, rows: 24)
	/// Counts sessions: a ticket or event of an earlier one is ignored.
	private var run = 0

	func start(deviceId: String, model: AppModel) async {
		close()
		let current = run
		phase = .starting
		status = nil
		snapshot = nil

		let ticket = await model.remoteTicket(deviceId: deviceId, terminal: true, cols: grid.cols, rows: grid.rows)
		// The page was left, or the session stopped, while the ticket was on its way.
		guard current == run else { return }
		guard let url = ticket?.url.flatMap(URL.init(string:)) else {
			phase = .error
			status = model.error ?? "Terminal açılamadı."
			model.clearError()
			return
		}
		phase = .connecting
		let client = TerminalClient(cols: grid.cols, rows: grid.rows) { [weak self] event in
			MainActor.assumeIsolated {
				guard let self, self.run == current else { return }
				self.handle(event)
			}
		}
		self.client = client
		client.connect(url)
	}

	func stop() {
		guard isActive else { return }
		close()
		phase = .ended
		status = TunnelEnd.user.text
	}

	private func close() {
		run += 1
		client?.close()
		client = nil
	}

	var isActive: Bool {
		phase == .starting || phase == .connecting || phase == .connected
	}

	func fit(_ size: CGSize) {
		guard size.width > 0, size.height > 0 else { return }
		grid = TermFont.grid(size)
		client?.resize(cols: grid.cols, rows: grid.rows)
	}

	func type(_ text: String) { client?.send(text) }
	func paste(_ text: String) { client?.paste(text) }
	func key(_ key: RemoteKey) { client?.press(key) }
	func control(_ char: Character) { client?.control(char) }
	func scroll(by lines: Int) { client?.scroll(by: lines) }
	func jumpToBottom() { client?.scrollToBottom() }

	private func handle(_ event: TerminalClient.Event) {
		switch event {
		case .connected:
			phase = .connected
			status = nil
		case .screen(let value):
			snapshot = value
		case .ended(let end):
			close()
			phase = end.failed ? .error : .ended
			status = end.text
		}
	}
}

struct NativeTerminalView: View {
	let deviceId: String
	let deviceName: String
	let online: Bool
	let hasPty: Bool
	let canTerminal: Bool
	var autoStart = false

	@Environment(AppModel.self) private var model
	@Environment(\.colorScheme) private var scheme
	@StateObject private var session = TerminalController()
	@State private var fullscreen = false
	@State private var didAutoStart = false
	@State private var typing = false
	@State private var pageSize = CGSize.zero

	var body: some View {
		let p = Palette.of(scheme)
		VStack(alignment: .leading, spacing: 8) {
			if !canTerminal {
				WebAlert(
					text: "Terminali yalnızca süper yöneticiler açabilir.",
					tone: p.error,
					icon: "shield.slash"
				)
			} else if !hasPty {
				WebAlert(
					text: "Bu tahtanın ajanı terminali desteklemiyor. Ajanı güncelleyin.",
					tone: p.warning,
					icon: "terminal"
				)
			} else {
				toolbar(p)

				if session.phase == .error {
					WebAlert(
						text: session.status ?? "Terminal açılamadı.",
						tone: p.error,
						icon: "bolt"
					)
				}

				terminalFrame(p)

				WebNotice(text: "Yalnızca süper yöneticiler. Her oturum denetim kaydına yazılır (tahta \(deviceId.prefix(8))…).")
			}
		}
		.fullScreenCover(isPresented: $fullscreen) {
			fullscreenView
		}
		.task {
			guard autoStart, !didAutoStart, online, canTerminal, hasPty, session.phase == .idle else { return }
			didAutoStart = true
			await session.start(deviceId: deviceId, model: model)
		}
		.onChange(of: session.isActive) { _, active in
			if !active { typing = false }
		}
		.onChange(of: fullscreen) { _, full in if !full { session.fit(pageSize) } }
		.onDisappear {
			// Full screen covers this view, but the session goes on.
			if !fullscreen { session.stop() }
		}
	}

	private func toolbar(_ p: Palette) -> some View {
		FlowLayout(spacing: 8) {
			statusGroup(p)
			WebBadge(text: "root kabuğu", tone: p.warning, mono: false)

			if session.isActive {
				WebButton(label: "Tam ekran", icon: "arrow.up.left.and.arrow.down.right") {
					typing = false
					fullscreen = true
				}
				WebButton(label: "Bağlantıyı kes", icon: "bolt.slash") {
					session.stop()
				}
			} else {
				WebButton(
					label: session.phase == .ended ? "Yeniden bağlan" : "Terminali aç",
					icon: "terminal",
					tone: .primary,
					enabled: online
				) {
					Task { await session.start(deviceId: deviceId, model: model) }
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
		}
	}

	private var statusLabel: String {
		switch session.phase {
		case .connected: return "Bağlı"
		case .connecting, .starting: return "Bağlanıyor…"
		case .error: return "Bağlantı kurulamadı"
		case .ended: return session.status ?? "Kabuk kapandı."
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

	private func terminalFrame(_ p: Palette) -> some View {
		ZStack {
			if let snapshot = session.snapshot {
				surface(snapshot, keys: !fullscreen)
			} else {
				Text(
					session.phase == .starting || session.phase == .connecting || session.phase == .connected
						? "Bağlanıyor…"
						: online
							? "Tahtada SSH gibi bir root kabuğu açar. Öğretmene bildirim gösterilmez."
							: "Tahta çevrimdışı. Tahta açılıp ağa bağlandığında yeniden deneyin."
				)
				.font(.system(size: 13))
				.multilineTextAlignment(.center)
				.foregroundStyle(termDefaultFg.opacity(0.8))
				.padding(20)
			}
		}
		.frame(maxWidth: .infinity)
		.containerRelativeFrame(.vertical) { height, _ in max(256, height * 0.65) }
		.background { sizeReader { pageSize = $0; if !fullscreen { session.fit($0) } } }
		.padding(8)
		.background(termDefaultBg)
		.clipShape(RoundedRectangle(cornerRadius: 8))
		.overlay(RoundedRectangle(cornerRadius: 8).stroke(p.base300, lineWidth: 1))
	}

	private func sizeReader(_ action: @escaping (CGSize) -> Void) -> some View {
		GeometryReader { geo in
			Color.clear
				.onAppear { action(geo.size) }
				.onChange(of: geo.size) { _, size in action(size) }
		}
	}

	private func surface(_ snapshot: TerminalSnapshot, keys: Bool) -> some View {
		let p = Palette.of(scheme)
		return TerminalSurface(snapshot: snapshot) { session.scroll(by: $0) }
			.contentShape(Rectangle())
			.onTapGesture { if session.isActive { typing = true } }
			.background {
				// Only one of the page and the full-screen cover may own the keyboard.
				if keys {
					KeyInput(
						active: $typing,
						onText: { session.type($0) },
						onKey: { session.key($0) },
						onControl: { session.control($0) },
						onPaste: { session.paste($0) }
					)
				}
			}
			.overlay(alignment: .bottomTrailing) {
				if snapshot.offset > 0 {
					Button { session.jumpToBottom() } label: {
						Text("En alta dön")
							.font(.system(size: 11, weight: .medium))
							.padding(.horizontal, 8)
							.padding(.vertical, 4)
							.background(p.primary)
							.foregroundStyle(p.primaryContent)
							.clipShape(RoundedRectangle(cornerRadius: 4))
					}
					.buttonStyle(.plain)
					.padding(8)
				}
			}
	}

	private var fullscreenView: some View {
		VStack(spacing: 0) {
			HStack {
				Text(session.isActive ? deviceName : session.status ?? "Oturum kapandı")
					.font(.system(size: 13, weight: .medium))
					.foregroundStyle(termDefaultFg)
					.lineLimit(1)
				Spacer(minLength: 8)
				Button {
					typing = false
					fullscreen = false
				} label: {
					Image(systemName: "xmark").foregroundStyle(.white).padding(10)
				}
				.accessibilityLabel("Tam ekrandan çık")
			}
			.padding(.horizontal, 8)
			ZStack {
				Color.clear
				if let snapshot = session.snapshot { surface(snapshot, keys: true) }
			}
			.background { sizeReader { session.fit($0) } }
			.padding(4)
		}
		.background(termDefaultBg.ignoresSafeArea())
	}
}

private struct TerminalSurface: View {
	let snapshot: TerminalSnapshot
	let onScroll: (Int) -> Void

	@State private var dragged = 0

	var body: some View {
		Canvas { context, _ in draw(&context) }
			.gesture(
				DragGesture(minimumDistance: 8)
					.onChanged { value in
						// Pulling the text down shows older lines.
						let lines = Int((value.translation.height / TermFont.cell.height).rounded())
						if lines != dragged {
							onScroll(lines - dragged)
							dragged = lines
						}
					}
					.onEnded { _ in dragged = 0 }
			)
			.accessibilityElement()
			.accessibilityLabel("Terminal")
			.accessibilityValue(
				snapshot.lines
					.map { $0.map(\.char).joined().trimmingCharacters(in: .whitespaces) }
					.filter { !$0.isEmpty }
					.joined(separator: "\n")
			)
	}

	private func draw(_ context: inout GraphicsContext) {
		let cell = TermFont.cell
		for (row, line) in snapshot.lines.enumerated() {
			let y = CGFloat(row) * cell.height
			let count = min(line.count, snapshot.cols)
			var x = 0
			while x < count {
				let first = line[x]
				var end = x + 1
				// Characters from another font may be wider, so each is placed on its own.
				if plain(first) {
					while end < count, plain(line[end]), sameStyle(line[end], first) { end += 1 }
				}
				let style = termStyle(first)
				let box = CGRect(x: CGFloat(x) * cell.width, y: y, width: CGFloat(end - x) * cell.width, height: cell.height)
				if style.bg != termDefaultBg { context.fill(Path(box), with: .color(style.bg)) }
				if first.cursor { context.fill(Path(box), with: .color(Color(hex: 0x74CCA9).opacity(0.45))) }
				let run = line[x..<end].map(\.char).joined()
				if first.underline || run.contains(where: { $0 != " " }) {
					let text = Text(run)
						.font(.system(size: TermFont.size, weight: first.bold ? .bold : .regular, design: .monospaced))
						.foregroundStyle(style.fg)
						.underline(first.underline)
					context.draw(text, at: box.origin, anchor: .topLeading)
				}
				x = end
			}
		}
	}

	private func plain(_ cell: TermCell) -> Bool {
		!cell.cursor && cell.char.unicodeScalars.allSatisfy { $0.value < 0x250 }
	}

	private func sameStyle(_ a: TermCell, _ b: TermCell) -> Bool {
		a.fg == b.fg && a.bg == b.bg && a.bold == b.bold && a.underline == b.underline && a.inverse == b.inverse
	}

	private func termStyle(_ cell: TermCell) -> (fg: Color, bg: Color) {
		var fg = colorOf(cell.fg) ?? termDefaultFg
		var bg = colorOf(cell.bg) ?? termDefaultBg
		if cell.inverse { swap(&fg, &bg) }
		return (fg, bg)
	}

	private func colorOf(_ value: Int) -> Color? {
		switch value {
		case ..<0: return nil
		case 0..<16: return termAnsi[value]
		case 16..<232:
			let n = value - 16
			let r = n / 36 == 0 ? 0 : 55 + (n / 36) * 40
			let g = (n / 6) % 6 == 0 ? 0 : 55 + ((n / 6) % 6) * 40
			let b = n % 6 == 0 ? 0 : 55 + (n % 6) * 40
			return Color(.sRGB, red: Double(r) / 255, green: Double(g) / 255, blue: Double(b) / 255)
		case 232..<256:
			let v = Double(8 + (value - 232) * 10) / 255
			return Color(.sRGB, red: v, green: v, blue: v)
		default:
			return Color(
				.sRGB,
				red: Double((value >> 16) & 0xFF) / 255,
				green: Double((value >> 8) & 0xFF) / 255,
				blue: Double(value & 0xFF) / 255
			)
		}
	}
}
