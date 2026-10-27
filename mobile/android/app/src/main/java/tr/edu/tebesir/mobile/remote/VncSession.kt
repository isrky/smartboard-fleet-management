package tr.edu.tebesir.mobile.remote

import android.graphics.Bitmap
import android.os.Handler
import android.os.Looper
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import java.io.ByteArrayOutputStream
import java.util.concurrent.TimeUnit

/**
 * Minimal RFB (VNC) client used by the native remote-desktop screen.
 *
 * The gateway tunnel is a transparent byte pipe, so this class speaks the same RFB protocol
 * noVNC speaks in the web console. We request a 32-bpp true-colour framebuffer and advertise only
 * Raw, CopyRect and DesktopSize; x11vnc honours that list, which keeps the parser small and
 * deterministic. The rest of the chrome (ticket, consent, view-only) is identical to the web app.
 */
class VncSession(
	private val url: String,
	viewOnly: Boolean,
	private val listener: Listener
) {
	@Volatile
	var viewOnly: Boolean = viewOnly
		private set

	fun setViewOnly(value: Boolean) {
		viewOnly = value
	}
	enum class State { Connecting, Connected, Ended, Error }

	interface Listener {
		fun onState(state: State, message: String? = null)
		fun onResize(width: Int, height: Int)
		fun onFrame(tick: Int)
	}

	private val main = Handler(Looper.getMainLooper())
	private val client = OkHttpClient.Builder()
		.connectTimeout(15, TimeUnit.SECONDS)
		.readTimeout(0, TimeUnit.MILLISECONDS)
		.writeTimeout(15, TimeUnit.SECONDS)
		.pingInterval(0, TimeUnit.MILLISECONDS)
		.build()

	private var socket: WebSocket? = null
	private var closedByUser = false
	private var terminated = false
	private val queue = ByteQueue()

	private enum class Phase { Version, Security, SecurityResult, Init, ServerInit, Ready }
	@Volatile
	private var phase = Phase.Version
	private var minor = 8

	@Volatile
	private var fbWidth = 0
	@Volatile
	private var fbHeight = 0
	private var pixels = IntArray(0)
	private val pixelLock = Any()
	private var frameQueued = false
	private var frameTick = 0
	private var bitmap: Bitmap? = null
	private var pendingResize = false
	private var needFull = true

	val width: Int get() = fbWidth
	val height: Int get() = fbHeight

	fun bitmap(): Bitmap? = bitmap

	fun connect() {
		emit(State.Connecting, null)
		val request = Request.Builder()
			.url(url)
			.header("Sec-WebSocket-Protocol", "binary")
			.build()
		socket = client.newWebSocket(request, object : WebSocketListener() {
			override fun onOpen(webSocket: WebSocket, response: Response) {
				// RFB handshake starts when the server sends its version banner.
			}

			override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
				queue.write(bytes.toByteArray())
				try {
					pump()
				} catch (e: Exception) {
					fail(e.message ?: "VNC protokol hatası")
				}
			}

			override fun onMessage(webSocket: WebSocket, text: String) {
				fail("Beklenmeyen metin çerçevesi")
			}

			override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
				webSocket.close(1000, null)
			}

			override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
				if (closedByUser || terminated) return
				main.post { listener.onState(State.Ended, explainClose(code, reason)) }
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

	fun sendPointer(x: Int, y: Int, buttonMask: Int) {
		if (viewOnly || phase != Phase.Ready) return
		val px = x.coerceIn(0, (fbWidth - 1).coerceAtLeast(0))
		val py = y.coerceIn(0, (fbHeight - 1).coerceAtLeast(0))
		send(
			byteArrayOf(
				5,
				buttonMask.toByte(),
				(px shr 8).toByte(),
				px.toByte(),
				(py shr 8).toByte(),
				py.toByte()
			)
		)
	}

	fun sendKey(keysym: Int, down: Boolean) {
		if (viewOnly || phase != Phase.Ready) return
		send(
			byteArrayOf(
				4,
				if (down) 1 else 0,
				0,
				0,
				(keysym ushr 24).toByte(),
				(keysym ushr 16).toByte(),
				(keysym ushr 8).toByte(),
				keysym.toByte()
			)
		)
	}

	fun sendCtrlAltDel() {
		if (viewOnly) return
		val keys = listOf(0xFFE3, 0xFFE9, 0xFFFF)
		keys.forEach { sendKey(it, true) }
		keys.reversed().forEach { sendKey(it, false) }
	}

	fun sendChar(char: Char, ctrl: Boolean = false, alt: Boolean = false) {
		if (viewOnly) return
		val keysym = if (char.code in 32..126) char.code else 0x01000000 or char.code
		val mods = buildList {
			if (ctrl) add(0xFFE3)
			if (alt) add(0xFFE9)
		}
		mods.forEach { sendKey(it, true) }
		sendKey(keysym, true)
		sendKey(keysym, false)
		mods.reversed().forEach { sendKey(it, false) }
	}

	// -----------------------------------------------------------------------
	// RFB reading
	// -----------------------------------------------------------------------

	private fun pump() {
		while (true) {
			when (phase) {
				Phase.Version -> {
					val banner = queue.readExact(12) ?: return
					val text = String(banner, Charsets.US_ASCII)
					minor = text.substringAfter("RFB 003.", "008").take(3).toIntOrNull() ?: 8
					val reply = if (minor >= 8) "RFB 003.008\n" else "RFB 003.003\n"
					sendRaw(reply.toByteArray(Charsets.US_ASCII))
					phase = Phase.Security
				}
				Phase.Security -> {
					if (minor >= 8) {
						val count = queue.readU8() ?: return
						if (count == 0) {
							val reason = readReason() ?: return
							fail(reason)
							return
						}
						val types = queue.readExact(count) ?: return
						if (types.none { (it.toInt() and 0xff) == 1 }) {
							fail("Sunucu parola istiyor; tahtada parolasız VNC bekleniyordu")
							return
						}
						sendRaw(byteArrayOf(1))
						phase = Phase.SecurityResult
					} else {
						val type = queue.readU32() ?: return
						if (type != 1) {
							fail("Desteklenmeyen VNC güvenlik türü: $type")
							return
						}
						phase = Phase.Init
					}
				}
				Phase.SecurityResult -> {
					val result = queue.readU32() ?: return
					if (result != 0) {
						val reason = readReason() ?: return
						fail(reason)
						return
					}
					phase = Phase.Init
				}
				Phase.Init -> {
					sendRaw(byteArrayOf(1)) // shared
					phase = Phase.ServerInit
				}
				Phase.ServerInit -> {
					val header = queue.readExact(24) ?: return
					val w = ((header[0].toInt() and 255) shl 8) or (header[1].toInt() and 255)
					val h = ((header[2].toInt() and 255) shl 8) or (header[3].toInt() and 255)
					val nameLen = readU32(header, 20)
					val name = queue.readExact(nameLen) ?: return
					if (w <= 0 || h <= 0) {
						fail("Sunucu geçersiz ekran boyutu gönderdi")
						return
					}
					resize(w, h)
					sendPixelFormat()
					sendEncodings()
					phase = Phase.Ready
					emit(State.Connected, String(name, Charsets.UTF_8))
					request(true)
				}
				Phase.Ready -> if (!readMessage()) return
			}
		}
	}

	private fun readMessage(): Boolean {
		queue.mark()
		val type = queue.readU8()
		if (type == null) {
			queue.reset()
			return false
		}
		when (type) {
			0 -> if (!readFramebufferUpdate()) {
				queue.reset()
				return false
			}
			1 -> {
				// SetColourMapEntries (only possible for indexed servers, harmless to ignore)
				val rest = queue.readExact(5)
				if (rest == null) {
					queue.reset()
					return false
				}
				val count = ((rest[3].toInt() and 255) shl 8) or (rest[4].toInt() and 255)
				if (queue.readExact(count * 6) == null) {
					queue.reset()
					return false
				}
			}
			2 -> Unit
			3 -> {
				val header = queue.readExact(7)
				if (header == null) {
					queue.reset()
					return false
				}
				val len = readU32(header, 3)
				if (queue.readExact(len) == null) {
					queue.reset()
					return false
				}
			}
			else -> {
				fail("Bilinmeyen RFB mesajı: $type")
				return false
			}
		}
		return true
	}

	private fun readFramebufferUpdate(): Boolean {
		val head = queue.readExact(3) ?: return false
		val count = ((head[1].toInt() and 255) shl 8) or (head[2].toInt() and 255)
		var requestFull = false
		repeat(count) {
			val rect = queue.readExact(12) ?: return false
			val x = u16(rect, 0)
			val y = u16(rect, 2)
			val w = u16(rect, 4)
			val h = u16(rect, 6)
			val enc = i32(rect, 8)
			when (enc) {
				0 -> {
					val data = queue.readExact(w * h * 4) ?: return false
					applyRaw(x, y, w, h, data)
				}
				1 -> {
					val data = queue.readExact(4) ?: return false
					applyCopy(x, y, w, h, u16(data, 0), u16(data, 2))
				}
				-223 -> {
					if (w > 0 && h > 0 && (w != fbWidth || h != fbHeight)) {
						resize(w, h)
						requestFull = true
					}
				}
				else -> {
					fail("Desteklenmeyen VNC kodlaması: $enc")
					return false
				}
			}
		}
		if (requestFull) needFull = true
		request(needFull.not())
		needFull = false
		return true
	}

	private fun applyRaw(x: Int, y: Int, w: Int, h: Int, data: ByteArray) {
		synchronized(pixelLock) {
			if (x < 0 || y < 0 || x + w > fbWidth || y + h > fbHeight) return
			var i = 0
			for (row in 0 until h) {
				var p = (y + row) * fbWidth + x
				for (col in 0 until w) {
					// Requested format: 32 bpp, big-endian, red/green/blue shifts 16/8/0.
					val r = data[i + 1].toInt() and 255
					val g = data[i + 2].toInt() and 255
					val b = data[i + 3].toInt() and 255
					pixels[p++] = (0xFF shl 24) or (r shl 16) or (g shl 8) or b
					i += 4
				}
			}
		}
		deliverFrame()
	}

	private fun applyCopy(x: Int, y: Int, w: Int, h: Int, sx: Int, sy: Int) {
		synchronized(pixelLock) {
			if (x < 0 || y < 0 || sx < 0 || sy < 0 || x + w > fbWidth || y + h > fbHeight || sx + w > fbWidth || sy + h > fbHeight) return
			val row = IntArray(w)
			val ys = if (y > sy) (h - 1 downTo 0) else (0 until h)
			for (dy in ys) {
				val src = (sy + dy) * fbWidth + sx
				System.arraycopy(pixels, src, row, 0, w)
				System.arraycopy(row, 0, pixels, (y + dy) * fbWidth + x, w)
			}
		}
		deliverFrame()
	}

	private fun resize(w: Int, h: Int) {
		synchronized(pixelLock) {
			fbWidth = w
			fbHeight = h
			pixels = IntArray(w * h) { 0xFF000000.toInt() }
		}
		pendingResize = true
		deliverFrame()
	}

	private fun deliverFrame() {
		synchronized(pixelLock) {
			if (frameQueued) return
			frameQueued = true
		}
		main.post {
			synchronized(pixelLock) {
				val w = fbWidth
				val h = fbHeight
				if (w <= 0 || h <= 0) {
					frameQueued = false
					return@post
				}
				var bmp = bitmap
				if (bmp == null || bmp.width != w || bmp.height != h) {
					bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
					bitmap = bmp
					pendingResize = true
				}
				bmp.setPixels(pixels, 0, w, 0, 0, w, h)
				val resized = pendingResize
				pendingResize = false
				frameQueued = false
				if (resized) listener.onResize(w, h)
				listener.onFrame(++frameTick)
			}
		}
	}

	private fun sendPixelFormat() {
		val msg = ByteArray(20)
		msg[0] = 0
		msg[4] = 32
		msg[5] = 24
		msg[6] = 1 // big-endian
		msg[7] = 1 // true colour
		putU16(msg, 8, 255)
		putU16(msg, 10, 255)
		putU16(msg, 12, 255)
		msg[14] = 16 // red shift
		msg[15] = 8 // green shift
		msg[16] = 0 // blue shift
		sendRaw(msg)
	}

	private fun sendEncodings() {
		val msg = ByteArray(4 + 3 * 4)
		msg[0] = 2
		putU16(msg, 2, 3)
		putI32(msg, 4, 0) // Raw
		putI32(msg, 8, 1) // CopyRect
		putI32(msg, 12, -223) // DesktopSize
		sendRaw(msg)
	}

	private fun request(incremental: Boolean) {
		if (phase != Phase.Ready || fbWidth <= 0 || fbHeight <= 0) return
		val w = fbWidth
		val h = fbHeight
		val msg = ByteArray(10)
		msg[0] = 3
		msg[1] = if (incremental) 1 else 0
		putU16(msg, 2, 0)
		putU16(msg, 4, 0)
		putU16(msg, 6, w)
		putU16(msg, 8, h)
		sendRaw(msg)
	}

	private fun readReason(): String? {
		val len = queue.readU32() ?: return null
		val data = queue.readExact(len) ?: return null
		return String(data, Charsets.UTF_8)
	}

	private fun send(data: ByteArray) {
		sendRaw(data)
	}

	private fun sendRaw(data: ByteArray) {
		socket?.send(data.toByteString())
	}

	private fun emit(state: State, message: String?) {
		main.post { listener.onState(state, message) }
	}

	private fun fail(message: String) {
		terminated = true
		socket?.close(1000, "protocol")
		main.post { listener.onState(State.Error, message) }
	}

	private fun explainClose(code: Int, reason: String): String = when {
		reason == "browser_closed" || reason == "user" || code == 1000 -> "Oturum kapandı"
		code == 4404 || reason.contains("offline") -> "Tahta çevrimdışı"
		code == 4409 -> "Bu tahtada zaten açık bir uzak oturum var"
		code == 4401 || code == 4403 -> "Oturum bileti geçersiz"
		reason.contains("wayland") -> "Wayland oturumunda uzak masaüstü desteklenmiyor"
		code == 4500 || reason.contains("refused") || reason.contains("denied") -> "Tahta bağlantıyı reddetti: $reason"
		else -> "Bağlantı kesildi: ${reason.ifBlank { code.toString() }}"
	}

	private fun u16(bytes: ByteArray, offset: Int): Int =
		((bytes[offset].toInt() and 255) shl 8) or (bytes[offset + 1].toInt() and 255)

	private fun i32(bytes: ByteArray, offset: Int): Int =
		((bytes[offset].toInt() and 255) shl 24) or
			((bytes[offset + 1].toInt() and 255) shl 16) or
			((bytes[offset + 2].toInt() and 255) shl 8) or
			(bytes[offset + 3].toInt() and 255)

	private fun readU32(bytes: ByteArray, offset: Int): Int =
		((bytes[offset].toInt() and 255) shl 24) or
			((bytes[offset + 1].toInt() and 255) shl 16) or
			((bytes[offset + 2].toInt() and 255) shl 8) or
			(bytes[offset + 3].toInt() and 255)

	private fun putU16(bytes: ByteArray, offset: Int, value: Int) {
		bytes[offset] = (value shr 8).toByte()
		bytes[offset + 1] = value.toByte()
	}

	private fun putI32(bytes: ByteArray, offset: Int, value: Int) {
		bytes[offset] = (value ushr 24).toByte()
		bytes[offset + 1] = (value ushr 16).toByte()
		bytes[offset + 2] = (value ushr 8).toByte()
		bytes[offset + 3] = value.toByte()
	}

	/** Growable byte queue with mark/reset, so a partial RFB message can be retried. */
	private class ByteQueue {
		private var buf = ByteArray(64 * 1024)
		private var start = 0
		private var end = 0
		private var mark = 0

		fun write(data: ByteArray) {
			if (start > 0 && (start > 64 * 1024 || start > end / 2)) {
				val remain = end - start
				System.arraycopy(buf, start, buf, 0, remain)
				mark = (mark - start).coerceAtLeast(0)
				start = 0
				end = remain
			}
			if (end + data.size > buf.size) {
				val size = maxOf(buf.size * 2, end + data.size)
				buf = buf.copyOf(size)
			}
			System.arraycopy(data, 0, buf, end, data.size)
			end += data.size
		}

		fun mark() {
			mark = start
		}

		fun reset() {
			start = mark
		}

		fun readU8(): Int? {
			if (end - start < 1) return null
			return buf[start++].toInt() and 255
		}

		fun readU32(): Int? {
			if (end - start < 4) return null
			val value = ((buf[start].toInt() and 255) shl 24) or
				((buf[start + 1].toInt() and 255) shl 16) or
				((buf[start + 2].toInt() and 255) shl 8) or
				(buf[start + 3].toInt() and 255)
			start += 4
			return value
		}

		fun readExact(n: Int): ByteArray? {
			if (n < 0 || end - start < n) return null
			val out = buf.copyOfRange(start, start + n)
			start += n
			return out
		}
	}
}
