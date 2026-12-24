package tr.edu.tebesir.mobile.remote

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import kotlinx.coroutines.flow.first
import kotlinx.serialization.json.add
import tr.edu.tebesir.mobile.ui.text

private typealias Row = MutableList<TermCell>

/**
 * Small xterm parser. It implements the subset used by bash, apt, nano and common CLI tools:
 * cursor movement, erase/insert/delete, scroll regions, 16/256/true colour, underline/inverse,
 * alternate screen, a bounded scrollback and answers to status requests ([onReply]). Unknown
 * CSI/OSC sequences are consumed like xterm does.
 */
class TerminalEmulator(cols: Int, rows: Int, private val onReply: (String) -> Unit = {}) {
	private enum class Escape { None, Esc, Csi, Str, StrEsc, Charset, CharsetOther, Skip }

	var cols = cols
		private set
	var rows = rows
		private set
	private var screen: MutableList<Row> = emptyScreen()
	private var savedScreen: MutableList<Row>? = null
	private val inAlt get() = savedScreen != null
	private var altCursor = 0 to 0
	private var cursorX = 0
	private var cursorY = 0
	private var savedCursor = 0 to 0
	private var scrollTop = 0
	private var scrollBottom = rows - 1

	/** Style of the next character; its text is not used. */
	private var style = TermCell()
	private var cursorVisible = true
	private var state = Escape.None
	private val csi = StringBuilder()
	private var pendingWrap = false
	private var autowrap = true

	/** `ESC ( 0`: letters draw box lines, as older curses programs expect. */
	private var lineDrawing = false
	private var lastChar = ' '.code
	private val scrollback = ArrayDeque<List<TermCell>>()

	/** Lines ever moved to the scrollback; keeps counting when the oldest are dropped. */
	var scrolledOut = 0
		private set
	var applicationCursor = false
		private set
	var bracketedPaste = false
		private set

	val scrollbackCount: Int get() = scrollback.size

	private fun emptyScreen(): MutableList<Row> = MutableList(rows) { MutableList(cols) { BLANK } }

	private fun softReset() {
		scrollTop = 0
		scrollBottom = rows - 1
		style = TermCell()
		cursorVisible = true
		pendingWrap = false
		autowrap = true
		lineDrawing = false
		applicationCursor = false
		bracketedPaste = false
	}

	private fun reset() {
		softReset()
		screen = emptyScreen()
		savedScreen = null
		cursorX = 0
		cursorY = 0
		savedCursor = 0 to 0
		scrollback.clear()
	}

	/** Keeps what is on screen; lines that no longer fit above the cursor move to the scrollback. */
	fun resize(newCols: Int, newRows: Int) {
		fun fit(lines: List<Row>, cursor: Int, keep: Boolean): Pair<MutableList<Row>, Int> {
			val dropped = maxOf(0, cursor + 1 - newRows)
			if (keep) lines.take(dropped).forEach(::remember)
			val out = lines.drop(dropped).take(newRows).mapTo(mutableListOf<Row>()) { row ->
				MutableList(newCols) { x -> row.getOrElse(x) { BLANK } }
			}
			while (out.size < newRows) out.add(MutableList(newCols) { BLANK })
			return out to dropped
		}
		val alt = inAlt
		savedScreen?.let { saved ->
			val (lines, dropped) = fit(saved, altCursor.second, keep = true)
			savedScreen = lines
			altCursor = minOf(altCursor.first, newCols - 1) to altCursor.second - dropped
		}
		val (lines, dropped) = fit(screen, cursorY, keep = !alt)
		screen = lines
		cols = newCols
		rows = newRows
		cursorX = minOf(cursorX, cols - 1)
		cursorY -= dropped
		savedCursor = minOf(savedCursor.first, cols - 1) to minOf(savedCursor.second, rows - 1)
		scrollTop = 0
		scrollBottom = rows - 1
		pendingWrap = false
	}

	private fun remember(row: List<TermCell>) {
		scrollback.addLast(row)
		scrolledOut += 1
		if (scrollback.size > MAX_SCROLLBACK) scrollback.removeFirst()
	}

	fun snapshot(offset: Int): TerminalSnapshot {
		val back = offset.coerceIn(0, scrollback.size)
		val first = scrollback.size - back
		val lines = List(rows) { index ->
			val line = first + index
			// Lines in the scrollback never change again; those on screen do.
			if (line < scrollback.size) scrollback[line] else screen[line - scrollback.size].toList()
		}
		return TerminalSnapshot(cols, rows, lines, back, if (back == 0 && cursorVisible) cursorX to cursorY else null)
	}

	fun write(text: String) {
		var index = 0
		while (index < text.length) {
			val char = text.codePointAt(index)
			handle(char)
			index += Character.charCount(char)
		}
	}

	private fun handle(char: Int) {
		val c = if (char < 0x80) char.toChar() else '\uFFFF'
		when (state) {
			Escape.None -> when (char) {
				0x1B -> state = Escape.Esc
				0x0D -> {
					cursorX = 0
					pendingWrap = false
				}
				0x0A, 0x0B, 0x0C -> lineFeed()
				0x08 -> {
					if (cursorX > 0) cursorX -= 1
					pendingWrap = false
				}
				0x09 -> {
					cursorX = minOf((cursorX / 8 + 1) * 8, cols - 1)
					pendingWrap = false
				}
				else -> if (char >= 0x20 && char !in 0x7F..0x9F) put(char)
			}
			Escape.Esc -> {
				state = Escape.None
				when (c) {
					'[' -> {
						state = Escape.Csi
						csi.setLength(0)
					}
					']', 'P', 'X', '^', '_' -> state = Escape.Str
					'(' -> state = Escape.Charset
					')', '*', '+' -> state = Escape.CharsetOther
					'#', '%', ' ' -> state = Escape.Skip
					'7' -> savedCursor = cursorX to cursorY
					'8' -> restoreCursor()
					'D' -> lineFeed()
					'E' -> {
						cursorX = 0
						lineFeed()
					}
					'M' -> reverseIndex()
					'c' -> reset()
				}
			}
			Escape.Csi -> when {
				c in '@'..'~' -> {
					state = Escape.None
					applyCsi(csi.toString(), c)
				}
				char == 0x1B -> state = Escape.Esc
				csi.length < 128 -> csi.appendCodePoint(char)
			}
			// Window titles and other strings are not shown.
			Escape.Str -> if (char == 0x07) state = Escape.None else if (char == 0x1B) state = Escape.StrEsc
			Escape.StrEsc -> if (c == '\\') {
				state = Escape.None
			} else {
				// Not a terminator: the string was cut off by a new sequence.
				state = Escape.Esc
				handle(char)
			}
			Escape.Charset -> {
				lineDrawing = c == '0'
				state = Escape.None
			}
			Escape.CharsetOther, Escape.Skip -> state = Escape.None
		}
	}

	private fun put(char: Int) {
		if (char >= 0x300 && isMark(char)) {
			// Accents and joiners belong to the character before them.
			val x = if (pendingWrap) cursorX else cursorX - 1
			if (x >= 0) {
				val cell = screen[cursorY][x]
				if (cell.text.length < 16) screen[cursorY][x] = cell.copy(text = cell.text + String(Character.toChars(char)))
			}
			return
		}
		lastChar = char
		if (pendingWrap) {
			cursorX = 0
			lineFeed()
		}
		val text = BOXES[char.toChar()].takeIf { lineDrawing && char < 0x80 } ?: String(Character.toChars(char))
		screen[cursorY][cursorX] = style.copy(text = text)
		if (cursorX == cols - 1) pendingWrap = autowrap else cursorX += 1
	}

	private fun isMark(char: Int): Boolean = when (Character.getType(char).toByte()) {
		Character.NON_SPACING_MARK, Character.ENCLOSING_MARK, Character.FORMAT -> true
		else -> false
	}

	private fun restoreCursor() {
		cursorX = minOf(savedCursor.first, cols - 1)
		cursorY = minOf(savedCursor.second, rows - 1)
		pendingWrap = false
	}

	private fun lineFeed() {
		pendingWrap = false
		if (cursorY == scrollBottom) scrollUp() else if (cursorY < rows - 1) cursorY += 1
	}

	private fun reverseIndex() {
		pendingWrap = false
		if (cursorY == scrollTop) scrollDown() else if (cursorY > 0) cursorY -= 1
	}

	private fun scrollUp() {
		val row = screen.removeAt(scrollTop)
		if (scrollTop == 0 && !inAlt) remember(row)
		screen.add(scrollBottom, blankRow())
	}

	private fun scrollDown() {
		screen.removeAt(scrollBottom)
		screen.add(scrollTop, blankRow())
	}

	private fun applyCsi(raw: String, final: Char) {
		// `?`, `>`, `<` and `=` mark other commands that share the final letter; `!`, `"`, `$` and
		// space before the final letter do as well.
		val prefix = raw.firstOrNull()?.takeIf { it in "?><=" }
		val body = if (prefix == null) raw else raw.drop(1)
		if (body.any { it !in '0'..'9' && it != ';' && it != ':' }) {
			if (body == "!" && final == 'p') softReset()
			return
		}
		if (prefix != null) return applyPrivate(prefix, body.split(';').mapNotNull { it.toIntOrNull() }, final)
		if (final == 'm') return applyStyle(body)
		val params = if (body.isEmpty()) emptyList() else body.split(';').map { (it.toIntOrNull() ?: 0).coerceAtMost(9999) }
		val first = params.firstOrNull() ?: 0
		val n = maxOf(first, 1)

		// Inside the scroll region the cursor stops at its edges.
		val top = if (cursorY >= scrollTop) scrollTop else 0
		val bottom = if (cursorY <= scrollBottom) scrollBottom else rows - 1

		when (final) {
			'c' -> return onReply("\u001b[?1;2c")
			'n' -> {
				if (first == 5) onReply("\u001b[0n")
				if (first == 6) onReply("\u001b[${cursorY + 1};${cursorX + 1}R")
				return
			}
			'b' -> return repeat(minOf(n, cols)) { put(lastChar) }
			'A' -> cursorY = maxOf(cursorY - n, top)
			'B', 'e' -> cursorY = minOf(cursorY + n, bottom)
			'I' -> cursorX = minOf((cursorX / 8 + n) * 8, cols - 1)
			'Z' -> cursorX = maxOf(((cursorX + 7) / 8 - n) * 8, 0)
			'C', 'a' -> cursorX = minOf(cursorX + n, cols - 1)
			'D' -> cursorX = maxOf(cursorX - n, 0)
			'E' -> {
				cursorX = 0
				cursorY = minOf(cursorY + n, bottom)
			}
			'F' -> {
				cursorX = 0
				cursorY = maxOf(cursorY - n, top)
			}
			'G', '`' -> cursorX = minOf(n - 1, cols - 1)
			'd' -> cursorY = minOf(n - 1, rows - 1)
			'H', 'f' -> {
				cursorY = minOf(n - 1, rows - 1)
				cursorX = minOf(maxOf(params.getOrElse(1) { 1 }, 1) - 1, cols - 1)
			}
			'J' -> eraseDisplay(first)
			'K' -> eraseLine(first)
			'L' -> if (cursorY in scrollTop..scrollBottom) repeat(minOf(n, scrollBottom - cursorY + 1)) {
				screen.removeAt(scrollBottom)
				screen.add(cursorY, blankRow())
			}
			'M' -> if (cursorY in scrollTop..scrollBottom) repeat(minOf(n, scrollBottom - cursorY + 1)) {
				screen.removeAt(cursorY)
				screen.add(scrollBottom, blankRow())
			}
			'P' -> repeat(minOf(n, cols - cursorX)) {
				screen[cursorY].removeAt(cursorX)
				screen[cursorY].add(blankCell())
			}
			'@' -> repeat(minOf(n, cols - cursorX)) {
				screen[cursorY].removeAt(cols - 1)
				screen[cursorY].add(cursorX, blankCell())
			}
			'X' -> erase(cursorX, minOf(cursorX + n, cols))
			'S' -> repeat(minOf(n, rows)) { scrollUp() }
			'T' -> repeat(minOf(n, rows)) { scrollDown() }
			'r' -> {
				val last = params.getOrElse(1) { 0 }.let { if (it == 0) rows else minOf(it, rows) } - 1
				if (n - 1 < last) {
					scrollTop = n - 1
					scrollBottom = last
					cursorX = 0
					cursorY = 0
				}
			}
			's' -> savedCursor = cursorX to cursorY
			'u' -> restoreCursor()
			else -> return
		}
		pendingWrap = false
	}

	private fun applyPrivate(prefix: Char, params: List<Int>, final: Char) {
		when {
			prefix == '?' && final == 'h' -> params.forEach { setMode(it, true) }
			prefix == '?' && final == 'l' -> params.forEach { setMode(it, false) }
			prefix == '?' && final == 'n' && params.firstOrNull() == 6 -> onReply("\u001b[?${cursorY + 1};${cursorX + 1}R")
			prefix == '>' && final == 'c' -> onReply("\u001b[>0;276;0c")
		}
	}

	private fun setMode(mode: Int, on: Boolean) {
		when (mode) {
			1 -> applicationCursor = on
			7 -> autowrap = on
			25 -> cursorVisible = on
			2004 -> bracketedPaste = on
			1048 -> if (on) savedCursor = cursorX to cursorY else restoreCursor()
			47, 1047, 1049 -> if (on) enterAlt() else leaveAlt()
		}
	}

	private fun enterAlt() {
		if (inAlt) return
		savedScreen = screen
		altCursor = cursorX to cursorY
		screen = emptyScreen()
		scrollTop = 0
		scrollBottom = rows - 1
		pendingWrap = false
		cursorX = 0
		cursorY = 0
	}

	private fun leaveAlt() {
		screen = savedScreen ?: return
		savedScreen = null
		cursorX = altCursor.first
		cursorY = altCursor.second
		scrollTop = 0
		scrollBottom = rows - 1
		pendingWrap = false
	}

	private fun eraseDisplay(mode: Int) {
		when (mode) {
			0 -> {
				eraseLine(0)
				for (y in cursorY + 1 until rows) screen[y] = blankRow()
			}
			1 -> {
				eraseLine(1)
				for (y in 0 until cursorY) screen[y] = blankRow()
			}
			2 -> for (y in 0 until rows) screen[y] = blankRow()
			3 -> scrollback.clear()
		}
	}

	private fun eraseLine(mode: Int) {
		when (mode) {
			0 -> erase(cursorX, cols)
			1 -> erase(0, cursorX + 1)
			2 -> erase(0, cols)
		}
	}

	private fun erase(from: Int, until: Int) {
		for (x in from until until) screen[cursorY][x] = blankCell()
	}

	private fun applyStyle(body: String) {
		// The newer spelling uses colons: `4:3` (curly underline), `38:2::r:g:b`, `38:5:n`.
		val params = body.split(';').flatMap { part ->
			val pieces = part.split(':').map { it.toIntOrNull() ?: 0 }
			when {
				pieces.size == 1 -> pieces
				pieces[0] == 4 -> listOf(if (pieces[1] == 0) 24 else 4)
				pieces.size == 6 && pieces[1] == 2 -> listOf(pieces[0], 2) + pieces.takeLast(3)
				else -> pieces
			}
		}
		var i = 0
		while (i < params.size) {
			when (val p = params[i]) {
				0 -> style = TermCell()
				1 -> style = style.copy(bold = true)
				4 -> style = style.copy(underline = true)
				7 -> style = style.copy(inverse = true)
				21, 22 -> style = style.copy(bold = false)
				24 -> style = style.copy(underline = false)
				27 -> style = style.copy(inverse = false)
				in 30..37 -> style = style.copy(fg = p - 30)
				39 -> style = style.copy(fg = -1)
				in 40..47 -> style = style.copy(bg = p - 40)
				49 -> style = style.copy(bg = -1)
				in 90..97 -> style = style.copy(fg = p - 82)
				in 100..107 -> style = style.copy(bg = p - 92)
				38, 48 -> {
					fun part(index: Int) = params.getOrElse(i + index) { 0 }.coerceIn(0, 255)
					val color = when (params.getOrNull(i + 1)) {
						5 -> part(2).also { i += 2 }
						2 -> (0x1000000 or (part(2) shl 16) or (part(3) shl 8) or part(4)).also { i += 4 }
						else -> null
					}
					if (color != null) style = if (p == 38) style.copy(fg = color) else style.copy(bg = color)
				}
			}
			i += 1
		}
	}

	/** Erased cells keep only the background colour. */
	private fun blankCell(): TermCell = if (style.bg == -1) BLANK else TermCell(bg = style.bg)

	private fun blankRow(): Row {
		val cell = blankCell()
		return MutableList(cols) { cell }
	}

	private companion object {
		val BLANK = TermCell()
		const val MAX_SCROLLBACK = 2000
		val BOXES = mapOf(
			'j' to "┘", 'k' to "┐", 'l' to "┌", 'm' to "└", 'n' to "┼", 'q' to "─", 't' to "├", 'u' to "┤", 'v' to "┴",
			'w' to "┬", 'x' to "│", 'a' to "▒", '`' to "◆", 'f' to "°", 'g' to "±", '~' to "·", 'o' to "⎺", 's' to "⎽",
			'y' to "≤", 'z' to "≥"
		)
	}
}
