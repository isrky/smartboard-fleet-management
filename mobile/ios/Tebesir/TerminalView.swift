import Combine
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

/// Owns the PTY ticket + WebSocket and mirrors the client state so SwiftUI can observe one object.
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
	@Published private(set) var snapshot: TerminalSnapshot?
	@Published private(set) var scrollback = 0
	@Published private(set) var scrolled = 0

	private var client: TerminalClient?
	private var bag = Set<AnyCancellable>()

	func start(deviceId: String, model: AppModel, cols: Int, rows: Int) async {
		stop()
		phase = .starting
		status = nil
		snapshot = nil
		scrollback = 0
		scrolled = 0

		guard let ticket = await model.remoteTicket(deviceId: deviceId, terminal: true, cols: cols, rows: rows) else {
			phase = .error
			status = model.error ?? "Terminal açılamadı."
			return
		}
		guard let raw = ticket.url, let url = URL(string: raw) else {
			phase = .error
			status = "Tünel adresi alınamadı"
			return
		}
		let client = TerminalClient(url: url, cols: cols, rows: rows)
		self.client = client
		bind(client)
		client.connect()
	}

	func stop() {
		client?.close()
		client = nil
		bag.removeAll()
		phase = .ended
		status = "Oturum kapandı"
		snapshot = nil
		scrollback = 0
		scrolled = 0
	}

	var isActive: Bool {
		phase == .starting || phase == .connecting || phase == .connected
	}

	func send(text: String) {
		guard let client, !text.isEmpty else { return }
		scrolled = 0
		client.send(text: text)
	}

	func scroll(by rows: Int) {
		guard let client else { return }
		client.scroll(by: rows)
		scrolled = min(max(scrolled + rows, 0), scrollback)
	}

	func jumpToBottom() {
		client?.scrollToBottom()
		scrolled = 0
	}

	private func bind(_ client: TerminalClient) {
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

		client.$snapshot.sink { [weak self] value in
			Task { @MainActor in self?.snapshot = value }
		}
		.store(in: &bag)

		client.$scrollback.sink { [weak self] value in
			Task { @MainActor in self?.scrollback = value }
		}
		.store(in: &bag)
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
	@State private var typed = ""
	@FocusState private var typing: Bool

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
			let size = gridSize
			await session.start(deviceId: deviceId, model: model, cols: size.0, rows: size.1)
		}
		.onDisappear { session.stop() }
	}

	private var gridSize: (Int, Int) {
		let width = UIScreen.main.bounds.width - 40
		let height = max(256, UIScreen.main.bounds.height * 0.65) - 24
		let cols = min(max(Int(width / 8.0), 20), 200)
		let rows = min(max(Int(height / 16.0), 10), 120)
		return (cols, rows)
	}

	private func toolbar(_ p: Palette) -> some View {
		FlowLayout(spacing: 8) {
			statusGroup(p)
			WebBadge(text: "root kabuğu", tone: p.warning, mono: false)

			if session.isActive {
				WebButton(label: "Tam ekran", icon: "arrow.up.left.and.arrow.down.right") {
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
					let size = gridSize
					Task { await session.start(deviceId: deviceId, model: model, cols: size.0, rows: size.1) }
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

	@ViewBuilder
	private func terminalFrame(_ p: Palette) -> some View {
		let height = max(256, UIScreen.main.bounds.height * 0.65)
		VStack(spacing: 0) {
			if let snapshot = session.snapshot {
				TerminalSurface(snapshot: snapshot) { rows in
					session.scroll(by: rows)
				}
				.frame(height: height)
				.overlay {
					TextField("", text: $typed)
						.focused($typing)
						.textInputAutocapitalization(.never)
						.autocorrectionDisabled()
						.opacity(0.01)
						.frame(width: 1, height: 1)
						.onChange(of: typed) { old, new in
							if new.hasPrefix(old), new.count > old.count {
								session.send(text: String(new.dropFirst(old.count)))
								if new.count > 80 { typed = "" }
							} else if old.hasPrefix(new), new.count < old.count {
								session.send(text: String(repeating: "\u{7f}", count: old.count - new.count))
								typed = new
							} else {
								typed = new
							}
						}
				}
				.simultaneousGesture(TapGesture().onEnded { typing = true })
			} else {
				ZStack {
					p.neutral
					Text(
						session.phase == .idle
							? (online ? "Tahtada SSH gibi bir root kabuğu açar. Öğretmene bildirim gösterilmez." : "Tahta çevrimdışı. Tahta açılıp ağa bağlandığında yeniden deneyin.")
							: "Bağlanıyor…"
					)
					.font(.system(size: 13))
					.multilineTextAlignment(.center)
					.foregroundStyle(termDefaultFg.opacity(0.8))
					.padding(20)
				}
				.frame(height: height)
			}
		}
		.padding(8)
		.background(p.neutral)
		.clipShape(RoundedRectangle(cornerRadius: 8))
		.overlay(RoundedRectangle(cornerRadius: 8).stroke(p.base300, lineWidth: 1))
		.overlay(alignment: .topTrailing) {
			if session.scrolled > 0 {
				Button {
					session.jumpToBottom()
				} label: {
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
		ZStack(alignment: .topTrailing) {
			termDefaultBg.ignoresSafeArea()
			if let snapshot = session.snapshot {
				TerminalSurface(snapshot: snapshot) { rows in
					session.scroll(by: rows)
				}
				.frame(maxWidth: .infinity, maxHeight: .infinity)
				.padding(4)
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

private struct TerminalSurface: View {
	let snapshot: TerminalSnapshot
	let onScroll: (Int) -> Void

	@State private var dragApplied = 0
	@State private var lastCellHeight: CGFloat = 16

	var body: some View {
		GeometryReader { geo in
			let cols = max(snapshot.cols, 1)
			let rows = max(snapshot.rows, 1)
			let cellW = geo.size.width / CGFloat(cols)
			let cellH = geo.size.height / CGFloat(rows)
			Canvas { context, _ in
				draw(context: &context, size: geo.size, cellW: cellW, cellH: cellH)
			}
			.onAppear { lastCellHeight = max(cellH, 1) }
			.onChange(of: cellH) { _, value in lastCellHeight = max(value, 1) }
			.gesture(
				DragGesture(minimumDistance: 2)
					.onChanged { value in
						let rowsDragged = Int((-value.translation.height / lastCellHeight).rounded())
						if rowsDragged != dragApplied {
							onScroll(rowsDragged - dragApplied)
							dragApplied = rowsDragged
						}
					}
					.onEnded { _ in dragApplied = 0 }
			)
		}
		.background(termDefaultBg)
		.clipShape(RoundedRectangle(cornerRadius: 4))
	}

	private func draw(context: inout GraphicsContext, size: CGSize, cellW: CGFloat, cellH: CGFloat) {
		context.fill(Path(CGRect(origin: .zero, size: size)), with: .color(termDefaultBg))
		let fontSize = min(cellW / 0.62, cellH * 0.94)
		for row in 0..<snapshot.rows {
			guard row < snapshot.lines.count else { continue }
			let line = snapshot.lines[row]
			var x = 0
			while x < snapshot.cols {
				let cell = x < line.count ? line[x] : TermCell()
				let key = styleKey(cell)
				var end = x + 1
				while end < snapshot.cols {
					let other = end < line.count ? line[end] : TermCell()
					if styleKey(other) != key { break }
					end += 1
				}
				let run = (x..<end).map { index in
					index < line.count ? line[index].char : " "
				}.joined()
				let style = termStyle(cell)
				if style.bg != termDefaultBg {
					context.fill(
						Path(CGRect(x: CGFloat(x) * cellW, y: CGFloat(row) * cellH, width: CGFloat(end - x) * cellW, height: cellH)),
						with: .color(style.bg)
					)
				}
				if cell.cursor {
					context.fill(
						Path(CGRect(x: CGFloat(x) * cellW, y: CGFloat(row) * cellH, width: cellW, height: cellH)),
						with: .color(Color(hex: 0x74CCA9).opacity(0.28))
					)
				}
				let resolved = context.resolve(
					Text(run)
						.font(.system(size: fontSize, weight: cell.bold ? .bold : .regular, design: .monospaced))
						.foregroundStyle(style.fg)
				)
				context.draw(resolved, at: CGPoint(x: CGFloat(x) * cellW, y: CGFloat(row) * cellH), anchor: .topLeading)
				if cell.underline {
					var path = Path()
					let y = CGFloat(row + 1) * cellH - 1
					path.move(to: CGPoint(x: CGFloat(x) * cellW, y: y))
					path.addLine(to: CGPoint(x: CGFloat(end) * cellW, y: y))
					context.stroke(path, with: .color(style.fg), lineWidth: 1)
				}
				if cell.cursor {
					context.stroke(
						Path(CGRect(x: CGFloat(x) * cellW, y: CGFloat(row) * cellH, width: cellW, height: cellH)),
						with: .color(Color(hex: 0x74CCA9)),
						lineWidth: 1.4
					)
				}
				x = end
			}
		}
	}

	private func styleKey(_ cell: TermCell) -> Int {
		cell.fg * 31 + cell.bg * 17 + (cell.bold ? 7 : 0) + (cell.underline ? 13 : 0)
			+ (cell.inverse ? 19 : 0) + (cell.cursor ? 23 : 0)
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
