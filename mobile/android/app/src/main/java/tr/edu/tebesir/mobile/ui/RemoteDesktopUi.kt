package tr.edu.tebesir.mobile.ui

import android.graphics.Bitmap
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Fullscreen
import androidx.compose.material.icons.filled.Keyboard
import androidx.compose.material.icons.filled.LinkOff
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlin.math.min
import kotlin.math.roundToInt
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import tr.edu.tebesir.mobile.AppViewModel
import tr.edu.tebesir.mobile.remote.VncSession

private enum class RemotePhase { Idle, Starting, Connecting, Connected, Ended, Error }

internal fun androidTunnelUrl(url: String): String =
	url.replace("://127.0.0.1", "://10.0.2.2").replace("://localhost", "://10.0.2.2")

private val qualityOptions = listOf(
	"auto" to "Otomatik",
	"speed" to "Hız",
	"balanced" to "Dengeli",
	"quality" to "Kalite"
)

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun NativeRemoteDesktop(
	vm: AppViewModel,
	deviceId: String,
	deviceName: String,
	online: Boolean,
	hasVnc: Boolean,
	canRemote: Boolean,
	displayServer: String? = null,
	autoStart: Boolean = false
) {
	val palette = tebesirColors()
	var phase by remember { mutableStateOf(RemotePhase.Idle) }
	var status by remember { mutableStateOf<String?>(null) }
	var viewOnly by remember { mutableStateOf(false) }
	var sessionViewOnly by remember { mutableStateOf(false) }
	var quality by remember { mutableStateOf("auto") }
	var session by remember { mutableStateOf<VncSession?>(null) }
	var width by remember { mutableIntStateOf(0) }
	var height by remember { mutableIntStateOf(0) }
	var tick by remember { mutableIntStateOf(0) }
	var image by remember { mutableStateOf<ImageBitmap?>(null) }
	var fullscreen by remember { mutableStateOf(false) }
	var typed by remember { mutableStateOf("") }
	var autoStarted by remember { mutableStateOf(false) }
	// Touch lock: stops the panel at the board from fighting the remote pointer.
	var touchLocked by remember { mutableStateOf(false) }
	val focus = remember { FocusRequester() }
	val keyboard = LocalSoftwareKeyboardController.current

	fun start() {
		if (!online || !hasVnc || !canRemote) return
		session?.close()
		session = null
		image = null
		width = 0
		height = 0
		tick = 0
		typed = ""
		phase = RemotePhase.Starting
		status = null
		val scale = if (quality == "speed") "1280x720" else null
		vm.remoteTicket(
			deviceId = deviceId,
			terminal = false,
			viewOnly = viewOnly,
			scale = scale,
			depth = null,
			onReady = { ticket ->
				sessionViewOnly = ticket.viewOnly
				val s = VncSession(androidTunnelUrl(ticket.url), viewOnly, object : VncSession.Listener {
					override fun onState(state: VncSession.State, message: String?) {
						when (state) {
							VncSession.State.Connecting -> phase = RemotePhase.Connecting
							VncSession.State.Connected -> {
								phase = RemotePhase.Connected
								status = null
							}
							VncSession.State.Ended -> {
								phase = RemotePhase.Ended
								status = message
							}
							VncSession.State.Error -> {
								phase = RemotePhase.Error
								status = message
							}
						}
					}

					override fun onResize(w: Int, h: Int) {
						width = w
						height = h
						image = null
					}

					override fun onFrame(t: Int) {
						val bmp: Bitmap? = session?.bitmap()
						if (bmp != null) image = bmp.asImageBitmap()
						tick = t
					}
				})
				session = s
				s.connect()
			},
			onError = { message ->
				phase = RemotePhase.Error
				status = message
			}
		)
	}

	// The session is over: give the panel back (a forgotten switch must not lock a classroom).
	fun releaseTouch() {
		if (!touchLocked) return
		touchLocked = false
		vm.sendCommand(deviceId, "touch_unlock") { }
	}

	fun stop() {
		session?.close()
		session = null
		phase = RemotePhase.Ended
		status = "Oturum kapandı"
		image = null
		releaseTouch()
	}

	fun setTouchLock(on: Boolean) {
		touchLocked = on
		vm.sendCommand(deviceId, if (on) "touch_lock" else "touch_unlock") { }
	}

	DisposableEffect(Unit) {
		onDispose {
			session?.close()
			session = null
			releaseTouch()
		}
	}

	LaunchedEffect(autoStart, online, hasVnc, canRemote) {
		if (autoStart && !autoStarted && online && hasVnc && canRemote) {
			autoStarted = true
			start()
		}
	}

	val active = phase == RemotePhase.Starting || phase == RemotePhase.Connecting || phase == RemotePhase.Connected

	Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
		if (!canRemote) {
			WebAlert("Uzak masaüstü yetkiniz yok.", palette.error, Icons.Filled.LinkOff)
			return@Column
		}
		if (!hasVnc) {
			WebAlert(
				if (displayServer == "wayland") "Tahta Wayland oturumunda; uzak masaüstü desteklenmiyor (wayland_unsupported). X11 oturumuna geçilmeli."
				else "Bu tahtanın ajanı uzak masaüstünü desteklemiyor.",
				palette.warning,
				Icons.Filled.LinkOff
			)
			return@Column
		}

		Column(
			Modifier
				.fillMaxWidth()
				.clip(RoundedCornerShape(8.dp))
				.background(palette.base100)
				.border(1.dp, palette.base300, RoundedCornerShape(8.dp))
				.padding(horizontal = 12.dp, vertical = 8.dp)
		) {
			FlowRow(
				horizontalArrangement = Arrangement.spacedBy(8.dp),
				verticalArrangement = Arrangement.spacedBy(8.dp)
			) {
				StatusLine(phase, statusLabel(phase), palette, sessionViewOnly || viewOnly, quality, width)
				WebSelect(qualityOptions, quality, onSelect = { quality = it })
				if (active) {
					WebToggle("Yalnızca izle", viewOnly, !sessionViewOnly) {
						viewOnly = it
						session?.setViewOnly(it)
					}
					WebToggle("Dokunmatiği kilitle", touchLocked, phase == RemotePhase.Connected) {
						setTouchLock(it)
					}
					WebButton("Bildirim gönder", Icons.Filled.Notifications) {
						vm.sendCommand(
							deviceId,
							"message",
							buildJsonObject {
								put("title", JsonPrimitive("Uzaktan destek"))
								put("body", JsonPrimitive("Uzaktan destek bağlandı"))
								put("style", JsonPrimitive("toast"))
								put("durationSec", JsonPrimitive(10))
							}
						) { }
					}
					WebButton(
						"Ctrl+Alt+Del",
						Icons.Filled.Keyboard,
						enabled = phase == RemotePhase.Connected && !viewOnly,
						onClick = { session?.sendCtrlAltDel() }
					)
					WebButton("Tam ekran", Icons.Filled.Fullscreen, onClick = { fullscreen = true })
					WebButton("Bağlantıyı kes", Icons.Filled.LinkOff, onClick = { stop() })
				} else {
					WebToggle("Yalnızca izle", viewOnly) { viewOnly = it }
					WebButton(
						if (phase == RemotePhase.Ended) "Yeniden bağlan" else "Uzak bağlantıyı başlat",
						Icons.Filled.PlayArrow,
						tone = WebTone.Primary,
						enabled = online,
						onClick = { start() }
					)
				}
			}
		}

		if (phase == RemotePhase.Error) {
			WebAlert(status ?: "Uzak oturum başlatılamadı.", palette.error, Icons.Filled.LinkOff)
		}
		if (!online && !active) {
			WebAlert("Tahta çevrimdışı. Tahta açılıp ağa bağlandığında yeniden deneyin.", palette.warning, Icons.Filled.LinkOff)
		}

		Column(verticalArrangement = Arrangement.spacedBy(0.dp)) {
			when {
				active && (image != null || phase == RemotePhase.Connected) -> {
					RemoteCanvasBox(
						image = image,
						fbWidth = width,
						fbHeight = height,
						tick = tick,
						viewOnly = viewOnly || sessionViewOnly,
						session = session,
						modifier = Modifier.fillMaxWidth()
					) {
						focus.requestFocus()
						keyboard?.show()
					}
				}
				active -> {
					Box(
						Modifier
							.fillMaxWidth()
							.aspectRatio(16f / 9f)
							.clip(RoundedCornerShape(4.dp))
							.background(palette.neutral)
							.border(4.dp, palette.baseContent.copy(alpha = 0.7f), RoundedCornerShape(4.dp)),
						contentAlignment = Alignment.Center
					) {
						Column(horizontalAlignment = Alignment.CenterHorizontally) {
							CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp, color = Color(0xFFE9E8DF))
							Text("Bağlanıyor…", fontSize = 13.sp, color = Color(0xFFE9E8DF).copy(alpha = 0.8f))
						}
					}
				}
				else -> {
					StripedScreen(
						if (online) "Bağlandığınızda tahtada bir uyarı görünür; ayarlıysa öğretmenden onay istenir."
						else "Tahta çevrimdışı. Tahta açılıp ağa bağlandığında yeniden deneyin.",
						palette
					)
				}
			}
			ChalkTray(palette)
		}

		WebNotice("Her oturum denetim kaydına yazılır (tahta ${deviceId.take(8)}…).")

		// Hidden field: noVNC focuses its textarea on click; this is the native equivalent.
		BasicTextField(
			value = typed,
			onValueChange = { new ->
				val old = typed
				if (new.startsWith(old) && new.length > old.length) {
					new.substring(old.length).forEach { session?.sendChar(it) }
					typed = if (new.length > 40) "" else new
				} else if (old.startsWith(new) && new.length < old.length) {
					repeat(old.length - new.length) {
						session?.sendKey(0xFF08, true)
						session?.sendKey(0xFF08, false)
					}
					typed = new
				} else {
					typed = new
				}
			},
			modifier = Modifier.size(1.dp).focusRequester(focus),
			textStyle = TextStyle(color = Color.Transparent),
			keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
			keyboardActions = KeyboardActions(onSend = {
				session?.sendKey(0xFF0D, true)
				session?.sendKey(0xFF0D, false)
				typed = ""
			})
		)
	}

	if (fullscreen) {
		Dialog(
			onDismissRequest = { fullscreen = false },
			properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)
		) {
			Surface(color = palette.neutral, modifier = Modifier.fillMaxSize()) {
				Box(Modifier.fillMaxSize()) {
					if (image != null) {
						RemoteCanvasBox(
							image = image,
							fbWidth = width,
							fbHeight = height,
							tick = tick,
							viewOnly = viewOnly || sessionViewOnly,
							session = session,
							modifier = Modifier.fillMaxSize(),
							fullscreen = true
						) {}
					}
					TextButton(
						onClick = { fullscreen = false },
						modifier = Modifier.align(Alignment.TopEnd)
					) { Text("Kapat", color = Color(0xFFE9E8DF)) }
				}
			}
		}
	}
}

private fun statusLabel(phase: RemotePhase): String = when (phase) {
	RemotePhase.Connected -> "Bağlı"
	RemotePhase.Connecting, RemotePhase.Starting -> "Bağlanıyor…"
	RemotePhase.Error -> "Bağlantı kurulamadı"
	RemotePhase.Ended -> "Oturum sona erdi"
	RemotePhase.Idle -> "Bağlı değil"
}

@Composable
private fun StatusLine(
	phase: RemotePhase,
	label: String,
	palette: tr.edu.tebesir.mobile.ui.TebesirPalette,
	showViewOnly: Boolean,
	quality: String,
	width: Int
) {
	Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
		if (phase == RemotePhase.Connecting || phase == RemotePhase.Starting) {
			CircularProgressIndicator(Modifier.size(12.dp), strokeWidth = 1.5.dp)
		} else {
			val color = when (phase) {
				RemotePhase.Connected -> palette.success
				RemotePhase.Error -> palette.error
				else -> palette.baseContent.copy(alpha = 0.55f)
			}
			Box(Modifier.size(8.dp).background(color, androidx.compose.foundation.shape.CircleShape))
		}
		Text(label, fontSize = 13.sp, color = palette.baseContent, maxLines = 1)
		if (phase == RemotePhase.Connected) {
			if (showViewOnly) WebBadge("Yalnızca izle", icon = Icons.Filled.Visibility)
			if (quality == "speed") WebBadge("1280x720", mono = true)
			if (quality == "auto") WebBadge("Otomatik")
		}
	}
}

@Composable
private fun ChalkTray(palette: tr.edu.tebesir.mobile.ui.TebesirPalette) {
	Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
		Box(Modifier.width(160.dp).height(5.dp).background(palette.baseContent.copy(alpha = 0.25f)))
	}
}

@Composable
private fun StripedScreen(text: String, palette: tr.edu.tebesir.mobile.ui.TebesirPalette) {
	Box(
		Modifier
			.fillMaxWidth()
			.aspectRatio(16f / 9f)
			.clip(RoundedCornerShape(4.dp))
			.background(palette.neutral)
			.border(4.dp, palette.baseContent.copy(alpha = 0.7f), RoundedCornerShape(4.dp)),
		contentAlignment = Alignment.Center
	) {
		androidx.compose.foundation.Canvas(Modifier.fillMaxSize()) {
			val step = 18.dp.toPx()
			val width = size.height
			var x = -width
			while (x < size.width) {
				drawLine(
					Color(0xFFE9E8DF).copy(alpha = 0.07f),
					Offset(x, 0f),
					Offset(x + width, size.height),
					strokeWidth = 8.dp.toPx()
				)
				x += step
			}
		}
		Text(
			text,
			fontSize = 13.sp,
			color = Color(0xFFE9E8DF).copy(alpha = 0.8f),
			textAlign = TextAlign.Center,
			modifier = Modifier.padding(20.dp)
		)
	}
}

@Composable
private fun RemoteCanvasBox(
	image: ImageBitmap?,
	fbWidth: Int,
	fbHeight: Int,
	tick: Int,
	viewOnly: Boolean,
	session: VncSession?,
	modifier: Modifier,
	fullscreen: Boolean = false,
	onTap: () -> Unit
) {
	val ratio = if (fbWidth > 0 && fbHeight > 0) fbWidth.toFloat() / fbHeight else 16f / 9f
	val content: @Composable (Modifier) -> Unit = { sizeModifier ->
		Box(
			sizeModifier
				.clip(RoundedCornerShape(4.dp))
				.background(Color(0xFF1B302B))
				.border(4.dp, Color(0xFF142223).copy(alpha = 0.7f), RoundedCornerShape(4.dp))
		) {
			var viewSize by remember { mutableStateOf(androidx.compose.ui.unit.IntSize.Zero) }
			androidx.compose.foundation.Canvas(
				Modifier
					.fillMaxSize()
					.pointerInput(session, viewOnly, fbWidth, fbHeight, viewSize) {
						awaitEachGesture {
							val down = awaitFirstDown(requireUnconsumed = false)
							val active = session
							if (active == null || viewOnly || fbWidth <= 0 || fbHeight <= 0 || viewSize.width <= 0) {
								return@awaitEachGesture
							}
							fun map(offset: Offset): Pair<Int, Int> = Pair(
								(offset.x / viewSize.width * fbWidth).roundToInt().coerceIn(0, fbWidth - 1),
								(offset.y / viewSize.height * fbHeight).roundToInt().coerceIn(0, fbHeight - 1)
							)
							var last = map(down.position)
							active.sendPointer(last.first, last.second, 1)
							down.consume()
							while (true) {
								val event = awaitPointerEvent()
								val change = event.changes.firstOrNull { it.id == down.id } ?: break
								val point = map(change.position)
								if (!change.pressed) {
									active.sendPointer(last.first, last.second, 0)
									change.consume()
									break
								}
								if (point != last) {
									active.sendPointer(point.first, point.second, 1)
									last = point
								}
								change.consume()
							}
						}
					}
					.onPreviewKeyEvent { event ->
						if (event.key == Key.Backspace) {
							session?.sendKey(0xFF08, true)
							session?.sendKey(0xFF08, false)
							true
						} else false
					}
					.pointerInput(Unit) { detectTapGestures { onTap() } }
			) {
				if (tick >= 0 && image != null) {
					drawImage(
						image,
						dstOffset = androidx.compose.ui.unit.IntOffset.Zero,
						dstSize = androidx.compose.ui.unit.IntSize(size.width.roundToInt(), size.height.roundToInt())
					)
				}
			}
		}
	}
	if (fullscreen) {
		BoxWithConstraints(modifier, contentAlignment = Alignment.Center) {
			val drawWidth = min(maxWidth.value, maxHeight.value * ratio)
			content(Modifier.width(drawWidth.dp).height((drawWidth / ratio).dp))
		}
	} else {
		Box(modifier.aspectRatio(ratio), contentAlignment = Alignment.Center) {
			content(Modifier.fillMaxSize())
		}
	}
}
