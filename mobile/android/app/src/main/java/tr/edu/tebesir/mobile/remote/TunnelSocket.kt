package tr.edu.tebesir.mobile.remote

import java.util.concurrent.CountDownLatch
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import tr.edu.tebesir.mobile.ui.text

/** How a remote session ended, in words the user can act on. */
data class TunnelEnd(val text: String, val failed: Boolean) {
	companion object {
		val user = TunnelEnd("Oturum kapandı", false)

		/** Close codes come from `gateway/src/tunnel.ts`, reasons from the agent. */
		fun of(code: Int, reason: String): TunnelEnd = when {
			code == 1000 -> TunnelEnd(if (reason == "shell_exited") "Kabuk kapandı" else "Oturum kapandı", false)
			code == 4404 -> TunnelEnd("Tahta çevrimdışı", true)
			code == 4409 -> TunnelEnd("Bu tahtada zaten açık bir oturum var", true)
			code == 4401 || code == 4403 -> TunnelEnd("Oturum bileti geçersiz veya süresi dolmuş", true)
			code == 4500 && "wayland" in reason -> TunnelEnd("Wayland oturumunda uzak masaüstü desteklenmiyor", true)
			code == 4500 && "pty" in reason -> TunnelEnd("Kabuk başlatılamadı: $reason", true)
			code == 4500 -> TunnelEnd("Tahta bağlantıyı reddetti: $reason", true)
			reason.isEmpty() -> TunnelEnd("Bağlantı kesildi", true)
			else -> TunnelEnd("Bağlantı kesildi: $reason", true)
		}
	}
}

/** One background thread; work that arrives after the session was closed is dropped. */
class SessionQueue(name: String) {
	private val executor = ScheduledThreadPoolExecutor(1) { Thread(it, name).apply { isDaemon = true } }.apply {
		executeExistingDelayedTasksAfterShutdownPolicy = false
		rejectedExecutionHandler = ThreadPoolExecutor.DiscardPolicy()
	}

	fun run(work: () -> Unit) = executor.execute(work)

	fun later(millis: Long, work: () -> Unit) {
		executor.schedule(work, millis, TimeUnit.MILLISECONDS)
	}

	/** Runs [work] and waits for it. */
	fun runAndWait(work: () -> Unit) {
		val done = CountDownLatch(1)
		executor.execute {
			try {
				work()
			} finally {
				done.countDown()
			}
		}
		while (!executor.isShutdown && !done.await(1, TimeUnit.SECONDS)) Unit
	}

	fun close() = executor.shutdown()
}

/**
 * WebSocket to the gateway's byte tunnel, shared by the remote desktop and the terminal.
 * Everything runs on [queue], in the order it arrived; the next message is only read once the
 * previous one has been handled, so a slow phone slows the board down instead of filling memory.
 */
class TunnelSocket(
	private val queue: SessionQueue,
	private val onData: (ByteArray) -> Unit,
	private val onEnd: (TunnelEnd) -> Unit
) {
	private var socket: WebSocket? = null
	private var ended = false

	/** Call on [queue], like every other method here. */
	fun open(url: String) {
		val request = try {
			Request.Builder().url(url).header("Sec-WebSocket-Protocol", "binary").build()
		} catch (_: IllegalArgumentException) {
			return finish(TunnelEnd("Tünel adresi geçersiz", true))
		}
		socket = client.newWebSocket(request, object : WebSocketListener() {
			override fun onMessage(webSocket: WebSocket, bytes: ByteString) = receive(bytes.toByteArray())

			override fun onMessage(webSocket: WebSocket, text: String) = receive(text.toByteArray())

			override fun onClosing(webSocket: WebSocket, code: Int, reason: String) =
				queue.run { finish(TunnelEnd.of(code, reason)) }

			override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = queue.run {
				finish(TunnelEnd(if (response == null && !received) "Tünel açılamadı; ağ geçidine ulaşılamıyor" else "Bağlantı kesildi", true))
			}
		})
	}

	@Volatile
	private var received = false

	private fun receive(bytes: ByteArray) {
		received = true
		queue.runAndWait { if (!ended) onData(bytes) }
	}

	fun send(bytes: ByteArray) {
		socket?.send(bytes.toByteString())
	}

	fun close(end: TunnelEnd = TunnelEnd.user) = finish(end)

	private fun finish(end: TunnelEnd) {
		if (ended) return
		ended = true
		socket?.close(1000, "user")
		onEnd(end)
		queue.close()
	}

	private companion object {
		// A quiet session is normal; the pings notice a dead one.
		val client: OkHttpClient by lazy {
			OkHttpClient.Builder()
				.connectTimeout(20, TimeUnit.SECONDS)
				.readTimeout(0, TimeUnit.MILLISECONDS)
				.pingInterval(25, TimeUnit.SECONDS)
				.build()
		}
	}
}

/** Keys that are not text. */
enum class RemoteKey { Enter, Backspace, Tab, Escape, Up, Down, Left, Right, Home, End, PageUp, PageDown, Delete }
