package tr.edu.tebesir.mobile.ui

import android.graphics.Paint
import android.graphics.Typeface
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Block
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Fullscreen
import androidx.compose.material.icons.filled.LinkOff
import androidx.compose.material.icons.filled.Terminal
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.ceil
import kotlin.math.min
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import tr.edu.tebesir.mobile.AppViewModel
import tr.edu.tebesir.mobile.remote.RemoteKey
import tr.edu.tebesir.mobile.remote.TermCell
import tr.edu.tebesir.mobile.remote.TerminalClient
import tr.edu.tebesir.mobile.remote.TerminalSnapshot
import tr.edu.tebesir.mobile.remote.TunnelEnd

private const val DEFAULT_FG = 0xFFE9E8DF.toInt()
private const val DEFAULT_BG = 0xFF1B302B.toInt()
private const val CURSOR = 0x7374CCA9

private val ANSI = longArrayOf(
	0xFF1B302B, 0xFFB74747, 0xFF3F9A64, 0xFFB48A2E, 0xFF3C6E9A, 0xFF96619C, 0xFF35848C, 0xFFD7D7CF,
	0xFF60756E, 0xFFEF7770, 0xFF6DCC8E, 0xFFFAC053, 0xFF6EA6D9, 0xFFC18CCB, 0xFF62C0C8, 0xFFF7F7EF
)

/** The grid is laid out in cells of this font. */
private class TermFont(size: Float) {
	val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
		typeface = Typeface.MONOSPACE
		textSize = size
	}
	val width = paint.measureText("M")
	private val metrics = paint.fontMetrics
	val height = ceil(metrics.descent - metrics.ascent)
	val baseline = -metrics.ascent

	fun grid(size: IntSize): Pair<Int, Int> =
		(size.width / width).toInt().coerceIn(20, 200) to (size.height / height).toInt().coerceIn(10, 120)
}

/** Fetches the tunnel ticket and follows one [TerminalClient]. */
private class TerminalController(private val vm: AppViewModel, private val deviceId: String, private val scope: CoroutineScope) : KeyTarget {
	var phase by mutableStateOf(RemotePhase.Idle)
		private set
	var status by mutableStateOf<String?>(null)
		private set

	/** Kept after the end, so the last output can still be read. */
	var snapshot by mutableStateOf<TerminalSnapshot?>(null)
		private set

	private var client: TerminalClient? = null
	private var grid = 80 to 24

	/** Counts sessions: a ticket or event of an earlier one is ignored. */
	private var run = 0

	fun start() {
		close()
		val current = run
		phase = RemotePhase.Starting
		status = null
		snapshot = null
		scope.launch {
			val ticket = vm.remoteTicket(deviceId, terminal = true, cols = grid.first, rows = grid.second)
			// The page was left, or the session stopped, while the ticket was on its way.
			if (current != run) return@launch
			if (ticket == null || ticket.url.isEmpty()) {
				phase = RemotePhase.Error
				status = vm.error ?: "Terminal açılamadı."
				vm.clearError()
				return@launch
			}
			phase = RemotePhase.Connecting
			client = TerminalClient(grid.first, grid.second) { if (run == current) handle(it) }.also { it.connect(ticket.url) }
		}
	}

	fun stop() {
		if (!phase.isLive) return
		close()
		phase = RemotePhase.Ended
		status = TunnelEnd.user.text
	}

	private fun close() {
		run += 1
		client?.close()
		client = null
	}

	fun fit(size: Pair<Int, Int>) {
		grid = size
		client?.resize(size.first, size.second)
	}

	fun scroll(lines: Int) {
		client?.scroll(lines)
	}

	fun jumpToBottom() {
		client?.scrollToBottom()
	}

	override fun type(text: String) {
		client?.send(text)
	}

	override fun key(key: RemoteKey) {
		client?.press(key)
	}

	override fun control(codePoint: Int) {
		client?.control(codePoint)
	}

	override val paste: (String) -> Unit = { client?.paste(it) }

	private fun handle(event: TerminalClient.Event) {
		when (event) {
			TerminalClient.Event.Connected -> {
				phase = RemotePhase.Connected
				status = null
			}
			is TerminalClient.Event.Screen -> snapshot = event.snapshot
			is TerminalClient.Event.Ended -> {
				close()
				phase = if (event.end.failed) RemotePhase.Error else RemotePhase.Ended
				status = event.end.text
			}
		}
	}
}

@Composable
fun NativeTerminal(
	vm: AppViewModel,
	deviceId: String,
	deviceName: String,
	online: Boolean,
	hasPty: Boolean,
	canTerminal: Boolean,
	autoStart: Boolean
) {
	val p = tebesirColors()
	if (!canTerminal) return WebAlert("Terminali yalnızca süper yöneticiler açabilir.", p.error, Icons.Filled.Block)
	if (!hasPty) return WebAlert("Bu tahtanın ajanı terminali desteklemiyor. Ajanı güncelleyin.", p.warning, Icons.Filled.Terminal)

	val scope = rememberCoroutineScope()
	val session = remember(deviceId) { TerminalController(vm, deviceId, scope) }
	val keys = remember { KeyInputState() }
	val fullKeys = remember { KeyInputState() }
	var fullscreen by remember { mutableStateOf(false) }
	var autoStarted by rememberSaveable { mutableStateOf(false) }
	val phase = session.phase

	LaunchedEffect(Unit) {
		if (autoStart && !autoStarted && online) session.start()
		autoStarted = true
	}
	LaunchedEffect(phase.isLive) { if (!phase.isLive) keys.hide() }
	DisposableEffect(session) { onDispose { session.stop() } }

	WebPanel {
		Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
			WebActions {
				RemoteStatus(phase, session.status, "Kabuk kapandı.")
				Box(Modifier.heightIn(min = 32.dp), contentAlignment = Alignment.Center) { WebBadge("root kabuğu", tone = p.warning) }
				if (phase.isLive) {
					WebButton("Tam ekran", Icons.Filled.Fullscreen) {
						keys.hide()
						fullscreen = true
					}
					WebButton("Bağlantıyı kes", Icons.Filled.LinkOff) { session.stop() }
				} else {
					WebButton(
						if (phase == RemotePhase.Ended) "Yeniden bağlan" else "Terminali aç",
						Icons.Filled.Terminal,
						tone = WebTone.Primary,
						enabled = online
					) { session.start() }
				}
			}
		}
	}
	if (phase == RemotePhase.Error) WebAlert(session.status ?: "Terminal açılamadı.", p.error, Icons.Filled.LinkOff)

	val shape = RoundedCornerShape(8.dp)
	val screen = LocalConfiguration.current.screenHeightDp.dp
	val keyboard = with(LocalDensity.current) { WindowInsets.ime.getBottom(this).toDp() }
	// With the keyboard open, the key row and the whole terminal still fit between the top bar and the keyboard.
	val height = if (keyboard > 0.dp) (screen - keyboard - 130.dp).coerceIn(140.dp, screen * 0.6f) else (screen * 0.6f).coerceAtLeast(256.dp)
	KeyboardArea {
		if (phase == RemotePhase.Connected) KeyRow(keys, session)
		Box(
			Modifier.fillMaxWidth().height(height).clip(shape).background(Color(DEFAULT_BG)).border(1.dp, p.base300, shape).padding(8.dp),
			contentAlignment = Alignment.Center
		) {
			// The full-screen copy sets the size while it is open.
			TerminalSurface(session, keys, fit = !fullscreen)
			if (session.snapshot == null) {
				Text(
					when {
						phase.isLive -> "Bağlanıyor…"
						online -> "Tahtada SSH gibi bir root kabuğu açar. Öğretmene bildirim gösterilmez."
						else -> "Tahta çevrimdışı. Tahta açılıp ağa bağlandığında yeniden deneyin."
					},
					fontSize = 13.sp,
					textAlign = TextAlign.Center,
					color = Color(DEFAULT_FG).copy(alpha = 0.8f)
				)
			}
		}
	}
	WebNotice("Yalnızca süper yöneticiler. Her oturum denetim kaydına yazılır (tahta ${deviceId.take(8)}…).")

	if (fullscreen) {
		Fullscreen(Color(DEFAULT_BG), { fullscreen = false }) {
			Row(Modifier.fillMaxWidth().padding(start = 8.dp), verticalAlignment = Alignment.CenterVertically) {
				Text(
					if (phase.isLive) deviceName else session.status ?: "Oturum kapandı",
					fontSize = 13.sp,
					color = Color(DEFAULT_FG),
					maxLines = 1,
					overflow = TextOverflow.Ellipsis,
					modifier = Modifier.weight(1f)
				)
				IconButton({ fullscreen = false }) {
					Icon(Icons.Filled.Close, contentDescription = "Tam ekrandan çık", tint = Color.White)
				}
			}
			Box(Modifier.weight(1f).fillMaxWidth().padding(4.dp)) { TerminalSurface(session, fullKeys, fit = true) }
			if (phase.isLive) KeyRow(fullKeys, session, Modifier.fillMaxWidth().background(p.base100).padding(4.dp))
		}
	}
}

@Composable
private fun TerminalSurface(session: TerminalController, keys: KeyInputState, fit: Boolean) {
	val p = tebesirColors()
	val density = LocalDensity.current
	val font = remember(density) { TermFont(with(density) { 12.5.sp.toPx() }) }
	var size by remember { mutableStateOf(IntSize.Zero) }
	var dragged by remember { mutableFloatStateOf(0f) }
	LaunchedEffect(size, fit, font) {
		if (!fit || size == IntSize.Zero) return@LaunchedEffect
		// The keyboard slides in over many frames; the shell only needs the final size.
		if (session.phase.isLive) delay(200)
		session.fit(font.grid(size))
	}

	val snapshot = session.snapshot
	Box(Modifier.fillMaxSize().onSizeChanged { size = it }) {
		KeyInput(keys, session, Modifier.size(1.dp))
		if (snapshot == null) return@Box
		Canvas(
			Modifier
				.fillMaxSize()
				.clipToBounds()
				.draggable(
					rememberDraggableState { delta ->
						// Pulling the text down shows older lines.
						dragged += delta
						val lines = (dragged / font.height).toInt()
						if (lines != 0) {
							session.scroll(lines)
							dragged -= lines * font.height
						}
					},
					Orientation.Vertical,
					onDragStopped = { dragged = 0f }
				)
				.pointerInput(Unit) { detectTapGestures { if (session.phase.isLive) keys.show() } }
				.semantics {
					contentDescription = "Terminal"
					stateDescription = snapshot.lines
						.map { line -> line.joinToString("") { it.text }.trim() }
						.filter { it.isNotEmpty() }
						.joinToString("\n")
				}
		) { drawTerminal(drawContext.canvas.nativeCanvas, snapshot, font) }
		if (snapshot.offset > 0) {
			Box(Modifier.align(Alignment.BottomEnd)) {
				WebButton("En alta dön", tone = WebTone.Primary) { session.jumpToBottom() }
			}
		}
	}
}

private fun drawTerminal(canvas: android.graphics.Canvas, snapshot: TerminalSnapshot, font: TermFont) {
	val paint = font.paint
	val fill = Paint()
	fun box(from: Int, to: Int, row: Int, color: Int) {
		fill.color = color
		canvas.drawRect(from * font.width, row * font.height, to * font.width, (row + 1) * font.height, fill)
	}
	// Characters from another font may be wider, so each is placed on its own.
	fun plain(cell: TermCell) = cell.text.all { it.code < 0x250 }

	snapshot.lines.forEachIndexed { row, line ->
		val count = minOf(line.size, snapshot.cols)
		var x = 0
		while (x < count) {
			val first = line[x]
			var end = x + 1
			if (plain(first)) while (end < count && plain(line[end]) && line[end].sameStyle(first)) end += 1
			var fg = colorOf(first.fg) ?: DEFAULT_FG
			var bg = colorOf(first.bg) ?: DEFAULT_BG
			if (first.inverse) fg = bg.also { bg = fg }
			if (bg != DEFAULT_BG) box(x, end, row, bg)
			val text = buildString { for (i in x until end) append(line[i].text) }
			if (first.underline || text.isNotBlank()) {
				paint.color = fg
				paint.isFakeBoldText = first.bold
				paint.isUnderlineText = first.underline
				canvas.drawText(text, x * font.width, row * font.height + font.baseline, paint)
			}
			x = end
		}
	}
	snapshot.cursor?.let { (x, y) -> box(x, x + 1, y, CURSOR) }
}

private fun colorOf(value: Int): Int? = when (value) {
	in Int.MIN_VALUE..-1 -> null
	in 0..15 -> ANSI[value].toInt()
	in 16..231 -> {
		fun level(n: Int) = if (n == 0) 0 else 55 + n * 40
		val n = value - 16
		android.graphics.Color.rgb(level(n / 36), level(n / 6 % 6), level(n % 6))
	}
	in 232..255 -> (8 + (value - 232) * 10).let { android.graphics.Color.rgb(it, it, it) }
	else -> 0xFF shl 24 or (value and 0xFFFFFF)
}
