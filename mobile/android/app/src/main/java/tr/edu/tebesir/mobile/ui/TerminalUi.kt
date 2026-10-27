package tr.edu.tebesir.mobile.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Fullscreen
import androidx.compose.material.icons.filled.LinkOff
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Terminal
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
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlin.math.min
import kotlin.math.roundToInt
import tr.edu.tebesir.mobile.AppViewModel
import tr.edu.tebesir.mobile.remote.TermCell
import tr.edu.tebesir.mobile.remote.TerminalSession
import tr.edu.tebesir.mobile.remote.TerminalSnapshot

private enum class TermPhase { Idle, Starting, Connecting, Connected, Ended, Error }

private val ansi = arrayOf(
	Color(0xFF1B302B), Color(0xFFB74747), Color(0xFF3F9A64), Color(0xFFB48A2E),
	Color(0xFF3C6E9A), Color(0xFF96619C), Color(0xFF35848C), Color(0xFFD7D7CF),
	Color(0xFF60756E), Color(0xFFEF7770), Color(0xFF6DCC8E), Color(0xFFFAC053),
	Color(0xFF6EA6D9), Color(0xFFC18CCB), Color(0xFF62C0C8), Color(0xFFF7F7EF)
)

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun NativeTerminal(
	vm: AppViewModel,
	deviceId: String,
	deviceName: String,
	online: Boolean,
	hasPty: Boolean,
	canTerminal: Boolean,
	autoStart: Boolean = false
) {
	val palette = tebesirColors()
	val configuration = LocalConfiguration.current
	val gridCols = ((configuration.screenWidthDp - 40) / 8).coerceIn(20, 200)
	val gridRows = ((configuration.screenHeightDp * 0.62f) / 16).toInt().coerceIn(10, 120)
	val terminalHeight = maxOf(256f, configuration.screenHeightDp * 0.65f).dp

	var phase by remember { mutableStateOf(TermPhase.Idle) }
	var status by remember { mutableStateOf<String?>(null) }
	var session by remember { mutableStateOf<TerminalSession?>(null) }
	var snapshot by remember { mutableStateOf<TerminalSnapshot?>(null) }
	var tick by remember { mutableIntStateOf(0) }
	var typed by remember { mutableStateOf("") }
	var scroll by remember { mutableIntStateOf(0) }
	var fullscreen by remember { mutableStateOf(false) }
	var autoStarted by remember { mutableStateOf(false) }
	val focus = remember { FocusRequester() }
	val keyboard = LocalSoftwareKeyboardController.current

	fun refreshSnapshot() {
		val s = session ?: return
		snapshot = s.snapshot(scroll)
	}

	fun start() {
		if (!online || !hasPty || !canTerminal) return
		session?.close()
		session = null
		snapshot = null
		scroll = 0
		typed = ""
		phase = TermPhase.Starting
		status = null
		vm.remoteTicket(
			deviceId = deviceId,
			terminal = true,
			cols = gridCols,
			rows = gridRows,
			onReady = { ticket ->
				val s = TerminalSession(
					androidTunnelUrl(ticket.url),
					gridCols,
					gridRows,
					object : TerminalSession.Listener {
						override fun onState(state: TerminalSession.State, message: String?) {
							when (state) {
								TerminalSession.State.Connecting -> phase = TermPhase.Connecting
								TerminalSession.State.Connected -> {
									phase = TermPhase.Connected
									status = null
								}
								TerminalSession.State.Ended -> {
									phase = TermPhase.Ended
									status = message
								}
								TerminalSession.State.Error -> {
									phase = TermPhase.Error
									status = message
								}
							}
						}

						override fun onScreen() {
							tick++
							snapshot = session?.snapshot(scroll)
						}
					}
				)
				session = s
				snapshot = s.snapshot(0)
				s.connect()
			},
			onError = { message ->
				phase = TermPhase.Error
				status = message
			}
		)
	}

	fun stop() {
		session?.close()
		session = null
		phase = TermPhase.Ended
		status = "Oturum kapandı"
	}

	fun sendText(text: String) {
		val s = session ?: return
		scroll = 0
		s.sendText(text)
	}

	DisposableEffect(Unit) {
		onDispose {
			session?.close()
			session = null
		}
	}

	LaunchedEffect(autoStart, online, hasPty, canTerminal) {
		if (autoStart && !autoStarted && online && hasPty && canTerminal) {
			autoStarted = true
			start()
		}
	}

	val active = phase == TermPhase.Starting || phase == TermPhase.Connecting || phase == TermPhase.Connected

	Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
		if (!canTerminal) {
			WebAlert("Terminali yalnızca süper yöneticiler açabilir.", palette.error, Icons.Filled.Terminal)
			return@Column
		}
		if (!hasPty) {
			WebAlert("Bu tahtanın ajanı terminali desteklemiyor. Ajanı güncelleyin.", palette.warning, Icons.Filled.Terminal)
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
				Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
					if (phase == TermPhase.Connecting || phase == TermPhase.Starting) {
						CircularProgressIndicator(Modifier.size(12.dp), strokeWidth = 1.5.dp)
					} else {
						val color = when (phase) {
							TermPhase.Connected -> palette.success
							TermPhase.Error -> palette.error
							else -> palette.baseContent.copy(alpha = 0.55f)
						}
						Box(Modifier.size(8.dp).background(color, androidx.compose.foundation.shape.CircleShape))
					}
					Text(
						when (phase) {
							TermPhase.Connected -> "Bağlı"
							TermPhase.Connecting, TermPhase.Starting -> "Bağlanıyor…"
							TermPhase.Error -> "Bağlantı kurulamadı"
							TermPhase.Ended -> status ?: "Kabuk kapandı."
							TermPhase.Idle -> "Bağlı değil"
						},
						fontSize = 13.sp,
						color = palette.baseContent,
						maxLines = 1
					)
				}
				WebBadge("root kabuğu", palette.warning)
				if (active) {
					WebButton("Tam ekran", Icons.Filled.Fullscreen, onClick = { fullscreen = true })
					WebButton("Bağlantıyı kes", Icons.Filled.LinkOff, onClick = { stop() })
				} else {
					WebButton(
						if (phase == TermPhase.Ended) "Yeniden bağlan" else "Terminali aç",
						Icons.Filled.Terminal,
						tone = WebTone.Primary,
						enabled = online,
						onClick = { start() }
					)
				}
			}
		}

		if (phase == TermPhase.Error) {
			WebAlert(status ?: "Terminal açılamadı.", palette.error, Icons.Filled.LinkOff)
		}

		Box(
			Modifier
				.fillMaxWidth()
				.clip(RoundedCornerShape(8.dp))
				.background(palette.neutral)
				.border(1.dp, palette.base300, RoundedCornerShape(8.dp))
				.padding(8.dp)
		) {
			if (snapshot != null) {
				TerminalSurface(
					snapshot = snapshot!!,
					tick = tick,
					modifier = Modifier.fillMaxWidth().height(terminalHeight),
					onScroll = { delta ->
						val max = snapshot?.scrollback ?: 0
						val next = (scroll + delta).coerceIn(0, max)
						if (next != scroll) {
							scroll = next
							refreshSnapshot()
						}
					},
					onTap = {
						focus.requestFocus()
						keyboard?.show()
					}
				)
			} else {
				Box(
					Modifier.fillMaxWidth().height(terminalHeight),
					contentAlignment = Alignment.Center
				) {
					Text(
						if (phase == TermPhase.Idle) {
							if (online) "Tahtada SSH gibi bir root kabuğu açar. Öğretmene bildirim gösterilmez."
							else "Tahta çevrimdışı. Tahta açılıp ağa bağlandığında yeniden deneyin."
						} else "Bağlanıyor…",
						fontSize = 13.sp,
						color = Color(0xFFE9E8DF).copy(alpha = 0.8f),
						textAlign = androidx.compose.ui.text.style.TextAlign.Center,
						modifier = Modifier.padding(20.dp)
					)
				}
			}
			if (scroll > 0) {
				TextButton(
					onClick = {
						scroll = 0
						refreshSnapshot()
					},
					modifier = Modifier.align(Alignment.TopEnd)
				) {
					Text("En alta dön", fontSize = 11.sp, color = Color(0xFFE9E8DF))
				}
			}
		}

		WebNotice("Yalnızca süper yöneticiler. Her oturum denetim kaydına yazılır (tahta ${deviceId.take(8)}…).")

		BasicTextField(
			value = typed,
			onValueChange = { new ->
				val old = typed
				if (new.startsWith(old) && new.length > old.length) {
					sendText(new.substring(old.length))
					typed = if (new.length > 80) "" else new
				} else if (old.startsWith(new) && new.length < old.length) {
					repeat(old.length - new.length) { sendText("\u007f") }
					typed = new
				} else {
					typed = new
				}
			},
			modifier = Modifier.size(1.dp).focusRequester(focus),
			textStyle = TextStyle(color = Color.Transparent),
			keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
			keyboardActions = KeyboardActions(onSend = {
				sendText("\r")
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
					snapshot?.let {
						TerminalSurface(
							snapshot = it,
							tick = tick,
							modifier = Modifier.fillMaxSize(),
							onScroll = { delta ->
								val max = snapshot?.scrollback ?: 0
								val next = (scroll + delta).coerceIn(0, max)
								if (next != scroll) {
									scroll = next
									refreshSnapshot()
								}
							},
							onTap = {
								focus.requestFocus()
								keyboard?.show()
							}
						)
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

@Composable
private fun TerminalSurface(
	snapshot: TerminalSnapshot,
	tick: Int,
	modifier: Modifier,
	onScroll: (Int) -> Unit,
	onTap: () -> Unit
) {
	val bg = Color(0xFF1B302B)
	BoxWithConstraints(
		modifier
			.clip(RoundedCornerShape(4.dp))
			.background(bg)
			.pointerInput(snapshot.cols, snapshot.rows) {
				detectVerticalDragGestures { _, dragAmount ->
					onScroll((dragAmount / 18f).roundToInt())
				}
			}
			.pointerInput(Unit) { detectTapGestures { onTap() } }
	) {
		val density = LocalDensity.current
		val cellWidthDp = maxWidth / snapshot.cols.toFloat()
		val cellHeightDp = maxHeight / snapshot.rows.toFloat()
		val fontSize = with(density) {
			min(cellWidthDp.toPx() / 0.62f, cellHeightDp.toPx() * 0.94f).toSp()
		}
		val measurer = rememberTextMeasurer()
		val defaultFg = Color(0xFFE9E8DF)
		Canvas(Modifier.fillMaxSize()) {
			val cellW = size.width / snapshot.cols
			val cellH = size.height / snapshot.rows
			for (row in 0 until snapshot.rows) {
				val line = snapshot.lines.getOrNull(row) ?: emptyList()
				var x = 0
				while (x < snapshot.cols) {
					val cell = line.getOrNull(x) ?: TermCell()
					val key = styleKey(cell)
					var end = x + 1
					while (end < snapshot.cols && styleKey(line.getOrNull(end) ?: TermCell()) == key) end++
					val run = buildString { for (i in x until end) append(line.getOrNull(i)?.char ?: " ") }
					val (fgColor, bgColor, weight, underline, cursor) = termStyle(cell, bg, defaultFg)
					if (bgColor != bg) drawRect(bgColor, Offset(x * cellW, row * cellH), Size((end - x) * cellW, cellH))
					if (cursor) drawRect(Color(0xFF74CCA9).copy(alpha = 0.28f), Offset(x * cellW, row * cellH), Size(cellW, cellH))
					val style = TextStyle(color = fgColor, fontFamily = FontFamily.Monospace, fontSize = fontSize, fontWeight = weight)
					drawText(
						textMeasurer = measurer,
						text = run,
						topLeft = Offset(x * cellW, row * cellH),
						style = style,
						overflow = TextOverflow.Clip
					)
					if (underline) {
						drawLine(
							fgColor,
							Offset(x * cellW, (row + 1) * cellH - 1f),
							Offset(end * cellW, (row + 1) * cellH - 1f),
							1f
						)
					}
					if (cursor) {
						drawRect(
							Color(0xFF74CCA9),
							Offset(x * cellW, row * cellH),
							Size(cellW, cellH),
							style = Stroke(width = 1.4.dp.toPx())
						)
					}
					x = end
				}
			}
			if (tick < 0) drawRect(Color.Transparent)
		}
	}
}

private fun styleKey(cell: TermCell): Int =
	(cell.fg * 31 + cell.bg * 17 + (if (cell.bold) 1 else 0) * 7 + (if (cell.underline) 2 else 0) * 13 + (if (cell.inverse) 4 else 0) * 19 + (if (cell.cursor) 8 else 0) * 23)

private data class TermStyle(
	val fg: Color,
	val bg: Color,
	val bold: FontWeight,
	val underline: Boolean,
	val cursor: Boolean
)

private fun termStyle(cell: TermCell, bgDefault: Color, fgDefault: Color): TermStyle {
	var fg = colorOf(cell.fg, fgDefault)
	var bg = colorOf(cell.bg, bgDefault)
	if (cell.inverse) {
		val tmp = fg
		fg = if (bg == bgDefault) fgDefault else bg
		bg = if (tmp == fgDefault) bgDefault else tmp
	}
	return TermStyle(
		fg = fg,
		bg = bg,
		bold = if (cell.bold) FontWeight.Bold else FontWeight.Normal,
		underline = cell.underline,
		cursor = cell.cursor
	)
}

private fun colorOf(value: Int, default: Color): Color = when {
	value < 0 -> default
	value < 16 -> ansi[value]
	value < 232 -> {
		val n = value - 16
		val r = if (n / 36 == 0) 0 else 55 + (n / 36) * 40
		val g = if ((n / 6) % 6 == 0) 0 else 55 + ((n / 6) % 6) * 40
		val b = if (n % 6 == 0) 0 else 55 + (n % 6) * 40
		Color(r, g, b)
	}
	value < 256 -> {
		val v = 8 + (value - 232) * 10
		Color(v, v, v)
	}
	else -> Color((value shr 16) and 0xFF, (value shr 8) and 0xFF, value and 0xFF)
}
