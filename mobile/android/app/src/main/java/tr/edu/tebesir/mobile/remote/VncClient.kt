package tr.edu.tebesir.mobile.remote

import android.graphics.Bitmap
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.ui.input.key.key
import java.nio.ByteBuffer
import kotlinx.serialization.json.put
import tr.edu.tebesir.mobile.ui.text

/**
 * Small RFB 3.3/3.7/3.8 client for the native remote-desktop screen. The gateway tunnel is a
 * transparent byte pipe, so this speaks the same protocol as noVNC in the web console. Only Raw,
 * CopyRect and DesktopSize are advertised; x11vnc honours that list.
 *
 * Reading, decoding and drawing happen on [queue]; [onEvent] is called on the main thread.
 * [deep] asks for 24-bit colour; otherwise 16-bit, which halves the traffic.
 */
class VncClient(
	private val url: String,
	private var viewOnly: Boolean,
	private val deep: Boolean,
	private val onEvent: (Event) -> Unit
) {
	sealed interface Event {
		data object Connected : Event
		class Frame(val image: Bitmap) : Event

		/** The first whole screen has arrived. */
		data object Ready : Event
		class Ended(val end: TunnelEnd) : Event
	}

	private class ProtocolError(message: String) : Exception(message)
	private class Rect(val x: Int, val y: Int, val w: Int, val h: Int)
	private enum class Step { Version, Security, SecurityResult, ServerInit, Message, Rects, Raw }

	private val main = Handler(Looper.getMainLooper())
	private val queue = SessionQueue("vnc")
	private val socket = TunnelSocket(queue, ::receive) {
		live = false
		emit(Event.Ended(it))
	}

	private var live = false
	private val input = ByteQueue()
	private var step = Step.Version
	private var minor = 8
	private var width = 0
	private var height = 0
	private var pixels = IntArray(0)

	/** Rectangles left in the current update, and the Raw one being read. */
	private var rectsLeft = 0
	private var raw = Rect(0, 0, 0, 0)
	private var rawRow = 0
	private var resized = false
	private var firstDone = false

	/** Two images in turn, so the one on screen is never the one being written. */
	private val images = arrayOfNulls<Bitmap>(2)
	private var dirty = false
	private var lastDraw = 0L

	fun connect() = queue.run { socket.open(url) }

	fun disconnect() = queue.run { socket.close() }

	fun setViewOnly(value: Boolean) = queue.run { viewOnly = value }

	fun pointer(x: Int, y: Int, mask: Int) = queue.run {
		if (!live || viewOnly) return@run
		socket.send(message(6) { put(5).put(mask.toByte()).short(x.coerceIn(0, width - 1)).short(y.coerceIn(0, height - 1)) })
	}

	/** Presses the keys in order and releases them in reverse. */
	fun press(vararg keysyms: Int) = queue.run {
		if (!live || viewOnly) return@run
		keysyms.forEach { key -> socket.send(message(8) { put(4).put(1).short(0).putInt(key) }) }
		keysyms.reversed().forEach { key -> socket.send(message(8) { put(4).put(0).short(0).putInt(key) }) }
	}

	private fun emit(event: Event) {
		main.post { onEvent(event) }
	}

	// -----------------------------------------------------------------------
	// Protocol
	// -----------------------------------------------------------------------

	private fun receive(data: ByteArray) {
		input.append(data)
		try {
			while (advance()) Unit
		} catch (e: ProtocolError) {
			socket.close(TunnelEnd(e.message.orEmpty(), true))
		} catch (_: OutOfMemoryError) {
			socket.close(TunnelEnd("Tahtanın ekranı bu telefon için çok büyük", true))
		}
	}

	/** Handles one step; false when more bytes are needed. Nothing is consumed in that case. */
	private fun advance(): Boolean {
		when (step) {
			Step.Version -> {
				if (input.count < 12) return false
				val text = String(input.take(12), Charsets.ISO_8859_1)
				if (!text.startsWith("RFB ")) throw ProtocolError("Tahtadaki sunucu VNC konuşmuyor")
				val server = text.substring(8, 11).toIntOrNull() ?: 3
				minor = if (server >= 8) 8 else if (server == 7) 7 else 3
				socket.send("RFB 003.00$minor\n".toByteArray())
				step = Step.Security
			}
			Step.Security -> if (minor == 3) {
				if (input.count < 4) return false
				val type = input.int(0)
				if (type == 0) return refuse(4)
				if (type != 1) throw ProtocolError("Desteklenmeyen VNC güvenlik türü: $type")
				input.skip(4)
				startClient()
			} else {
				if (input.count < 1) return false
				val count = input.byte(0)
				if (count == 0) return refuse(1)
				if (input.count < 1 + count) return false
				if ((1..count).none { input.byte(it) == 1 }) {
					throw ProtocolError("Sunucu parola istiyor; tahtada parolasız VNC bekleniyordu")
				}
				input.skip(1 + count)
				socket.send(byteArrayOf(1))
				if (minor == 8) step = Step.SecurityResult else startClient()
			}
			Step.SecurityResult -> {
				if (input.count < 4) return false
				if (input.int(0) != 0) return refuse(4)
				input.skip(4)
				startClient()
			}
			Step.ServerInit -> {
				if (input.count < 24) return false
				val name = input.length(20)
				if (input.count < 24 + name) return false
				val w = input.short(0)
				val h = input.short(2)
				input.skip(24 + name)
				if (w == 0 || h == 0) throw ProtocolError("Geçersiz ekran boyutu")
				resize(w, h)
				sendSetup()
				live = true
				step = Step.Message
				emit(Event.Connected)
				request(incremental = false)
			}
			Step.Message -> return readMessage()
			Step.Rects -> {
				if (rectsLeft > 0) return readRect()
				step = Step.Message
				if (!firstDone) {
					firstDone = true
					emit(Event.Ready)
				}
				request(incremental = !resized)
				resized = false
			}
			Step.Raw -> {
				val rowBytes = raw.w * if (deep) 4 else 2
				val rows = minOf(raw.h - rawRow, input.count / rowBytes)
				if (rows == 0) return false
				draw(rows)
				input.skip(rows * rowBytes)
				rawRow += rows
				if (rawRow == raw.h) nextRect()
			}
		}
		return true
	}

	/** The server sends a reason after a refusal. */
	private fun refuse(offset: Int): Boolean {
		// RFB 3.3 and 3.7 close without a reason after a failed security result.
		if (step == Step.SecurityResult && minor != 8) throw ProtocolError("VNC kimlik doğrulaması başarısız")
		if (input.count < offset + 4) return false
		val length = input.length(offset)
		if (input.count < offset + 4 + length) return false
		input.skip(offset + 4)
		val reason = String(input.take(length))
		throw ProtocolError(if (reason.isEmpty()) "Sunucu bağlantıyı kapattı" else "Sunucu bağlantıyı reddetti: $reason")
	}

	private fun startClient() {
		// Shared: never disconnect another viewer.
		socket.send(byteArrayOf(1))
		step = Step.ServerInit
	}

	private fun readMessage(): Boolean {
		if (input.count < 1) return false
		when (val type = input.byte(0)) {
			0 -> {
				if (input.count < 4) return false
				rectsLeft = input.short(2)
				input.skip(4)
				step = Step.Rects
			}
			1 -> {
				if (input.count < 6) return false
				val size = 6 + input.short(4) * 6
				if (input.count < size) return false
				input.skip(size)
			}
			2 -> input.skip(1)
			3 -> {
				if (input.count < 8) return false
				val size = 8 + input.length(4)
				if (input.count < size) return false
				input.skip(size)
			}
			else -> throw ProtocolError("Bilinmeyen RFB mesajı: $type")
		}
		return true
	}

	private fun nextRect() {
		rectsLeft -= 1
		step = Step.Rects
	}

	private fun readRect(): Boolean {
		if (input.count < 12) return false
		val encoding = input.int(8)
		val size = if (encoding == COPY_RECT) 16 else 12
		if (input.count < size) return false
		val rect = Rect(input.short(0), input.short(2), input.short(4), input.short(6))
		if (encoding == DESKTOP_SIZE) {
			input.skip(size)
			if (rect.w > 0 && rect.h > 0 && (rect.w != width || rect.h != height)) {
				resize(rect.w, rect.h)
				resized = true
			}
			nextRect()
			return true
		}
		if (rect.x + rect.w > width || rect.y + rect.h > height) throw ProtocolError("Tahta ekran dışında bir alan gönderdi")
		when (encoding) {
			COPY_RECT -> {
				copyRect(rect, input.short(12), input.short(14))
				input.skip(size)
				nextRect()
			}
			RAW -> {
				input.skip(size)
				if (rect.w > 0 && rect.h > 0) {
					raw = rect
					rawRow = 0
					step = Step.Raw
				} else {
					nextRect()
				}
			}
			else -> throw ProtocolError("Desteklenmeyen VNC kodlaması: $encoding")
		}
		return true
	}

	private fun sendSetup() {
		// SetPixelFormat, big-endian true colour: 0RGB in 32 bits or 5-6-5 in 16 bits.
		socket.send(
			message(20) {
				putInt(0)
				if (deep) {
					put(32).put(24).put(1).put(1).short(255).short(255).short(255).put(16).put(8).put(0)
				} else {
					put(16).put(16).put(1).put(1).short(31).short(63).short(31).put(11).put(5).put(0)
				}
			}
		)
		socket.send(message(16) { put(2).put(0).short(3).putInt(COPY_RECT).putInt(RAW).putInt(DESKTOP_SIZE) })
	}

	private fun request(incremental: Boolean) =
		socket.send(message(10) { put(3).put(if (incremental) 1 else 0).short(0).short(0).short(width).short(height) })

	// -----------------------------------------------------------------------
	// Drawing
	// -----------------------------------------------------------------------

	private fun resize(w: Int, h: Int) {
		width = w
		height = h
		pixels = IntArray(w * h) { BLACK }
		images.fill(null)
		changed()
	}

	/** Copies [rows] rows of the current Raw rectangle from the start of [input]. */
	private fun draw(rows: Int) {
		val bytes = input.bytes
		var from = input.start
		for (row in 0 until rows) {
			var to = (raw.y + rawRow + row) * width + raw.x
			val end = to + raw.w
			if (deep) {
				while (to < end) {
					pixels[to++] = BLACK or
						(bytes[from + 1].toInt() and 0xFF shl 16) or
						(bytes[from + 2].toInt() and 0xFF shl 8) or
						(bytes[from + 3].toInt() and 0xFF)
					from += 4
				}
			} else {
				while (to < end) {
					val value = (bytes[from].toInt() and 0xFF shl 8) or (bytes[from + 1].toInt() and 0xFF)
					val r = value shr 11
					val g = value shr 5 and 63
					val b = value and 31
					pixels[to++] = BLACK or
						((r shl 3 or (r shr 2)) shl 16) or
						((g shl 2 or (g shr 4)) shl 8) or
						(b shl 3 or (b shr 2))
					from += 2
				}
			}
		}
		changed()
	}

	private fun copyRect(rect: Rect, fromX: Int, fromY: Int) {
		if (fromX + rect.w > width || fromY + rect.h > height) throw ProtocolError("Tahta ekran dışında bir alan gönderdi")
		// Bottom-up when moving down, so a row is read before it is overwritten.
		val rows = if (rect.y > fromY) (rect.h - 1 downTo 0) else (0 until rect.h)
		for (row in rows) {
			System.arraycopy(pixels, (fromY + row) * width + fromX, pixels, (rect.y + row) * width + rect.x, rect.w)
		}
		changed()
	}

	/** Draws at most about 15 times a second, always ending with the newest state. */
	private fun changed() {
		if (dirty) return
		dirty = true
		queue.later((lastDraw + 66 - SystemClock.uptimeMillis()).coerceAtLeast(0), ::render)
	}

	private fun render() {
		dirty = false
		lastDraw = SystemClock.uptimeMillis()
		if (!live) return
		val image = images[0] ?: Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
		image.setPixels(pixels, 0, width, 0, 0, width, height)
		images[0] = images[1]
		images[1] = image
		emit(Event.Frame(image))
	}

	companion object {
		private const val RAW = 0
		private const val COPY_RECT = 1
		private const val DESKTOP_SIZE = -223
		private const val BLACK = 0xFF shl 24

		const val CONTROL = 0xFFE3
		const val ALT = 0xFFE9

		/** Latin-1 has its own keysyms; everything else (ş, ğ, ı, €…) uses the Unicode range. */
		fun keysym(codePoint: Int): Int? = when {
			codePoint < 0x20 -> null
			codePoint < 0x7F || codePoint in 0xA0..0xFF -> codePoint
			else -> 0x01000000 or codePoint
		}

		fun keysym(key: RemoteKey): Int = when (key) {
			RemoteKey.Enter -> 0xFF0D
			RemoteKey.Backspace -> 0xFF08
			RemoteKey.Tab -> 0xFF09
			RemoteKey.Escape -> 0xFF1B
			RemoteKey.Home -> 0xFF50
			RemoteKey.Left -> 0xFF51
			RemoteKey.Up -> 0xFF52
			RemoteKey.Right -> 0xFF53
			RemoteKey.Down -> 0xFF54
			RemoteKey.PageUp -> 0xFF55
			RemoteKey.PageDown -> 0xFF56
			RemoteKey.End -> 0xFF57
			RemoteKey.Delete -> 0xFFFF
		}

		private fun message(size: Int, write: ByteBuffer.() -> Unit): ByteArray = ByteBuffer.allocate(size).apply(write).array()
		private fun ByteBuffer.short(value: Int): ByteBuffer = putShort(value.toShort())
	}
}

/** Received bytes that have not been handled yet. */
private class ByteQueue {
	var bytes = ByteArray(1 shl 16)
		private set
	var start = 0
		private set
	private var end = 0

	val count: Int get() = end - start

	fun append(data: ByteArray) {
		if (end + data.size > bytes.size) {
			val target = if (count + data.size > bytes.size) ByteArray(maxOf(bytes.size * 2, count + data.size)) else bytes
			System.arraycopy(bytes, start, target, 0, count)
			end = count
			start = 0
			bytes = target
		}
		System.arraycopy(data, 0, bytes, end, data.size)
		end += data.size
	}

	fun byte(offset: Int): Int = bytes[start + offset].toInt() and 0xFF
	fun short(offset: Int): Int = byte(offset) shl 8 or byte(offset + 1)
	fun int(offset: Int): Int = short(offset) shl 16 or short(offset + 2)

	/** A length the server claims; no text of a sane server is larger than this. */
	fun length(offset: Int): Int = int(offset).let { if (it in 0..MAX_TEXT) it else MAX_TEXT }

	fun skip(n: Int) {
		start += n
	}

	fun take(n: Int): ByteArray = bytes.copyOfRange(start, start + n).also { skip(n) }

	private companion object {
		const val MAX_TEXT = 16 shl 20
	}
}
