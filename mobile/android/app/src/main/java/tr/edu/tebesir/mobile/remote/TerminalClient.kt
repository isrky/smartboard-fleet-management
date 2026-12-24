package tr.edu.tebesir.mobile.remote

import android.os.Handler
import android.os.Looper
import androidx.compose.foundation.layout.size
import androidx.compose.ui.input.key.key
import tr.edu.tebesir.mobile.ui.text

/** Colours: -1 default, 0–255 palette, `0x1000000 | rgb` true colour. */
data class TermCell(
	val text: String = " ",
	val fg: Int = -1,
	val bg: Int = -1,
	val bold: Boolean = false,
	val underline: Boolean = false,
	val inverse: Boolean = false
) {
	fun sameStyle(other: TermCell) =
		fg == other.fg && bg == other.bg && bold == other.bold && underline == other.underline && inverse == other.inverse
}

/** [offset] counts lines scrolled back from the newest output; the cursor is null when hidden. */
class TerminalSnapshot(
	val cols: Int,
	val rows: Int,
	val lines: List<List<TermCell>>,
	val offset: Int,
	val cursor: Pair<Int, Int>?
)

/**
 * Native PTY client. The gateway relay is byte-transparent; browser -> agent payloads use the
 * documented one-byte tag (0x00 keystrokes, 0x01 resize), agent -> browser is raw UTF-8 output.
 * The screen is rendered from [TerminalEmulator], not by a WebView.
 *
 * Parsing happens on [queue]; [onEvent] is called on the main thread.
 */
class TerminalClient(cols: Int, rows: Int, private val onEvent: (Event) -> Unit) {
	sealed interface Event {
		data object Connected : Event
		class Screen(val snapshot: TerminalSnapshot) : Event
		class Ended(val end: TunnelEnd) : Event
	}

	private val main = Handler(Looper.getMainLooper())
	private val queue = SessionQueue("terminal")
	private val socket = TunnelSocket(queue, ::receive) { end ->
		// The last output may still be waiting for its turn.
		emit(Event.Screen(emulator.snapshot(offset)))
		emit(Event.Ended(end))
	}
	private val emulator = TerminalEmulator(cols, rows, ::write)
	private val decoder = StreamDecoder()
	private var connected = false
	private var offset = 0
	private var drawing = false

	fun connect(url: String) = queue.run {
		socket.open(url)
		sendSize()
	}

	fun close() = queue.run { socket.close() }

	fun send(text: String) = queue.run { type(text) }

	/**
	 * Pasted text is marked when the program asked for it, so an editor does not re-indent it and a
	 * shell does not run its lines one by one.
	 */
	fun paste(text: String) = queue.run {
		val lines = text.replace("\r\n", "\r").replace('\n', '\r')
		type(if (emulator.bracketedPaste) "\u001b[200~$lines\u001b[201~" else lines)
	}

	fun press(key: RemoteKey) = queue.run {
		// Programs such as nano switch the arrows to "application" codes.
		val arrow = if (emulator.applicationCursor) "\u001bO" else "\u001b["
		type(
			when (key) {
				RemoteKey.Enter -> "\r"
				RemoteKey.Backspace -> "\u007f"
				RemoteKey.Tab -> "\t"
				RemoteKey.Escape -> "\u001b"
				RemoteKey.Up -> arrow + "A"
				RemoteKey.Down -> arrow + "B"
				RemoteKey.Right -> arrow + "C"
				RemoteKey.Left -> arrow + "D"
				RemoteKey.Home -> arrow + "H"
				RemoteKey.End -> arrow + "F"
				RemoteKey.PageUp -> "\u001b[5~"
				RemoteKey.PageDown -> "\u001b[6~"
				RemoteKey.Delete -> "\u001b[3~"
			}
		)
	}

	/** Ctrl plus a letter, or one of `@ [ \ ] ^ _` and space. */
	fun control(codePoint: Int) {
		val value = if (codePoint == ' '.code) 0x40 else if (codePoint in 'a'.code..'z'.code) codePoint - 32 else codePoint
		if (value in 0x40..0x5F) send((value and 0x1F).toChar().toString())
	}

	/** Match the PTY to the on-screen grid (web xterm's FitAddon does the same). */
	fun resize(cols: Int, rows: Int) = queue.run {
		if (cols == emulator.cols && rows == emulator.rows) return@run
		emulator.resize(cols, rows)
		offset = offset.coerceAtMost(emulator.scrollbackCount)
		sendSize()
		draw()
	}

	/** Positive looks further back. */
	fun scroll(lines: Int) = queue.run { scrollTo(offset + lines) }

	fun scrollToBottom() = queue.run { scrollTo(0) }

	private fun scrollTo(value: Int) {
		val next = value.coerceIn(0, emulator.scrollbackCount)
		if (next == offset) return
		offset = next
		draw()
	}

	private fun type(text: String) {
		scrollTo(0)
		write(text)
	}

	private fun write(text: String) {
		if (text.isNotEmpty()) socket.send(byteArrayOf(0) + text.toByteArray())
	}

	private fun sendSize() {
		val cols = emulator.cols
		val rows = emulator.rows
		socket.send(byteArrayOf(1, (cols shr 8).toByte(), cols.toByte(), (rows shr 8).toByte(), rows.toByte()))
	}

	private fun receive(data: ByteArray) {
		val before = emulator.scrolledOut
		emulator.write(decoder.decode(data))
		// Keep showing the same lines while the user reads back.
		if (offset > 0) offset = (offset + emulator.scrolledOut - before).coerceAtMost(emulator.scrollbackCount)
		if (!connected) {
			connected = true
			emit(Event.Connected)
		}
		draw()
	}

	private fun draw() {
		if (drawing) return
		drawing = true
		queue.later(24) {
			drawing = false
			emit(Event.Screen(emulator.snapshot(offset)))
		}
	}

	private fun emit(event: Event) {
		main.post { onEvent(event) }
	}
}

/**
 * Streaming UTF-8 decoder: holds back an incomplete multi-byte sequence at the tail, so a character
 * split across two messages is not shown as a replacement character.
 */
class StreamDecoder {
	private var pending = ByteArray(0)

	fun decode(data: ByteArray): String {
		val all = pending + data
		var hold = 0
		for (back in 1..minOf(4, all.size)) {
			val byte = all[all.size - back].toInt() and 0xFF
			if (byte and 0xC0 == 0x80) continue
			val expected = if (byte >= 0xF0) 4 else if (byte >= 0xE0) 3 else if (byte >= 0xC0) 2 else 1
			if (back < expected) hold = back
			break
		}
		pending = all.copyOfRange(all.size - hold, all.size)
		return String(all, 0, all.size - hold, Charsets.UTF_8)
	}
}
