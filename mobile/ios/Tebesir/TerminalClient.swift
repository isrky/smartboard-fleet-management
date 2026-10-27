import Foundation

struct TermCell: Equatable {
	var char: String = " "
	var fg: Int = -1
	var bg: Int = -1
	var bold = false
	var underline = false
	var inverse = false
	var cursor = false
}

struct TerminalSnapshot {
	let cols: Int
	let rows: Int
	let lines: [[TermCell]]
	let scrollback: Int
}

/// Native PTY client. The gateway relay is byte-transparent; browser -> agent payloads use the
/// documented one-byte tag (0x00 keystrokes, 0x01 resize), agent -> browser is raw UTF-8 output.
/// The screen is rendered by the xterm-compatible parser below, not by a WebView.
@MainActor
final class TerminalClient: ObservableObject {
	enum Phase: Equatable {
		case connecting
		case connected
		case ended
		case error
	}

	@Published private(set) var phase: Phase = .connecting
	@Published private(set) var status: String?
	@Published private(set) var snapshot: TerminalSnapshot
	@Published private(set) var scrollback = 0

	private(set) var cols: Int
	private(set) var rows: Int

	private let url: URL
	private var task: URLSessionWebSocketTask?
	private var closedByUser = false
	private var terminated = false
	private let emulator: TerminalEmulator
	private var scrollOffset = 0
	private var pendingBytes: [UInt8] = []
	private var screenQueued = false

	init(url: URL, cols: Int = 80, rows: Int = 24) {
		self.url = url
		self.cols = cols
		self.rows = rows
		emulator = TerminalEmulator(cols: cols, rows: rows)
		snapshot = emulator.snapshot(offset: 0)
	}

	func connect() {
		phase = .connecting
		status = nil
		closedByUser = false
		terminated = false
		pendingBytes = []
		emulator.reset()
		scrollOffset = 0
		scrollback = 0
		snapshot = emulator.snapshot(offset: 0)

		var request = URLRequest(url: url)
		request.setValue("binary", forHTTPHeaderField: "Sec-WebSocket-Protocol")
		let task = URLSession.shared.webSocketTask(with: request)
		self.task = task
		task.resume()
		sendResize(cols, rows)
		receiveLoop()
	}

	func close() {
		closedByUser = true
		task?.cancel(with: .normalClosure, reason: Data("user".utf8))
		task = nil
		phase = .ended
		status = "Oturum kapandı"
	}

	func send(text: String) {
		guard !text.isEmpty else { return }
		scrollOffset = 0
		sendFrame([0] + Array(text.utf8))
	}

	func sendResize(_ cols: Int, _ rows: Int) {
		sendFrame([
			1,
			UInt8((cols >> 8) & 0xff), UInt8(cols & 0xff),
			UInt8((rows >> 8) & 0xff), UInt8(rows & 0xff)
		])
	}

	/// Match the PTY to the on-screen grid (web xterm's FitAddon does the same).
	func resize(cols newCols: Int, rows newRows: Int) {
		let c = min(max(newCols, 20), 200)
		let r = min(max(newRows, 10), 120)
		guard c != cols || r != rows else { return }
		cols = c
		rows = r
		emulator.resize(cols: c, rows: r)
		scrollOffset = 0
		scrollback = emulator.scrollbackCount
		snapshot = emulator.snapshot(offset: 0)
		sendResize(c, r)
	}

	func scroll(by rows: Int) {
		let next = min(max(scrollOffset + rows, 0), scrollback)
		guard next != scrollOffset else { return }
		scrollOffset = next
		snapshot = emulator.snapshot(offset: scrollOffset)
	}

	func scrollToBottom() {
		guard scrollOffset != 0 else { return }
		scrollOffset = 0
		snapshot = emulator.snapshot(offset: 0)
	}

	// -----------------------------------------------------------------------
	// Receive
	// -----------------------------------------------------------------------

	private func receiveLoop() {
		task?.receive { [weak self] result in
			Task { @MainActor in
				guard let self else { return }
				switch result {
				case .success(.data(let data)):
					self.feed(Array(data))
					self.receiveLoop()
				case .success(.string(let text)):
					self.feed(Array(text.utf8))
					self.receiveLoop()
				case .failure(let error):
					self.finishWithError(error)
				@unknown default:
					self.finishWithError(nil)
				}
			}
		}
	}

	private func feed(_ bytes: [UInt8]) {
		let text = decodeStream(bytes)
		guard !text.isEmpty else { return }
		if phase == .connecting {
			phase = .connected
			status = nil
		}
		emulator.write(text)
		scheduleScreen()
	}

	private func scheduleScreen() {
		if screenQueued { return }
		screenQueued = true
		Task { @MainActor in
			try? await Task.sleep(for: .milliseconds(24))
			self.screenQueued = false
			self.scrollback = self.emulator.scrollbackCount
			if self.scrollOffset > self.scrollback { self.scrollOffset = self.scrollback }
			self.snapshot = self.emulator.snapshot(offset: self.scrollOffset)
		}
	}

	private func sendFrame(_ bytes: [UInt8]) {
		task?.send(.data(Data(bytes))) { _ in }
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

	private func explain(_ code: Int, _ reason: String) -> String {
		if reason == "shell_exited" { return "Kabuk kapandı" }
		if reason == "browser_closed" || reason == "user" || code == 1000 { return "Oturum kapandı" }
		if code == 4404 || reason.contains("offline") { return "Tahta çevrimdışı" }
		if code == 4409 { return "Bu tahtada zaten açık bir terminal var" }
		if code == 4401 || code == 4403 { return "Oturum bileti geçersiz" }
		if reason.contains("pty") { return "Kabuk başlatılamadı: \(reason)" }
		if code == 4500 || reason.contains("refused") { return "Tahta bağlantıyı reddetti: \(reason)" }
		return "Bağlantı kesildi: \(reason.isEmpty ? String(code) : reason)"
	}

	/// Streaming UTF-8 decoder: holds back an incomplete multi-byte sequence at the tail so a
	/// terminal draw split across WebSocket frames never prints a replacement character.
	private func decodeStream(_ bytes: [UInt8]) -> String {
		pendingBytes.append(contentsOf: bytes)
		guard !pendingBytes.isEmpty else { return "" }
		var hold = 0
		var index = pendingBytes.count - 1
		var continuations = 0
		while index >= 0, continuations < 3, pendingBytes[index] & 0b1100_0000 == 0b1000_0000 {
			index -= 1
			continuations += 1
		}
		if index >= 0 {
			let lead = pendingBytes[index]
			let expected: Int
			switch lead {
			case 0b1100_0000...0b1101_1111: expected = 2
			case 0b1110_0000...0b1110_1111: expected = 3
			case 0b1111_0000...0b1111_0111: expected = 4
			default: expected = 1
			}
			let have = pendingBytes.count - index
			if have < expected { hold = have }
		} else {
			hold = continuations
		}
		let safeEnd = pendingBytes.count - hold
		guard safeEnd > 0 else { return "" }
		let text = String(decoding: pendingBytes[0..<safeEnd], as: UTF8.self)
		pendingBytes.removeFirst(safeEnd)
		return text
	}
}

/// Small xterm parser. It implements the subset used by bash, apt, nano and common CLI tools:
/// cursor movement, erase/insert/delete, scroll regions, 16/256/true colour, underline/inverse,
/// alternate screen and a bounded scrollback. Unknown CSI/OSC sequences are consumed like xterm.
private final class TerminalEmulator {
	private enum EscState { case none, esc, csi, osc, oscEsc, charset }

	private(set) var cols: Int
	private(set) var rows: Int
	private var screen: [[TermCell]]
	private var savedScreen: [[TermCell]]?
	private var inAlt = false
	private var altCursor = (0, 0)
	private var cursorX = 0
	private var cursorY = 0
	private var savedCursor = (0, 0)
	private var scrollTop = 0
	private var scrollBottom: Int
	private var fg = -1
	private var bg = -1
	private var bold = false
	private var underline = false
	private var inverse = false
	private var cursorVisible = true
	private var state: EscState = .none
	private var csi = ""
	private var osc = ""
	private var pendingWrap = false
	private var scrollback: [[TermCell]] = []

	init(cols: Int, rows: Int) {
		self.cols = cols
		self.rows = rows
		scrollBottom = rows - 1
		screen = Array(repeating: [], count: rows).map { _ in Self.blankRow(cols) }
	}

	var scrollbackCount: Int { scrollback.count }

	func reset() {
		screen = Array(repeating: [], count: rows).map { _ in Self.blankRow(cols) }
		savedScreen = nil
		inAlt = false
		cursorX = 0
		cursorY = 0
		scrollTop = 0
		scrollBottom = rows - 1
		fg = -1
		bg = -1
		bold = false
		underline = false
		inverse = false
		cursorVisible = true
		state = .none
		csi = ""
		osc = ""
		pendingWrap = false
		scrollback.removeAll(keepingCapacity: true)
	}

	/// Keep the visible content on a viewport resize (web xterm reflows through FitAddon).
	func resize(cols newCols: Int, rows newRows: Int) {
		let c = min(max(newCols, 20), 200)
		let r = min(max(newRows, 10), 120)
		guard c != cols || r != rows else { return }
		let old = screen
		let oldCols = cols
		let oldRows = rows
		cols = c
		rows = r
		screen = Array(repeating: [], count: r).map { _ in Self.blankRow(c) }
		for y in 0..<min(oldRows, r) {
			for x in 0..<min(oldCols, c) {
				screen[y][x] = old[y][x]
			}
		}
		cursorX = min(cursorX, c - 1)
		cursorY = min(cursorY, r - 1)
		scrollTop = 0
		scrollBottom = r - 1
		savedScreen = nil
		inAlt = false
		pendingWrap = false
		scrollback.removeAll(keepingCapacity: true)
	}

	func snapshot(offset: Int) -> TerminalSnapshot {
		let off = min(max(offset, 0), scrollback.count)
		let end = scrollback.count + rows - off
		let start = max(0, end - rows)
		var lines: [[TermCell]] = []
		lines.reserveCapacity(rows)
		for i in start..<end {
			if i < scrollback.count {
				lines.append(scrollback[i])
			} else {
				lines.append(screen[i - scrollback.count])
			}
		}
		while lines.count < rows { lines.append(Self.blankRow(cols)) }
		if off == 0, cursorVisible, cursorX >= 0, cursorX < cols, cursorY >= 0, cursorY < rows {
			var cell = lines[cursorY][cursorX]
			cell.cursor = true
			lines[cursorY][cursorX] = cell
		}
		return TerminalSnapshot(cols: cols, rows: rows, lines: lines, scrollback: scrollback.count)
	}

	func write(_ text: String) {
		// Iterate scalars, not Characters: Swift folds CRLF into one grapheme, but the terminal needs
		// the carriage return and line feed as separate controls.
		for scalar in text.unicodeScalars {
			handle(Character(scalar))
		}
	}

	private func handle(_ c: Character) {
		switch state {
		case .none:
			switch c {
			case "\u{1b}":
				state = .esc
			case "\r":
				cursorX = 0
				pendingWrap = false
			case "\n":
				lineFeed()
			case "\u{08}":
				if cursorX > 0 { cursorX -= 1 }
				pendingWrap = false
			case "\t":
				cursorX = ((cursorX / 8) + 1) * 8
				if cursorX >= cols { cursorX = cols - 1 }
				pendingWrap = false
			case "\u{07}":
				break
			default:
				if let scalar = c.unicodeScalars.first, scalar.value >= 32, scalar.value != 127 {
					put(c)
				}
			}
		case .esc:
			switch c {
			case "[":
				state = .csi
				csi = ""
			case "]":
				state = .osc
				osc = ""
			case "(", ")", "*", "+":
				state = .charset
			case "7":
				savedCursor = (cursorX, cursorY)
				state = .none
			case "8":
				cursorX = savedCursor.0
				cursorY = savedCursor.1
				state = .none
			case "D":
				lineFeed()
				state = .none
			case "E":
				cursorX = 0
				lineFeed()
				state = .none
			case "M":
				reverseIndex()
				state = .none
			case "c":
				reset()
				state = .none
			case "=", ">":
				state = .none
			default:
				state = .none
			}
		case .csi:
			if c.isASCII, let value = c.asciiValue, value >= 0x40, value <= 0x7E {
				applyCSI(csi, c)
				state = .none
			} else if c == "\u{1b}" {
				state = .esc
			} else if csi.count < 128 {
				csi.append(c)
			}
		case .osc:
			switch c {
			case "\u{07}":
				state = .none
			case "\u{1b}":
				state = .oscEsc
			default:
				if osc.count < 4096 { osc.append(c) }
			}
		case .oscEsc:
			if c == "\\" {
				state = .none
			} else {
				state = .osc
				if osc.count < 4096 { osc.append(c) }
			}
		case .charset:
			state = .none
		}
	}

	private func put(_ char: Character) {
		if pendingWrap {
			cursorX = 0
			lineFeed()
			pendingWrap = false
		}
		guard cursorY >= 0, cursorY < rows, cursorX >= 0, cursorX < cols else { return }
		screen[cursorY][cursorX] = TermCell(
			char: String(char),
			fg: fg,
			bg: bg,
			bold: bold,
			underline: underline,
			inverse: inverse
		)
		if cursorX == cols - 1 { pendingWrap = true } else { cursorX += 1 }
	}

	private func lineFeed() {
		pendingWrap = false
		if cursorY == scrollBottom {
			scrollUp()
		} else if cursorY < rows - 1 {
			cursorY += 1
		}
	}

	private func reverseIndex() {
		if cursorY == scrollTop {
			screen.remove(at: min(scrollBottom, rows - 1))
			screen.insert(blankRow(), at: max(0, min(scrollTop, rows - 1)))
		} else if cursorY > 0 {
			cursorY -= 1
		}
	}

	private func scrollUp() {
		let top = min(max(scrollTop, 0), rows - 1)
		let bottom = min(max(scrollBottom, top), rows - 1)
		if top == 0, bottom == rows - 1, !inAlt {
			scrollback.append(screen[top])
			while scrollback.count > 2000 { scrollback.removeFirst() }
		}
		screen.remove(at: top)
		screen.insert(blankRow(), at: bottom)
	}

	private func applyCSI(_ raw: String, _ final: Character) {
		let privateMode = raw.hasPrefix("?")
		let body = privateMode ? String(raw.dropFirst()) : raw
		let params = body.isEmpty
			? []
			: body.split(separator: ";", omittingEmptySubsequences: false).map { Int($0) ?? 0 }
		let n = max(params.first ?? 0, 1)

		func value(_ index: Int, _ fallback: Int) -> Int {
			index < params.count ? params[index] : fallback
		}

		switch final {
		case "A": cursorY = max(cursorY - n, 0)
		case "B": cursorY = min(cursorY + n, rows - 1)
		case "C": cursorX = min(cursorX + n, cols - 1)
		case "D": cursorX = max(cursorX - n, 0)
		case "E":
			cursorX = 0
			cursorY = min(cursorY + n, rows - 1)
		case "F":
			cursorX = 0
			cursorY = max(cursorY - n, 0)
		case "G": cursorX = min(max(n - 1, 0), cols - 1)
		case "d": cursorY = min(max(n - 1, 0), rows - 1)
		case "H", "f":
			cursorY = min(max(max(value(0, 1), 1) - 1, 0), rows - 1)
			cursorX = min(max(max(value(1, 1), 1) - 1, 0), cols - 1)
		case "J": eraseDisplay(params.first ?? 0)
		case "K": eraseLine(params.first ?? 0)
		case "L": insertLines(n)
		case "M": deleteLines(n)
		case "P": deleteChars(n)
		case "@": insertChars(n)
		case "X": eraseChars(n)
		case "S": for _ in 0..<n { scrollUp() }
		case "T": for _ in 0..<n { reverseIndex() }
		case "m": applySGR(params)
		case "r":
			let top = max(value(0, 1), 1) - 1
			let bottom = max(value(1, rows), 1) - 1
			if top >= 0, top < rows, bottom >= 0, bottom < rows, top < bottom {
				scrollTop = top
				scrollBottom = bottom
				cursorX = 0
				cursorY = top
			}
		case "h": if privateMode { setMode(params, on: true) }
		case "l": if privateMode { setMode(params, on: false) }
		case "s": savedCursor = (cursorX, cursorY)
		case "u":
			cursorX = savedCursor.0
			cursorY = savedCursor.1
		default:
			break
		}
		pendingWrap = false
	}

	private func setMode(_ params: [Int], on: Bool) {
		for mode in params {
			switch mode {
			case 25: cursorVisible = on
			case 1049, 47:
				if on { enterAlt() } else { leaveAlt() }
			default:
				break
			}
		}
	}

	private func enterAlt() {
		guard !inAlt else { return }
		savedScreen = screen
		altCursor = (cursorX, cursorY)
		inAlt = true
		screen = Array(repeating: [], count: rows).map { _ in Self.blankRow(cols) }
		cursorX = 0
		cursorY = 0
	}

	private func leaveAlt() {
		guard let saved = savedScreen else { return }
		screen = saved
		savedScreen = nil
		inAlt = false
		cursorX = altCursor.0
		cursorY = altCursor.1
	}

	private func eraseDisplay(_ mode: Int) {
		switch mode {
		case 0:
			eraseLine(0)
			if cursorY + 1 < rows {
				for y in (cursorY + 1)..<rows { screen[y] = blankRow() }
			}
		case 1:
			eraseLine(1)
			if cursorY > 0 {
				for y in 0..<cursorY { screen[y] = blankRow() }
			}
		case 2, 3:
			for y in 0..<rows { screen[y] = blankRow() }
			if mode == 3 { scrollback.removeAll(keepingCapacity: true) }
		default:
			break
		}
	}

	private func eraseLine(_ mode: Int) {
		guard cursorY >= 0, cursorY < rows else { return }
		switch mode {
		case 0:
			if cursorX < cols {
				for x in cursorX..<cols { screen[cursorY][x] = blankCell() }
			}
		case 1:
			for x in 0...min(cursorX, cols - 1) { screen[cursorY][x] = blankCell() }
		case 2:
			for x in 0..<cols { screen[cursorY][x] = blankCell() }
		default:
			break
		}
	}

	private func insertLines(_ n: Int) {
		let count = min(n, scrollBottom - cursorY + 1)
		guard count > 0 else { return }
		for _ in 0..<count {
			screen.remove(at: min(scrollBottom, rows - 1))
			screen.insert(blankRow(), at: max(0, min(cursorY, rows - 1)))
		}
	}

	private func deleteLines(_ n: Int) {
		let count = min(n, scrollBottom - cursorY + 1)
		guard count > 0 else { return }
		for _ in 0..<count {
			screen.remove(at: max(0, min(cursorY, rows - 1)))
			screen.insert(blankRow(), at: min(scrollBottom, rows - 1))
		}
	}

	private func deleteChars(_ n: Int) {
		guard cursorY >= 0, cursorY < rows else { return }
		let count = min(n, cols - cursorX)
		guard count > 0 else { return }
		var row = screen[cursorY]
		row.removeSubrange(cursorX..<(cursorX + count))
		row.append(contentsOf: (0..<count).map { _ in blankCell() })
		screen[cursorY] = row
	}

	private func insertChars(_ n: Int) {
		guard cursorY >= 0, cursorY < rows else { return }
		let count = min(n, cols - cursorX)
		guard count > 0 else { return }
		var row = screen[cursorY]
		row.removeSubrange((cols - count)..<cols)
		row.insert(contentsOf: (0..<count).map { _ in blankCell() }, at: cursorX)
		screen[cursorY] = row
	}

	private func eraseChars(_ n: Int) {
		guard cursorY >= 0, cursorY < rows else { return }
		let end = min(cursorX + n, cols)
		guard cursorX < end else { return }
		for x in cursorX..<end { screen[cursorY][x] = blankCell() }
	}

	private func applySGR(_ params: [Int]) {
		var i = 0
		while i < params.count {
			let p = params[i]
			switch p {
			case 0:
				fg = -1
				bg = -1
				bold = false
				underline = false
				inverse = false
			case 1: bold = true
			case 4: underline = true
			case 7: inverse = true
			case 21, 22: bold = false
			case 24: underline = false
			case 27: inverse = false
			case 30...37: fg = p - 30
			case 39: fg = -1
			case 40...47: bg = p - 40
			case 49: bg = -1
			case 90...97: fg = p - 90 + 8
			case 100...107: bg = p - 100 + 8
			case 38, 48:
				let targetFg = p == 38
				let kind = i + 1 < params.count ? params[i + 1] : -1
				if kind == 5 {
					let color = i + 2 < params.count ? min(max(params[i + 2], 0), 255) : -1
					if targetFg { fg = color } else { bg = color }
					i += 2
				} else if kind == 2 {
					let r = i + 2 < params.count ? min(max(params[i + 2], 0), 255) : 0
					let g = i + 3 < params.count ? min(max(params[i + 3], 0), 255) : 0
					let b = i + 4 < params.count ? min(max(params[i + 4], 0), 255) : 0
					let rgb = 0x100_0000 | (r << 16) | (g << 8) | b
					if targetFg { fg = rgb } else { bg = rgb }
					i += 4
				}
			default:
				break
			}
			i += 1
		}
	}

	private func blankCell() -> TermCell {
		TermCell(char: " ", fg: fg, bg: bg, bold: bold, underline: underline, inverse: inverse)
	}

	private func blankRow() -> [TermCell] {
		(0..<cols).map { _ in blankCell() }
	}

	private static func blankRow(_ cols: Int) -> [TermCell] {
		(0..<cols).map { _ in TermCell() }
	}
}
