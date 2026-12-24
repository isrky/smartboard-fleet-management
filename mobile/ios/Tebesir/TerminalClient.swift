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
	/// Lines scrolled back from the newest output.
	let offset: Int
}

/// Native PTY client. The gateway relay is byte-transparent; browser -> agent payloads use the
/// documented one-byte tag (0x00 keystrokes, 0x01 resize), agent -> browser is raw UTF-8 output.
/// The screen is rendered by the xterm-compatible parser below, not by a WebView.
///
/// Parsing happens on `queue`; `onEvent` is called on the main queue.
final class TerminalClient: @unchecked Sendable {
	enum Event {
		case connected
		case screen(TerminalSnapshot)
		case ended(TunnelEnd)
	}

	private let onEvent: (Event) -> Void
	private let queue = DispatchQueue(label: "tr.edu.tebesir.terminal", qos: .userInitiated)
	private let emulator: TerminalEmulator
	private var socket: TunnelSocket?
	private var decoder = StreamDecoder()
	private var connected = false
	private var offset = 0
	private var drawing = false

	init(cols: Int, rows: Int, onEvent: @escaping (Event) -> Void) {
		emulator = TerminalEmulator(cols: cols, rows: rows)
		self.onEvent = onEvent
	}

	func connect(_ url: URL) {
		queue.async { [self] in
			let socket = TunnelSocket(
				queue: queue,
				onData: { [weak self] in self?.receive($0) },
				onEnd: { [weak self] in self?.emit(.ended($0)) }
			)
			self.socket = socket
			emulator.onReply = { [weak self] in self?.write($0) }
			socket.open(url)
			sendSize()
		}
	}

	func close() {
		queue.async { [self] in socket?.close() }
	}

	func send(_ text: String) {
		queue.async { [self] in type(text) }
	}

	/// Pasted text is marked when the program asked for it, so an editor does not re-indent it and a
	/// shell does not run its lines one by one.
	func paste(_ text: String) {
		queue.async { [self] in
			let lines = text.replacingOccurrences(of: "\r\n", with: "\r").replacingOccurrences(of: "\n", with: "\r")
			type(emulator.bracketedPaste ? "\u{1b}[200~\(lines)\u{1b}[201~" : lines)
		}
	}

	func press(_ key: RemoteKey) {
		queue.async { [self] in
			// Programs such as nano switch the arrows to "application" codes.
			let arrow = emulator.applicationCursor ? "\u{1b}O" : "\u{1b}["
			switch key {
			case .enter: type("\r")
			case .backspace: type("\u{7f}")
			case .tab: type("\t")
			case .escape: type("\u{1b}")
			case .up: type(arrow + "A")
			case .down: type(arrow + "B")
			case .right: type(arrow + "C")
			case .left: type(arrow + "D")
			case .home: type(arrow + "H")
			case .end: type(arrow + "F")
			case .pageUp: type("\u{1b}[5~")
			case .pageDown: type("\u{1b}[6~")
			case .delete: type("\u{1b}[3~")
			}
		}
	}

	/// Ctrl plus a letter, or one of `@ [ \ ] ^ _` and space.
	func control(_ char: Character) {
		guard let value = char == " " ? 0x40 : char.uppercased().first?.asciiValue, (0x40...0x5F).contains(value) else { return }
		send(String(UnicodeScalar(value & 0x1F)))
	}

	/// Match the PTY to the on-screen grid (web xterm's FitAddon does the same).
	func resize(cols: Int, rows: Int) {
		queue.async { [self] in
			guard cols != emulator.cols || rows != emulator.rows else { return }
			emulator.resize(cols: cols, rows: rows)
			offset = min(offset, emulator.scrollbackCount)
			sendSize()
			draw()
		}
	}

	/// Positive looks further back.
	func scroll(by lines: Int) {
		queue.async { [self] in scrollTo(offset + lines) }
	}

	func scrollToBottom() {
		queue.async { [self] in scrollTo(0) }
	}

	private func scrollTo(_ value: Int) {
		let next = min(max(value, 0), emulator.scrollbackCount)
		guard next != offset else { return }
		offset = next
		draw()
	}

	private func type(_ text: String) {
		scrollTo(0)
		write(text)
	}

	private func write(_ text: String) {
		guard !text.isEmpty else { return }
		socket?.send([0] + Array(text.utf8))
	}

	private func sendSize() {
		let (cols, rows) = (emulator.cols, emulator.rows)
		socket?.send([1, UInt8(cols >> 8), UInt8(cols & 0xFF), UInt8(rows >> 8), UInt8(rows & 0xFF)])
	}

	private func receive(_ data: Data) {
		let before = emulator.scrolledOut
		emulator.write(decoder.decode(data))
		// Keep showing the same lines while the user reads back.
		if offset > 0 { offset = min(offset + emulator.scrolledOut - before, emulator.scrollbackCount) }
		if !connected {
			connected = true
			emit(.connected)
		}
		draw()
	}

	private func draw() {
		guard !drawing else { return }
		drawing = true
		queue.asyncAfter(deadline: .now() + .milliseconds(24)) { [self] in
			drawing = false
			emit(.screen(emulator.snapshot(offset: offset)))
		}
	}

	private func emit(_ event: Event) {
		let onEvent = onEvent
		DispatchQueue.main.async { onEvent(event) }
	}
}

/// Streaming UTF-8 decoder: holds back an incomplete multi-byte sequence at the tail, so a character
/// split across two messages is not shown as a replacement character.
struct StreamDecoder {
	private var pending: [UInt8] = []

	mutating func decode(_ data: Data) -> String {
		pending.append(contentsOf: data)
		var hold = 0
		for back in 1...4 where back <= pending.count {
			let byte = pending[pending.count - back]
			if byte & 0b1100_0000 == 0b1000_0000 { continue }
			let expected = byte >= 0xF0 ? 4 : byte >= 0xE0 ? 3 : byte >= 0xC0 ? 2 : 1
			if back < expected { hold = back }
			break
		}
		let text = String(decoding: pending.dropLast(hold), as: UTF8.self)
		pending = Array(pending.suffix(hold))
		return text
	}
}

/// Small xterm parser. It implements the subset used by bash, apt, nano and common CLI tools:
/// cursor movement, erase/insert/delete, scroll regions, 16/256/true colour, underline/inverse,
/// alternate screen and a bounded scrollback. answers to status requests. Unknown CSI/OSC sequences are consumed like xterm.
final class TerminalEmulator {
	private enum EscState { case none, esc, csi, string, stringEsc, charset, charsetOther, skip }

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
	private var pendingWrap = false
	private var autowrap = true
	/// `ESC ( 0`: letters draw box lines, as older curses programs expect.
	private var lineDrawing = false
	private var lastChar: Character = " "
	private var scrollback: [[TermCell]] = []
	/// Lines ever moved to the scrollback; keeps counting when the oldest are dropped.
	private(set) var scrolledOut = 0
	private(set) var applicationCursor = false
	private(set) var bracketedPaste = false
	/// Answers to questions a program asks the terminal.
	var onReply: ((String) -> Void)?

	init(cols: Int, rows: Int) {
		self.cols = cols
		self.rows = rows
		scrollBottom = rows - 1
		screen = (0..<rows).map { _ in Self.blankRow(cols) }
	}

	var scrollbackCount: Int { scrollback.count }

	private func softReset() {
		scrollTop = 0
		scrollBottom = rows - 1
		resetStyle()
		cursorVisible = true
		pendingWrap = false
		autowrap = true
		lineDrawing = false
		applicationCursor = false
		bracketedPaste = false
	}

	private func resetStyle() {
		fg = -1
		bg = -1
		bold = false
		underline = false
		inverse = false
	}

	private func reset() {
		softReset()
		screen = (0..<rows).map { _ in Self.blankRow(cols) }
		savedScreen = nil
		inAlt = false
		cursorX = 0
		cursorY = 0
		savedCursor = (0, 0)
		scrollback.removeAll()
	}

	/// Keeps what is on screen; lines that no longer fit above the cursor move to the scrollback.
	func resize(cols newCols: Int, rows newRows: Int) {
		func fit(_ lines: [[TermCell]], cursor: Int, keep: Bool) -> (lines: [[TermCell]], dropped: Int) {
			let dropped = max(0, cursor + 1 - newRows)
			if keep { lines.prefix(dropped).forEach(remember) }
			var out = lines.dropFirst(dropped).prefix(newRows).map { row in
				Array(row.prefix(newCols)) + Array(repeating: TermCell(), count: max(0, newCols - row.count))
			}
			while out.count < newRows { out.append(Self.blankRow(newCols)) }
			return (out, dropped)
		}
		if let saved = savedScreen {
			let main = fit(saved, cursor: altCursor.1, keep: true)
			savedScreen = main.lines
			altCursor = (min(altCursor.0, newCols - 1), altCursor.1 - main.dropped)
		}
		let current = fit(screen, cursor: cursorY, keep: !inAlt)
		screen = current.lines
		cols = newCols
		rows = newRows
		cursorX = min(cursorX, cols - 1)
		cursorY -= current.dropped
		savedCursor = (min(savedCursor.0, cols - 1), min(savedCursor.1, rows - 1))
		scrollTop = 0
		scrollBottom = rows - 1
		pendingWrap = false
	}

	private func remember(_ row: [TermCell]) {
		scrollback.append(row)
		scrolledOut += 1
		if scrollback.count > 2200 { scrollback.removeFirst(200) }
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
		if off == 0, cursorVisible, cursorX >= 0, cursorX < cols, cursorY >= 0, cursorY < rows {
			var cell = lines[cursorY][cursorX]
			cell.cursor = true
			lines[cursorY][cursorX] = cell
		}
		return TerminalSnapshot(cols: cols, rows: rows, lines: lines, scrollback: scrollback.count, offset: off)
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
			case "\n", "\u{0b}", "\u{0c}":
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
			case "]", "P", "X", "^", "_":
				state = .string
			case "(":
				state = .charset
			case ")", "*", "+":
				state = .charsetOther
			case "#", "%", " ":
				state = .skip
			case "7":
				savedCursor = (cursorX, cursorY)
				state = .none
			case "8":
				restoreCursor()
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
		case .string:
			// Window titles and other strings are not shown.
			if c == "\u{07}" { state = .none } else if c == "\u{1b}" { state = .stringEsc }
		case .stringEsc:
			if c == "\\" {
				state = .none
			} else {
				// Not a terminator: the string was cut off by a new sequence.
				state = .esc
				handle(c)
			}
		case .charset:
			lineDrawing = c == "0"
			state = .none
		case .charsetOther, .skip:
			state = .none
		}
	}

	private static let boxes: [Character: Character] = [
		"j": "┘", "k": "┐", "l": "┌", "m": "└", "n": "┼", "q": "─", "t": "├", "u": "┤", "v": "┴", "w": "┬",
		"x": "│", "a": "▒", "`": "◆", "f": "°", "g": "±", "~": "·", "o": "⎺", "s": "⎽", "y": "≤", "z": "≥"
	]

	private func put(_ raw: Character) {
		if let scalar = raw.unicodeScalars.first, scalar.value >= 0x300, isMark(scalar) {
			// Accents and joiners belong to the character before them.
			let x = pendingWrap ? cursorX : cursorX - 1
			if x >= 0, screen[cursorY][x].char.count == 1 { screen[cursorY][x].char.unicodeScalars.append(scalar) }
			return
		}
		let char = lineDrawing ? Self.boxes[raw] ?? raw : raw
		lastChar = raw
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
		if cursorX == cols - 1 { pendingWrap = autowrap } else { cursorX += 1 }
	}

	private func isMark(_ scalar: Unicode.Scalar) -> Bool {
		switch scalar.properties.generalCategory {
		case .nonspacingMark, .enclosingMark, .format: return true
		default: return false
		}
	}

	private func restoreCursor() {
		cursorX = min(savedCursor.0, cols - 1)
		cursorY = min(savedCursor.1, rows - 1)
		pendingWrap = false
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
		pendingWrap = false
		if cursorY == scrollTop {
			scrollDown()
		} else if cursorY > 0 {
			cursorY -= 1
		}
	}

	private func scrollUp() {
		if scrollTop == 0, !inAlt { remember(screen[0]) }
		screen.remove(at: scrollTop)
		screen.insert(blankRow(), at: scrollBottom)
	}

	private func scrollDown() {
		screen.remove(at: scrollBottom)
		screen.insert(blankRow(), at: scrollTop)
	}

	private func applyCSI(_ raw: String, _ final: Character) {
		// `?`, `>`, `<` and `=` mark other commands that share the final letter; `!`, `"`, `$` and
		// space before the final letter do as well.
		let prefix = raw.first.flatMap { "?><=".contains($0) ? $0 : nil }
		let body = prefix == nil ? raw : String(raw.dropFirst())
		if body.contains(where: { !$0.isNumber && $0 != ";" && $0 != ":" }) {
			if body == "!", final == "p" { softReset() }
			return
		}
		if prefix != nil {
			applyPrivate(prefix, body.split(separator: ";").compactMap { Int($0) }, final)
			return
		}
		if final == "m" { return applySGR(body) }
		let params = body.isEmpty
			? []
			: body.split(separator: ";", omittingEmptySubsequences: false).map { min(Int($0) ?? 0, 9999) }
		let n = max(params.first ?? 0, 1)

		func value(_ index: Int, _ fallback: Int) -> Int {
			index < params.count ? params[index] : fallback
		}

		// Inside the scroll region the cursor stops at its edges.
		let top = cursorY >= scrollTop ? scrollTop : 0
		let bottom = cursorY <= scrollBottom ? scrollBottom : rows - 1

		switch final {
		case "c":
			onReply?("\u{1b}[?1;2c")
			return
		case "n":
			if params.first == 5 { onReply?("\u{1b}[0n") }
			if params.first == 6 { onReply?("\u{1b}[\(cursorY + 1);\(cursorX + 1)R") }
			return
		case "b":
			for _ in 0..<min(n, cols) { put(lastChar) }
			return
		case "A": cursorY = max(cursorY - n, top)
		case "B", "e": cursorY = min(cursorY + n, bottom)
		case "I": cursorX = min((cursorX / 8 + n) * 8, cols - 1)
		case "Z": cursorX = max(((cursorX + 7) / 8 - n) * 8, 0)
		case "C", "a": cursorX = min(cursorX + n, cols - 1)
		case "D": cursorX = max(cursorX - n, 0)
		case "E":
			cursorX = 0
			cursorY = min(cursorY + n, bottom)
		case "F":
			cursorX = 0
			cursorY = max(cursorY - n, top)
		case "G", "`": cursorX = min(max(n - 1, 0), cols - 1)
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
		case "S": for _ in 0..<min(n, rows) { scrollUp() }
		case "T": for _ in 0..<min(n, rows) { scrollDown() }
		case "r":
			let first = max(value(0, 1), 1) - 1
			let last = min(value(1, 0) == 0 ? rows : value(1, 0), rows) - 1
			if first < last {
				scrollTop = first
				scrollBottom = last
				cursorX = 0
				cursorY = 0
			}
		case "s": savedCursor = (cursorX, cursorY)
		case "u": restoreCursor()
		default:
			return
		}
		pendingWrap = false
	}

	private func applyPrivate(_ prefix: Character?, _ params: [Int], _ final: Character) {
		switch (prefix, final) {
		case ("?", "h"): setMode(params, on: true)
		case ("?", "l"): setMode(params, on: false)
		case ("?", "n"): if params.first == 6 { onReply?("\u{1b}[?\(cursorY + 1);\(cursorX + 1)R") }
		case (">", "c"): onReply?("\u{1b}[>0;276;0c")
		default: break
		}
	}

	private func setMode(_ params: [Int], on: Bool) {
		for mode in params {
			switch mode {
			case 1: applicationCursor = on
			case 7: autowrap = on
			case 25: cursorVisible = on
			case 2004: bracketedPaste = on
			case 1048: if on { savedCursor = (cursorX, cursorY) } else { restoreCursor() }
			case 47, 1047, 1049:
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
		screen = (0..<rows).map { _ in Self.blankRow(cols) }
		scrollTop = 0
		scrollBottom = rows - 1
		pendingWrap = false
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
		scrollTop = 0
		scrollBottom = rows - 1
		pendingWrap = false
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
		case 2:
			for y in 0..<rows { screen[y] = blankRow() }
		case 3:
			scrollback.removeAll()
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
		guard cursorY >= scrollTop, cursorY <= scrollBottom else { return }
		let count = min(n, scrollBottom - cursorY + 1)
		for _ in 0..<count {
			screen.remove(at: min(scrollBottom, rows - 1))
			screen.insert(blankRow(), at: max(0, min(cursorY, rows - 1)))
		}
	}

	private func deleteLines(_ n: Int) {
		guard cursorY >= scrollTop, cursorY <= scrollBottom else { return }
		let count = min(n, scrollBottom - cursorY + 1)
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

	private func applySGR(_ body: String) {
		// The newer spelling uses colons: `4:3` (curly underline), `38:2::r:g:b`, `38:5:n`.
		let params = body.split(separator: ";", omittingEmptySubsequences: false).flatMap { part -> [Int] in
			let pieces = part.split(separator: ":", omittingEmptySubsequences: false).map { Int($0) ?? 0 }
			guard pieces.count > 1 else { return [pieces.first ?? 0] }
			if pieces[0] == 4 { return [pieces[1] == 0 ? 24 : 4] }
			if pieces.count == 6, pieces[1] == 2 { return [pieces[0], 2] + pieces.suffix(3) }
			return pieces
		}
		var i = 0
		while i < params.count {
			let p = params[i]
			switch p {
			case 0: resetStyle()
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
					let color = i + 2 < params.count ? min(params[i + 2], 255) : -1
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
		// Erased cells keep only the background colour.
		TermCell(bg: bg)
	}

	private func blankRow() -> [TermCell] {
		(0..<cols).map { _ in blankCell() }
	}

	private static func blankRow(_ cols: Int) -> [TermCell] {
		(0..<cols).map { _ in TermCell() }
	}
}
