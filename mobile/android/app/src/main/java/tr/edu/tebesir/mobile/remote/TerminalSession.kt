package tr.edu.tebesir.mobile.remote

import android.os.Handler
import android.os.Looper
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import java.nio.ByteBuffer
import java.nio.CharBuffer
import java.nio.charset.CodingErrorAction
import java.util.ArrayDeque
import java.util.concurrent.TimeUnit

data class TermCell(
	val char: String = " ",
	val fg: Int = -1,
	val bg: Int = -1,
	val bold: Boolean = false,
	val underline: Boolean = false,
	val inverse: Boolean = false,
	val cursor: Boolean = false
)

data class TerminalSnapshot(
	val cols: Int,
	val rows: Int,
	val lines: List<List<TermCell>>,
	val scrollback: Int
)

/**
 * Native PTY client. The gateway relay is byte-transparent; browser -> agent payloads use the
 * documented one-byte tag (0x00 keystrokes, 0x01 resize), agent -> browser is raw UTF-8 output.
 * The screen is rendered by a small xterm-compatible parser below, not by a WebView.
 */
class TerminalSession(
	private val url: String,
	val cols: Int,
	val rows: Int,
	private val listener: Listener
) {
	enum class State { Connecting, Connected, Ended, Error }

	interface Listener {
		fun onState(state: State, message: String? = null)
		fun onScreen()
	}

	private val main = Handler(Looper.getMainLooper())
	private val client = OkHttpClient.Builder()
		.connectTimeout(15, TimeUnit.SECONDS)
		.readTimeout(0, TimeUnit.MILLISECONDS)
		.writeTimeout(15, TimeUnit.SECONDS)
		.build()
	private var socket: WebSocket? = null
	private var closedByUser = false
	private var terminated = false
	private var screenQueued = false
	private val emulator = TerminalEmulator(cols, rows)
	private val decoder = Charsets.UTF_8.newDecoder()
		.onMalformedInput(CodingErrorAction.REPLACE)
		.onUnmappableCharacter(CodingErrorAction.REPLACE)
	private var pending = ByteArray(0)

	fun connect() {
		main.post { listener.onState(State.Connecting) }
		val request = Request.Builder()
			.url(url)
			.header("Sec-WebSocket-Protocol", "binary")
			.build()
		socket = client.newWebSocket(request, object : WebSocketListener() {
			override fun onOpen(webSocket: WebSocket, response: Response) {
				sendResize(cols, rows)
				main.post { listener.onState(State.Connected) }
				scheduleScreen()
			}

			override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
				feed(bytes.toByteArray())
			}

			override fun onMessage(webSocket: WebSocket, text: String) {
				feed(text.toByteArray(Charsets.UTF_8))
			}

			override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
				webSocket.close(1000, null)
			}

			override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
				if (closedByUser || terminated) return
				main.post { listener.onState(State.Ended, explain(code, reason)) }
			}

			override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
				if (closedByUser || terminated) return
				main.post { listener.onState(State.Error, t.message ?: "Bağlantı kesildi") }
			}
		})
	}

	fun close() {
		closedByUser = true
		socket?.close(1000, "user")
		socket = null
	}

	fun sendText(text: String) {
		if (text.isEmpty()) return
		val bytes = text.toByteArray(Charsets.UTF_8)
		sendFrame(byteArrayOf(0) + bytes)
	}

	fun sendBytes(bytes: ByteArray) {
		if (bytes.isEmpty()) return
		sendFrame(byteArrayOf(0) + bytes)
	}

	fun sendResize(cols: Int, rows: Int) {
		val frame = byteArrayOf(
			1,
			(cols shr 8).toByte(),
			cols.toByte(),
			(rows shr 8).toByte(),
			rows.toByte()
		)
		sendFrame(frame)
	}

	fun snapshot(scrollOffset: Int = 0): TerminalSnapshot = emulator.snapshot(scrollOffset)

	fun reset() {
		emulator.reset()
		scheduleScreen()
	}

	private fun feed(bytes: ByteArray) {
		try {
			val all = ByteArray(pending.size + bytes.size)
			System.arraycopy(pending, 0, all, 0, pending.size)
			System.arraycopy(bytes, 0, all, pending.size, bytes.size)
			val bb = ByteBuffer.wrap(all)
			val cb = CharBuffer.allocate(all.size * 2 + 16)
			decoder.decode(bb, cb, false)
			cb.flip()
			val text = cb.toString()
			pending = ByteArray(bb.remaining())
			bb.get(pending)
			if (text.isNotEmpty()) {
				emulator.write(text)
				scheduleScreen()
			}
		} catch (_: Exception) {
			// A broken byte sequence must not kill the shell; the decoder already replaces it.
		}
	}

	private fun scheduleScreen() {
		synchronized(this) {
			if (screenQueued) return
			screenQueued = true
		}
		main.post {
			synchronized(this) { screenQueued = false }
			listener.onScreen()
		}
	}

	private fun sendFrame(bytes: ByteArray) {
		socket?.send(bytes.toByteString())
	}

	private fun explain(code: Int, reason: String): String = when {
		reason == "shell_exited" -> "Kabuk kapandı"
		reason == "browser_closed" || reason == "user" || code == 1000 -> "Oturum kapandı"
		code == 4404 || reason.contains("offline") -> "Tahta çevrimdışı"
		code == 4409 -> "Bu tahtada zaten açık bir terminal var"
		code == 4401 || code == 4403 -> "Oturum bileti geçersiz"
		reason.contains("pty") -> "Kabuk başlatılamadı: $reason"
		code == 4500 || reason.contains("refused") -> "Tahta bağlantıyı reddetti: $reason"
		else -> "Bağlantı kesildi: ${reason.ifBlank { code.toString() }}"
	}

	@Synchronized
	private fun terminateWithError(message: String) {
		if (terminated) return
		terminated = true
		socket?.close(1000, "protocol")
		main.post { listener.onState(State.Error, message) }
	}
}

/**
 * Small xterm parser. It intentionally implements the subset used by bash, apt, nano and
 * common CLI tools: cursor movement, erase/insert/delete, scroll regions, 16/256/true colour,
 * underline/inverse, alternate screen and a bounded scrollback. Unknown CSI/OSC sequences are
 * consumed and ignored exactly like xterm does.
 */
private class TerminalEmulator(private val cols: Int, private val rows: Int) {
	private enum class Esc { None, Esc, Csi, Osc, OscEsc, Charset }

	private var screen = blankGrid()
	private var alt: Array<Array<TermCell>>? = null
	private var saved: Array<Array<TermCell>>? = null
	private var altCursor = 0 to 0
	private var cursorX = 0
	private var cursorY = 0
	private var savedCursor = 0 to 0
	private var scrollTop = 0
	private var scrollBottom = rows - 1
	private var fg = -1
	private var bg = -1
	private var bold = false
	private var underline = false
	private var inverse = false
	private var cursorVisible = true
	private var esc = Esc.None
	private var csi = StringBuilder()
	private var osc = StringBuilder()
	private val scrollback = ArrayDeque<Array<TermCell>>()
	private var pendingWrap = false

	fun reset() {
		screen = blankGrid()
		alt = null
		saved = null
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
		esc = Esc.None
		csi.clear()
		osc.clear()
		pendingWrap = false
	}

	@Synchronized
	fun snapshot(scrollOffset: Int): TerminalSnapshot {
		val visible = ArrayList<List<TermCell>>(rows)
		val total = scrollback.size + rows
		val offset = scrollOffset.coerceIn(0, scrollback.size)
		val end = total - offset
		val start = (end - rows).coerceAtLeast(0)
		for (i in start until end) {
			when {
				i < scrollback.size -> visible.add(scrollback.elementAt(i).toList())
				else -> visible.add(screen[i - scrollback.size].toList())
			}
		}
		while (visible.size < rows) visible.add(blankRow().toList())
		if (offset == 0 && cursorVisible && cursorX in 0 until cols && cursorY in 0 until rows) {
			val line = visible[cursorY].toMutableList()
			line[cursorX] = line[cursorX].copy(cursor = true)
			visible[cursorY] = line
		}
		return TerminalSnapshot(cols, rows, visible, scrollback.size)
	}

	fun write(text: String) {
		var i = 0
		while (i < text.length) {
			val c = text[i]
			when (esc) {
				Esc.None -> {
					when (c) {
						'\u001b' -> esc = Esc.Esc
						'\r' -> { cursorX = 0; pendingWrap = false }
						'\n' -> lineFeed()
						'\b' -> { if (cursorX > 0) cursorX--; pendingWrap = false }
						'\t' -> { cursorX = ((cursorX / 8) + 1) * 8; if (cursorX >= cols) cursorX = cols - 1; pendingWrap = false }
						'\u0007' -> Unit
						else -> if (c.code >= 32 && c.code != 127) put(c)
					}
				}
				Esc.Esc -> {
					when (c) {
						'[' -> { esc = Esc.Csi; csi.clear() }
						']' -> { esc = Esc.Osc; osc.clear() }
						'(' , ')' , '*' , '+' -> esc = Esc.Charset
						'7' -> { savedCursor = cursorX to cursorY; esc = Esc.None }
						'8' -> { cursorX = savedCursor.first; cursorY = savedCursor.second; esc = Esc.None }
						'D' -> { lineFeed(); esc = Esc.None }
						'E' -> { cursorX = 0; lineFeed(); esc = Esc.None }
						'M' -> { reverseIndex(); esc = Esc.None }
						'c' -> { reset(); esc = Esc.None }
						'=' , '>' -> esc = Esc.None
						else -> esc = Esc.None
					}
				}
				Esc.Csi -> {
					if (c in '@'..'~') {
						csi(csi.toString(), c)
						esc = Esc.None
					} else if (c == '\u001b') {
						esc = Esc.Esc
					} else if (csi.length < 128) {
						csi.append(c)
					}
				}
				Esc.Osc -> {
					when (c) {
						'\u0007' -> esc = Esc.None
						'\u001b' -> esc = Esc.OscEsc
						else -> if (osc.length < 4096) osc.append(c)
					}
				}
				Esc.OscEsc -> {
					esc = if (c == '\\') Esc.None else Esc.Osc
					if (esc == Esc.Osc && osc.length < 4096) osc.append(c)
				}
				Esc.Charset -> esc = Esc.None
			}
			i++
		}
	}

	private fun put(char: Char) {
		if (pendingWrap) {
			cursorX = 0
			lineFeed()
			pendingWrap = false
		}
		screen[cursorY][cursorX] = TermCell(
			char.toString(), fg, bg, bold, underline, inverse
		)
		if (cursorX == cols - 1) pendingWrap = true else cursorX++
	}

	private fun lineFeed() {
		pendingWrap = false
		if (cursorY == scrollBottom) scrollUp() else if (cursorY < rows - 1) cursorY++
	}

	private fun reverseIndex() {
		if (cursorY == scrollTop) {
			val row = blankRow()
			System.arraycopy(screen, scrollTop, screen, scrollTop + 1, scrollBottom - scrollTop)
			screen[scrollTop] = row
		} else if (cursorY > 0) cursorY--
	}

	private fun scrollUp() {
		val top = scrollTop.coerceIn(0, rows - 1)
		val bottom = scrollBottom.coerceIn(top, rows - 1)
		if (top == 0 && bottom == rows - 1 && alt == null) {
			scrollback.addLast(screen[top].copyOf())
			while (scrollback.size > 2000) scrollback.removeFirst()
		}
		System.arraycopy(screen, top + 1, screen, top, bottom - top)
		screen[bottom] = blankRow()
	}

	private fun csi(raw: String, final: Char) {
		val privateMode = raw.startsWith("?")
		val body = if (privateMode) raw.drop(1) else raw
		val params = body.split(';').map { it.toIntOrNull() ?: 0 }
		val n = params.firstOrNull()?.takeIf { it > 0 } ?: 1
		when (final) {
			'A' -> cursorY = (cursorY - n).coerceAtLeast(0)
			'B' -> cursorY = (cursorY + n).coerceAtMost(rows - 1)
			'C' -> cursorX = (cursorX + n).coerceAtMost(cols - 1)
			'D' -> cursorX = (cursorX - n).coerceAtLeast(0)
			'E' -> { cursorX = 0; cursorY = (cursorY + n).coerceAtMost(rows - 1) }
			'F' -> { cursorX = 0; cursorY = (cursorY - n).coerceAtLeast(0) }
			'G' -> cursorX = (n - 1).coerceIn(0, cols - 1)
			'd' -> cursorY = (n - 1).coerceIn(0, rows - 1)
			'H', 'f' -> {
				cursorY = ((params.getOrNull(0) ?: 1).takeIf { it > 0 } ?: 1) - 1
				cursorX = ((params.getOrNull(1) ?: 1).takeIf { it > 0 } ?: 1) - 1
				cursorY = cursorY.coerceIn(0, rows - 1)
				cursorX = cursorX.coerceIn(0, cols - 1)
			}
			'J' -> eraseDisplay(params.firstOrNull() ?: 0)
			'K' -> eraseLine(params.firstOrNull() ?: 0)
			'L' -> insertLines(n)
			'M' -> deleteLines(n)
			'P' -> deleteChars(n)
			'@' -> insertChars(n)
			'X' -> eraseChars(n)
			'S' -> repeat(n) { scrollUp() }
			'T' -> repeat(n) { reverseIndex() }
			'm' -> sgr(params)
			'r' -> {
				val top = ((params.getOrNull(0) ?: 1).takeIf { it > 0 } ?: 1) - 1
				val bottom = ((params.getOrNull(1) ?: rows).takeIf { it > 0 } ?: rows) - 1
				if (top in 0 until rows && bottom in 0 until rows && top < bottom) {
					scrollTop = top
					scrollBottom = bottom
					cursorX = 0
					cursorY = top
				}
			}
			'h' -> if (privateMode) setMode(params, true)
			'l' -> if (privateMode) setMode(params, false)
			's' -> savedCursor = cursorX to cursorY
			'u' -> { cursorX = savedCursor.first; cursorY = savedCursor.second }
			'n', 'c', 'q' -> Unit
			else -> Unit
		}
		pendingWrap = false
	}

	private fun setMode(params: List<Int>, on: Boolean) {
		for (mode in params) {
			when (mode) {
				25 -> cursorVisible = on
				1049, 47 -> if (on) enterAlt() else leaveAlt()
				7 -> Unit
				2004 -> Unit // bracketed paste: our input field sends plain text
			}
		}
	}

	private fun enterAlt() {
		if (alt != null) return
		saved = screen.map { it.copyOf() }.toTypedArray()
		altCursor = cursorX to cursorY
		alt = blankGrid()
		screen = alt!!
		cursorX = 0
		cursorY = 0
	}

	private fun leaveAlt() {
		val s = saved ?: return
		screen = s
		saved = null
		alt = null
		cursorX = altCursor.first
		cursorY = altCursor.second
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
			2, 3 -> {
				for (y in 0 until rows) screen[y] = blankRow()
				if (mode == 3) scrollback.clear()
			}
		}
	}

	private fun eraseLine(mode: Int) {
		val row = screen[cursorY]
		when (mode) {
			0 -> for (x in cursorX until cols) row[x] = blankCell()
			1 -> for (x in 0..cursorX.coerceAtMost(cols - 1)) row[x] = blankCell()
			2 -> for (x in 0 until cols) row[x] = blankCell()
		}
	}

	private fun insertLines(n: Int) {
		val count = n.coerceAtMost(scrollBottom - cursorY + 1)
		System.arraycopy(screen, cursorY, screen, cursorY + count, scrollBottom - cursorY + 1 - count)
		for (y in cursorY until cursorY + count) screen[y] = blankRow()
	}

	private fun deleteLines(n: Int) {
		val count = n.coerceAtMost(scrollBottom - cursorY + 1)
		System.arraycopy(screen, cursorY + count, screen, cursorY, scrollBottom - cursorY + 1 - count)
		for (y in scrollBottom - count + 1..scrollBottom) screen[y] = blankRow()
	}

	private fun deleteChars(n: Int) {
		val row = screen[cursorY]
		val count = n.coerceAtMost(cols - cursorX)
		System.arraycopy(row, cursorX + count, row, cursorX, cols - cursorX - count)
		for (x in cols - count until cols) row[x] = blankCell()
	}

	private fun insertChars(n: Int) {
		val row = screen[cursorY]
		val count = n.coerceAtMost(cols - cursorX)
		System.arraycopy(row, cursorX, row, cursorX + count, cols - cursorX - count)
		for (x in cursorX until cursorX + count) row[x] = blankCell()
	}

	private fun eraseChars(n: Int) {
		val row = screen[cursorY]
		for (x in cursorX until (cursorX + n).coerceAtMost(cols)) row[x] = blankCell()
	}

	private fun sgr(params: List<Int>) {
		var i = 0
		while (i < params.size) {
			when (val p = params[i]) {
				0 -> { fg = -1; bg = -1; bold = false; underline = false; inverse = false }
				1 -> bold = true
				4 -> underline = true
				7 -> inverse = true
				21, 22 -> bold = false
				24 -> underline = false
				27 -> inverse = false
				in 30..37 -> fg = p - 30
				39 -> fg = -1
				in 40..47 -> bg = p - 40
				49 -> bg = -1
				in 90..97 -> fg = p - 90 + 8
				in 100..107 -> bg = p - 100 + 8
				38, 48 -> {
					val targetFg = p == 38
					when (params.getOrNull(i + 1)) {
						5 -> {
							val color = params.getOrNull(i + 2) ?: -1
							if (targetFg) fg = color.coerceIn(0, 255) else bg = color.coerceIn(0, 255)
							i += 2
						}
						2 -> {
							val r = params.getOrNull(i + 2) ?: 0
							val g = params.getOrNull(i + 3) ?: 0
							val b = params.getOrNull(i + 4) ?: 0
							val rgb = 0x1000000 or (r.coerceIn(0,255) shl 16) or (g.coerceIn(0,255) shl 8) or b.coerceIn(0,255)
							if (targetFg) fg = rgb else bg = rgb
							i += 4
						}
					}
				}
			}
			i++
		}
	}

	private fun blankCell() = TermCell(" ", fg, bg, bold, underline, inverse)
	private fun blankRow() = Array(cols) { blankCell() }
	private fun blankGrid() = Array(rows) { blankRow() }
}
