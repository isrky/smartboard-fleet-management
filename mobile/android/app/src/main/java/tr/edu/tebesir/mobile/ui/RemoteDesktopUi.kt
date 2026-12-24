package tr.edu.tebesir.mobile.ui

import android.content.Context
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Block
import androidx.compose.material.icons.filled.DesktopAccessDisabled
import androidx.compose.material.icons.filled.Fullscreen
import androidx.compose.material.icons.filled.FullscreenExit
import androidx.compose.material.icons.filled.Keyboard
import androidx.compose.material.icons.filled.LinkOff
import androidx.compose.material.icons.filled.NotificationsActive
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Speed
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.min
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import tr.edu.tebesir.mobile.AppViewModel
import tr.edu.tebesir.mobile.remote.RemoteKey
import tr.edu.tebesir.mobile.remote.TunnelEnd
import tr.edu.tebesir.mobile.remote.VncClient

private val BoardText = Color(0xFFE9E8DF)
private val BoardFrame = Color(0xFF142223)

/** Fetches the tunnel ticket and follows one [VncClient]. */
private class RemoteDesktopController(private val vm: AppViewModel, private val deviceId: String, private val scope: CoroutineScope) : KeyTarget {
	var phase by mutableStateOf(RemotePhase.Idle)
		private set
	var status by mutableStateOf<String?>(null)
		private set
	var image by mutableStateOf<ImageBitmap?>(null)
		private set
	var serverViewOnly by mutableStateOf(false)
		private set

	/** Resolution the board sends at; null = its own. */
	var scale by mutableStateOf<String?>(null)
		private set

	private var client: VncClient? = null

	/** Counts sessions: a ticket or event of an earlier one is ignored. */
	private var run = 0
	private var slowCheck: Job? = null

	fun start(viewOnly: Boolean, quality: String, reduced: Boolean = false) {
		close()
		val current = run
		phase = RemotePhase.Starting
		status = null
		image = null
		serverViewOnly = false
		scale = if (quality == "speed" || reduced) "1280x720" else null
		scope.launch {
			val ticket = vm.remoteTicket(deviceId, terminal = false, viewOnly = viewOnly, scale = scale)
			// The page was left, or the session stopped, while the ticket was on its way.
			if (current != run) return@launch
			if (ticket == null || ticket.url.isEmpty()) {
				phase = RemotePhase.Error
				status = vm.error ?: "Uzak oturum başlatılamadı."
				vm.clearError()
				return@launch
			}
			serverViewOnly = !viewOnly && ticket.viewOnly
			phase = RemotePhase.Connecting
			client = VncClient(ticket.url, viewOnly || serverViewOnly, deep = quality == "quality") { if (run == current) handle(it) }
				.also { it.connect() }
			if (quality == "auto" && !reduced) {
				// Like the web's automatic mode: a link that needs this long for one screen gets fewer pixels.
				slowCheck = scope.launch {
					snapshotFlow { phase }.first { it != RemotePhase.Connecting }
					delay(6_000)
					if (run != current || phase != RemotePhase.Connected) return@launch
					slowCheck = null
					start(viewOnly, quality, reduced = true)
				}
			}
		}
	}

	fun stop() {
		if (!phase.isLive) return
		close()
		image = null
		phase = RemotePhase.Ended
		status = TunnelEnd.user.text
	}

	private fun close() {
		run += 1
		slowCheck?.cancel()
		slowCheck = null
		client?.disconnect()
		client = null
	}

	fun setViewOnly(value: Boolean) {
		client?.setViewOnly(value || serverViewOnly)
	}

	fun pointer(x: Int, y: Int, mask: Int) {
		client?.pointer(x, y, mask)
	}

	fun ctrlAltDel() {
		client?.press(VncClient.CONTROL, VncClient.ALT, VncClient.keysym(RemoteKey.Delete))
	}

	override fun type(text: String) = text.codePoints().forEach { char -> VncClient.keysym(char)?.let { client?.press(it) } }

	override fun key(key: RemoteKey) {
		client?.press(VncClient.keysym(key))
	}

	override fun control(codePoint: Int) {
		VncClient.keysym(codePoint)?.let { client?.press(VncClient.CONTROL, it) }
	}

	private fun handle(event: VncClient.Event) {
		when (event) {
			VncClient.Event.Connected -> {
				phase = RemotePhase.Connected
				status = null
			}
			is VncClient.Event.Frame -> image = event.image.asImageBitmap()
			VncClient.Event.Ready -> {
				slowCheck?.cancel()
				slowCheck = null
			}
			is VncClient.Event.Ended -> {
				close()
				image = null
				phase = if (event.end.failed) RemotePhase.Error else RemotePhase.Ended
				status = event.end.text
			}
		}
	}
}

@Composable
fun NativeRemoteDesktop(
	vm: AppViewModel,
	deviceId: String,
	deviceName: String,
	online: Boolean,
	hasVnc: Boolean,
	canRemote: Boolean,
	displayServer: String?,
	autoStart: Boolean
) {
	val p = tebesirColors()
	if (!canRemote) return WebAlert("Uzak masaüstü yetkiniz yok.", p.error, Icons.Filled.Block)
	if (!hasVnc) {
		return WebAlert(
			if (displayServer == "wayland") "Tahta Wayland oturumunda; uzak masaüstü desteklenmiyor (wayland_unsupported). X11 oturumuna geçilmeli."
			else "Bu tahtanın ajanı uzak masaüstünü desteklemiyor.",
			p.warning,
			Icons.Filled.DesktopAccessDisabled
		)
	}

	val context = LocalContext.current
	val settings = remember { context.getSharedPreferences("remote", Context.MODE_PRIVATE) }
	val scope = rememberCoroutineScope()
	val session = remember(deviceId) { RemoteDesktopController(vm, deviceId, scope) }
	val keys = remember { KeyInputState() }
	val fullKeys = remember { KeyInputState() }
	var viewOnly by rememberSaveable { mutableStateOf(false) }
	var quality by remember { mutableStateOf(settings.getString("quality", null) ?: "auto") }
	var fullscreen by remember { mutableStateOf(false) }
	var autoStarted by rememberSaveable { mutableStateOf(false) }
	// Touch lock: keeps the panel at the board from fighting the remote pointer.
	var touchLocked by remember { mutableStateOf(false) }
	val phase = session.phase
	val readOnly = viewOnly || session.serverViewOnly

	/** The board must not stay locked once nobody is looking at it. */
	fun unlockTouch() {
		if (!touchLocked) return
		touchLocked = false
		vm.sendCommand(listOf(deviceId), "touch_unlock", notify = false)
	}

	LaunchedEffect(Unit) {
		if (autoStart && !autoStarted && online) session.start(viewOnly, quality)
		autoStarted = true
	}
	LaunchedEffect(phase) {
		if (phase == RemotePhase.Ended || phase == RemotePhase.Error) {
			keys.hide()
			fullscreen = false
			unlockTouch()
		}
	}
	DisposableEffect(session) {
		onDispose {
			unlockTouch()
			session.stop()
		}
	}

	WebPanel {
		Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
			WebActions {
				RemoteStatus(phase, session.status, "Oturum sona erdi")
				if (phase == RemotePhase.Connected) {
					Row(Modifier.heightIn(min = 32.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
						if (readOnly) WebBadge("Yalnızca izle", icon = Icons.Filled.Visibility)
						session.scale?.let { WebBadge(it, mono = true) }
						if (quality == "auto") WebBadge("Otomatik", icon = Icons.Filled.Speed)
					}
				}
			}
			WebActions {
				WebSelect(
					listOf("auto" to "Otomatik", "speed" to "Hız", "balanced" to "Dengeli", "quality" to "Kalite"),
					quality,
					{
						if (it != quality) {
							quality = it
							settings.edit().putString("quality", it).apply()
							// The board encodes for one resolution per session, so a live one starts again.
							if (phase.isLive) session.start(viewOnly, it)
						}
					},
					Modifier.width(120.dp),
					name = "Görüntü kalitesi"
				)
				WebToggle("Yalnızca izle", viewOnly, enabled = !phase.isLive || !session.serverViewOnly) {
					viewOnly = it
					session.setViewOnly(it)
				}
				if (phase.isLive) {
					val connected = phase == RemotePhase.Connected
					if (vm.can("command")) {
						WebToggle("Dokunmatiği kilitle", touchLocked, enabled = connected) { on ->
							touchLocked = on
							vm.sendCommand(listOf(deviceId), if (on) "touch_lock" else "touch_unlock", notify = false, failed = { touchLocked = !on })
						}
						WebButton("Bildirim gönder", Icons.Filled.NotificationsActive) {
							vm.sendCommand(
								listOf(deviceId),
								"message",
								mapOf("title" to "Uzaktan destek", "body" to "Uzaktan destek bağlandı", "style" to "toast", "durationSec" to 10)
							)
						}
					}
					WebButton("Ctrl+Alt+Del", Icons.Filled.Keyboard, enabled = connected && !readOnly) { session.ctrlAltDel() }
					WebButton("Tam ekran", Icons.Filled.Fullscreen, enabled = connected) { fullscreen = true }
					WebButton("Bağlantıyı kes", Icons.Filled.LinkOff) { session.stop() }
				} else {
					WebButton(
						if (phase == RemotePhase.Ended) "Yeniden bağlan" else "Uzak bağlantıyı başlat",
						Icons.Filled.PlayArrow,
						tone = WebTone.Primary,
						enabled = online
					) { session.start(viewOnly, quality) }
				}
			}
		}
	}
	if (phase == RemotePhase.Error) WebAlert(session.status ?: "Uzak oturum başlatılamadı.", p.error, Icons.Filled.LinkOff)
	KeyboardArea {
		if (phase == RemotePhase.Connected && !readOnly) KeyRow(keys, session)
		Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
			val image = session.image
			val shape = RoundedCornerShape(4.dp)
			if (image != null && phase == RemotePhase.Connected) {
				Box(Modifier.fillMaxWidth().clip(shape).border(4.dp, BoardFrame.copy(alpha = 0.7f), shape).padding(4.dp)) {
					KeyInput(keys, session, Modifier.size(1.dp))
					RemoteCanvas(image, deviceName, readOnly, session::pointer, keys::show, Modifier.fillMaxWidth().aspectRatio(image.width.toFloat() / image.height))
				}
			} else {
				StripedScreen(
					when {
						phase.isLive -> "Bağlanıyor…"
						online -> "Bağlandığınızda tahtada bir uyarı görünür; ayarlıysa öğretmenden onay istenir."
						else -> "Tahta çevrimdışı. Tahta açılıp ağa bağlandığında yeniden deneyin."
					}
				)
			}
			Box(Modifier.width(160.dp).height(5.dp).background(p.baseContent.copy(alpha = 0.25f), RoundedCornerShape(bottomStart = 4.dp, bottomEnd = 4.dp)))
		}
	}
	WebNotice("Her oturum denetim kaydına yazılır (tahta ${deviceId.take(8)}…).")

	if (fullscreen) {
		Fullscreen(Color(0xFF0B1411), { fullscreen = false }) {
			Box(Modifier.weight(1f).fillMaxWidth()) {
				KeyInput(fullKeys, session, Modifier.size(1.dp))
				session.image?.let { RemoteCanvas(it, deviceName, readOnly, session::pointer, fullKeys::show, Modifier.fillMaxSize()) }
			}
			Row(Modifier.fillMaxWidth().background(p.base100).padding(4.dp)) {
				if (readOnly) Spacer(Modifier.weight(1f)) else KeyRow(fullKeys, session, Modifier.weight(1f))
				WebIconButton(Icons.Filled.FullscreenExit, "Tam ekrandan çık") { fullscreen = false }
			}
		}
	}
}

/** The board's screen; a finger is the pointer with its left button held down. */
@Composable
private fun RemoteCanvas(
	image: ImageBitmap,
	name: String,
	viewOnly: Boolean,
	onPointer: (Int, Int, Int) -> Unit,
	onTap: () -> Unit,
	modifier: Modifier
) {
	val current by rememberUpdatedState(image)
	Image(
		image,
		contentDescription = "$name ekranı",
		filterQuality = FilterQuality.Medium,
		modifier = if (viewOnly) modifier else modifier.pointerInput(Unit) {
			fun point(at: Offset): Pair<Int, Int> {
				val scale = minOf(size.width.toFloat() / current.width, size.height.toFloat() / current.height)
				val x = (at.x - (size.width - current.width * scale) / 2) / scale
				val y = (at.y - (size.height - current.height * scale) / 2) / scale
				return x.toInt().coerceIn(0, current.width - 1) to y.toInt().coerceIn(0, current.height - 1)
			}
			awaitEachGesture {
				val down = awaitFirstDown()
				down.consume()
				var last = point(down.position)
				var moved = false
				onPointer(last.first, last.second, 1)
				try {
					while (true) {
						val change = awaitPointerEvent().changes.firstOrNull { it.id == down.id } ?: break
						if (!change.pressed) break
						change.consume()
						if ((change.position - down.position).getDistance() > viewConfiguration.touchSlop) moved = true
						val next = point(change.position)
						if (next != last) {
							last = next
							onPointer(last.first, last.second, 1)
						}
					}
				} finally {
					// Also when the gesture is taken away: the button must not stay pressed on the board.
					onPointer(last.first, last.second, 0)
				}
				if (!moved) onTap()
			}
		}
	)
}

/** Chalkboard with stripes, shown while there is no picture. */
@Composable
private fun StripedScreen(text: String) {
	val p = tebesirColors()
	val shape = RoundedCornerShape(4.dp)
	Box(
		Modifier
			.fillMaxWidth()
			.aspectRatio(16f / 9f)
			.clip(shape)
			.background(p.neutral)
			.border(4.dp, p.baseContent.copy(alpha = 0.7f), shape)
			.drawBehind {
				var x = -size.height
				while (x < size.width) {
					drawLine(BoardText.copy(alpha = 0.07f), Offset(x, 0f), Offset(x + size.height, size.height), 8.dp.toPx())
					x += 18.dp.toPx()
				}
			}
			.padding(20.dp),
		contentAlignment = Alignment.Center
	) {
		Text(text, fontSize = 13.sp, textAlign = TextAlign.Center, color = BoardText.copy(alpha = 0.8f))
	}
}
