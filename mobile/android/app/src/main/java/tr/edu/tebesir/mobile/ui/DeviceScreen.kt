package tr.edu.tebesir.mobile.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Message
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.automirrored.filled.VolumeUp
import androidx.compose.material.icons.filled.AttachFile
import androidx.compose.material.icons.filled.Block
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Dashboard
import androidx.compose.material.icons.filled.DesktopWindows
import androidx.compose.material.icons.filled.DoNotTouch
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.FrontHand
import androidx.compose.material.icons.filled.Groups
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Inventory2
import androidx.compose.material.icons.filled.LightMode
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.LockOpen
import androidx.compose.material.icons.filled.MeetingRoom
import androidx.compose.material.icons.filled.Monitor
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.PhotoCamera
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.PowerSettingsNew
import androidx.compose.material.icons.filled.RestartAlt
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Terminal
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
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
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.time.Instant
import java.util.Locale
import kotlin.math.max
import kotlin.math.min
import kotlinx.coroutines.launch
import kotlinx.serialization.json.add
import tr.edu.tebesir.mobile.AppViewModel
import tr.edu.tebesir.mobile.LiveScreen
import tr.edu.tebesir.mobile.data.ApiException
import tr.edu.tebesir.mobile.data.CommandRow
import tr.edu.tebesir.mobile.data.DeviceDetail
import tr.edu.tebesir.mobile.data.DeviceFull
import tr.edu.tebesir.mobile.data.MetricPoint
import tr.edu.tebesir.mobile.data.jsonOf

private enum class DeviceDialog { Rename, Move, Groups, Notes, Revoke }

/** [initialTab] "remote" or "terminal" also starts that session. */
@Composable
fun DeviceScreen(vm: AppViewModel, deviceId: String, initialTab: String? = null, onOpenJob: (String) -> Unit) {
	val p = tebesirColors()
	var range by rememberSaveable { mutableStateOf("6h") }
	var selectedTab by rememberSaveable { mutableStateOf(initialTab ?: "overview") }
	var draft by remember { mutableStateOf<CommandDraft?>(null) }
	var result by remember { mutableStateOf<CommandRow?>(null) }
	var dialog by remember { mutableStateOf<DeviceDialog?>(null) }

	LaunchedEffect(deviceId, range) { vm.loadDevice(deviceId, range) }
	LiveEffect(vm, LiveScreen.Device)

	// Another board may still be loaded from the previous page.
	val detail = vm.deviceDetail?.takeIf { it.device.id == deviceId }
	val device = detail?.device

	WebPage(onRefresh = { vm.loadDevice(deviceId, range) }) {
		if (detail == null || device == null) {
			LoadingOrError(vm.loading, "Tahta yüklenemedi.") { vm.loadDevice(deviceId, range) }
			return@WebPage
		}
		Breadcrumb(device)
		DeviceHeader(device, detail) { dialog = DeviceDialog.Rename }
		device.revokedAt?.let { WebAlert("Kayıt ${dateTime(it)} tarihinde iptal edildi.", p.error, Icons.Filled.Block) }
		WebStatusStrip(statusCells(device, detail, p))

		val tabs = buildList {
			add(WebTabItem("overview", "Genel bakış", Icons.Filled.Dashboard))
			add(WebTabItem("software", "Yazılım", Icons.Filled.Inventory2))
			add(WebTabItem("commands", "Komutlar", Icons.Filled.History))
			add(WebTabItem("events", "Olaylar", Icons.Filled.Notifications))
			if (detail.can.remote && "vnc" in device.capabilities) add(WebTabItem("remote", "Uzak masaüstü", Icons.Filled.DesktopWindows))
			if (detail.can.terminal && "pty" in device.capabilities) add(WebTabItem("terminal", "Terminal", Icons.Filled.Terminal))
			if (detail.can.manage) add(WebTabItem("admin", "Yönetim", Icons.Filled.Settings))
		}
		WebTabBar(tabs, selectedTab) { selectedTab = it }

		when (selectedTab) {
			"software" -> SoftwareTab(vm, detail) { draft = CommandDraft("apt_upgrade") }
			"commands" -> CommandsTab(vm, detail, { draft = CommandDraft() }, { result = it }, onOpenJob)
			"events" -> EventsTab(detail)
			"remote" -> NativeRemoteDesktop(
				vm = vm,
				deviceId = deviceId,
				deviceName = device.name,
				online = device.online,
				hasVnc = "vnc" in device.capabilities,
				canRemote = detail.can.remote,
				displayServer = device.displayServer,
				autoStart = initialTab == "remote"
			)
			"terminal" -> NativeTerminal(
				vm = vm,
				deviceId = deviceId,
				deviceName = device.name,
				online = device.online,
				hasPty = "pty" in device.capabilities,
				canTerminal = detail.can.terminal,
				autoStart = initialTab == "terminal"
			)
			"admin" -> if (detail.can.manage) AdminTab(vm, detail) { dialog = it }
			else -> OverviewTab(vm, detail, range, { range = it }) { draft = it }
		}
	}

	draft?.let { CommandDialog(vm, listOf(deviceId), it, onDismiss = { draft = null }) }
	result?.let { CommandResultDialog(vm, deviceId, it) { result = null } }
	if (detail != null) dialog?.let { DeviceDialogs(vm, detail, it) { dialog = null } }
}

@Composable
private fun DeviceDialogs(vm: AppViewModel, detail: DeviceDetail, dialog: DeviceDialog, close: () -> Unit) {
	val device = detail.device
	when (dialog) {
		DeviceDialog.Rename -> {
			var name by remember { mutableStateOf(device.name) }
			FormDialog("Yeniden adlandır", close, saveEnabled = name.isNotBlank(), onSave = {
				vm.deviceAction(device.id, jsonOf("action" to "rename", "name" to name), "Tahtanın adı kaydedildi", close)
			}) { FormText("Tahta adı", name, { name = it }) }
		}
		DeviceDialog.Move -> {
			var room by remember { mutableStateOf(device.roomId.orEmpty()) }
			FormDialog("Sınıf değiştir", close, onSave = {
				vm.deviceAction(device.id, jsonOf("action" to "move", "roomId" to room), "Tahtanın sınıfı güncellendi", close)
			}) {
				WebLabeledSelect(
					"Sınıf",
					listOf("" to "Sınıf atanmamış") + detail.options.rooms.map { it.id to roomPlace(it.block, it.floor, it.name) },
					room,
					{ room = it }
				)
				WebNotice("Tahtayı fiziksel olarak taşıdıysanız burada da güncelleyin.")
			}
		}
		DeviceDialog.Groups -> {
			var groups by remember { mutableStateOf(detail.groups.map { it.id }) }
			val options = detail.options.groups
			FormDialog("Grup üyelikleri", close, saveEnabled = options.isNotEmpty(), onSave = {
				vm.deviceAction(device.id, jsonOf("action" to "groups", "groupIds" to groups), "Grup üyelikleri kaydedildi", close)
			}) {
				if (options.isEmpty()) WebNotice("Bu okul için tanımlı grup yok.")
				FormMultiChoice(options.map { it.id to it.name }, groups) { groups = groups.toggled(it) }
				WebNotice("Gruplar toplu işlerde ve güç planlarında kullanılır.")
			}
		}
		DeviceDialog.Notes -> {
			var notes by remember { mutableStateOf(device.notes.orEmpty()) }
			FormDialog("Notlar", close, onSave = {
				vm.deviceAction(device.id, jsonOf("action" to "notes", "notes" to notes), "Notlar kaydedildi", close)
			}) { FormText("BT notları (yalnızca konsolda görünür)", notes, { notes = it }, lines = 4) }
		}
		DeviceDialog.Revoke -> {
			var confirm by remember { mutableStateOf("") }
			FormDialog(
				"${device.name} kaydı iptal edilsin mi?",
				close,
				saveLabel = "Kaydı iptal et",
				saveEnabled = confirm.isNotBlank(),
				destructive = true,
				onSave = {
					vm.deviceAction(device.id, jsonOf("action" to "revoke", "confirm" to confirm), "Tahtanın kaydı iptal edildi", close)
				}
			) {
				WebNotice("• Ajanın bağlantısı hemen kesilir ve tekrar bağlanamaz.")
				WebNotice("• Kuyruktaki komutlar iptal edilir.")
				WebNotice("• Geçmiş kayıtlar (komutlar, olaylar) saklanır.")
				FormText("Onaylamak için tahtanın adını yazın: ${device.name}", confirm, { confirm = it }, mono = true)
			}
		}
	}
}

// ---------------------------------------------------------------------------
// Page chrome
// ---------------------------------------------------------------------------

fun roomPlace(block: String?, floor: Int?, name: String?): String =
	listOfNotNull(block, floor?.let { "Kat $it" }, name).filter { it.isNotBlank() }.joinToString(" · ")

private fun place(device: DeviceFull): String =
	roomPlace(device.block, device.floor, device.roomName).ifBlank { "Sınıf atanmamış" }

@Composable
private fun Breadcrumb(device: DeviceFull) {
	val p = tebesirColors()
	val muted = p.baseContent.copy(alpha = 0.7f)
	Row(
		Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
		verticalAlignment = Alignment.CenterVertically,
		horizontalArrangement = Arrangement.spacedBy(6.dp)
	) {
		Icon(Icons.Filled.Monitor, contentDescription = null, tint = muted, modifier = Modifier.size(16.dp))
		listOf("Tahtalar", device.schoolName, place(device), device.name).forEachIndexed { index, text ->
			if (index > 0) Icon(Icons.Filled.ChevronRight, contentDescription = null, tint = p.baseContent.copy(alpha = 0.4f), modifier = Modifier.size(14.dp))
			Text(text, fontSize = 13.sp, color = if (index == 3) p.baseContent else muted, maxLines = 1)
		}
	}
}

@Composable
private fun DeviceHeader(device: DeviceFull, detail: DeviceDetail, onRename: () -> Unit) {
	val p = tebesirColors()
	Column {
		Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
			Text(
				device.name,
				fontSize = 20.sp,
				fontWeight = FontWeight.SemiBold,
				color = p.baseContent,
				maxLines = 1,
				overflow = TextOverflow.Ellipsis,
				modifier = Modifier.weight(1f, fill = false)
			)
			if (detail.can.manage) WebIconButton(Icons.Filled.Edit, "Yeniden adlandır", onClick = onRename)
		}
		Text("${place(device)} · ${device.schoolName}", fontSize = 14.sp, color = p.baseContent.copy(alpha = 0.7f), modifier = Modifier.padding(bottom = 8.dp))
		HorizontalDivider(color = p.base300)
	}
}

private fun statusCells(device: DeviceFull, detail: DeviceDetail, p: TebesirPalette) = listOf(
	WebStatusCell(
		"Durum",
		if (device.online) "Çevrimiçi" else "Çevrimdışı",
		tint = if (device.online) p.success else p.error,
		dot = true
	),
	WebStatusCell("Son görülme", relativeTime(device.lastSeenAt), mono = true),
	WebStatusCell("Oturumdaki öğretmen", device.telemetry?.activeUser?.takeIf { device.online } ?: "Oturum yok", mono = true),
	WebStatusCell("Açık uyarı", "${detail.counts.openAlerts}", large = true),
	WebStatusCell("Bekleyen komut", "${detail.counts.pendingCommands}", large = true),
	WebStatusCell("Güncelleme bekleyen", "${device.upgradableCount}", large = true)
)

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

private fun fixed(value: Double, decimals: Int): String = "%.${decimals}f".format(tr, value)

private fun percent(used: Double?, total: Double?): Double? =
	if (used == null || total == null || total <= 0) null else (used / total * 100).coerceIn(0.0, 100.0)

private fun gigabytes(used: Double?, total: Double?, decimals: Int): String? =
	if (used == null || total == null) null else "${fixed(used, decimals)} / ${fixed(total, decimals)} GB"

@Composable
private fun OverviewTab(
	vm: AppViewModel,
	detail: DeviceDetail,
	range: String,
	onRange: (String) -> Unit,
	onCommand: (CommandDraft) -> Unit
) {
	val p = tebesirColors()
	val device = detail.device
	val t = device.telemetry
	val mem = percent(t?.memUsedMb, t?.memTotalMb) ?: t?.memPct
	val disk = percent(t?.diskUsedGb, t?.diskTotalGb) ?: t?.diskPct
	WebPanel {
		EqualGrid({ if (it >= 680.dp) 4 else 2 }, Modifier.clipToBounds()) {
			val cell = Modifier.cellBorder(p.base300)
			Box(cell) { WebGauge("CPU", t?.cpuPct, detail = t?.load1?.let { "load ${fixed(it, 2)}" }, high = (t?.cpuPct ?: 0.0) > 90) }
			Box(cell) {
				WebGauge("Bellek", mem, detail = gigabytes(t?.memUsedMb?.div(1024), t?.memTotalMb?.div(1024), 1), high = (mem ?: 0.0) > 90)
			}
			Box(cell) { WebGauge("Disk", disk, detail = gigabytes(t?.diskUsedGb, t?.diskTotalGb, 0), high = (disk ?: 0.0) > 90) }
			Box(cell) { WebGauge("Sıcaklık", t?.tempC, unit = "°C", high = (t?.tempC ?: 0.0) > 80) }
		}
	}
	if (!device.online) WebNotice("Tahta çevrimdışı; değerler son bağlantıya ait (${relativeTime(device.lastSeenAt)}).")
	OpenAlerts(vm, detail)
	WebColumns(listOf(3f, 2f), minWidth = 860.dp) {
		UsageSection(detail.metrics, range, onRange)
		if (detail.can.command) InColumn(1) { QuickActions(device, onCommand) }
		InColumn(1) { ScreenshotSection(vm, detail) }
	}
	IdentitySection(device)
}

@Composable
private fun OpenAlerts(vm: AppViewModel, detail: DeviceDetail) {
	val open = detail.alerts.filter { it.status != "resolved" }
	if (open.isEmpty()) return
	WebSection("Açık uyarılar") {
		open.forEach { alert ->
			WebTableRow {
				SeverityBadge(alert.severity)
				WebRowText(alert.message, "${alert.ruleName} · ${relativeTime(alert.openedAt)}", titleLines = 4)
				if (alert.status == "open" && detail.can.ackAlerts) {
					WebButton("Onayla", Icons.Filled.Check, enabled = !vm.busy) {
						vm.deviceAction(detail.device.id, jsonOf("action" to "ack", "alertId" to alert.id), "Uyarı onaylandı")
					}
				} else {
					WebBadge(alertStatusLabel(alert.status))
				}
			}
		}
	}
}

@Composable
private fun UsageSection(points: List<MetricPoint>, range: String, onRange: (String) -> Unit) {
	val p = tebesirColors()
	val shape = RoundedCornerShape(6.dp)
	WebSection(
		"Kaynak kullanımı",
		trailing = {
			Row(Modifier.clip(shape).border(1.dp, p.base300, shape)) {
				listOf("6h" to "6 sa", "24h" to "24 sa", "7d" to "7 gün").forEach { (id, label) ->
					Box(
						Modifier
							.heightIn(min = 28.dp)
							.background(if (range == id) p.base300 else p.base100)
							.selectable(range == id, role = Role.RadioButton) { onRange(id) }
							.padding(horizontal = 8.dp),
						contentAlignment = Alignment.Center
					) {
						Text(label, fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = p.baseContent.copy(alpha = if (range == id) 1f else 0.65f))
					}
				}
			}
		}
	) {
		if (points.isEmpty()) {
			WebEmpty("Bu aralıkta ölçüm yok. Tahta çevrimiçi olduğunda veriler birikir.")
			return@WebSection
		}
		val times = points.map { it.ts }
		Column(Modifier.padding(horizontal = 10.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
			Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
				Legend("CPU", p.baseContent)
				Legend("Bellek", p.primary)
				Legend("Disk", p.secondary)
			}
			LineChart(
				times,
				listOf(
					ChartLine(p.baseContent, points.map { it.cpuPct }),
					ChartLine(p.primary, points.map { it.memPct }),
					ChartLine(p.secondary, points.map { it.diskPct })
				),
				"CPU, bellek ve disk grafiği"
			)
			Legend("Sıcaklık", p.baseContent)
			LineChart(times, listOf(ChartLine(p.baseContent, points.map { it.tempC })), "Sıcaklık grafiği", 130.dp)
		}
		HorizontalDivider(color = p.base300)
		val summary = listOf(
			Triple("CPU", points.mapNotNull { it.cpuPct }, "%"),
			Triple("Bellek", points.mapNotNull { it.memPct }, "%"),
			Triple("Disk", points.mapNotNull { it.diskPct }, "%"),
			Triple("Sıcaklık", points.mapNotNull { it.tempC }, "°C")
		)
		WebKVRows(
			summary.map { (label, values, unit) ->
				Triple(label, if (values.isEmpty()) "—" else "ort. ${metricText(values.average(), unit)} · en yüksek ${metricText(values.max(), unit)}", true)
			}
		)
	}
}

@Composable
private fun Legend(label: String, color: Color) {
	Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
		Box(Modifier.size(7.dp).background(color, CircleShape))
		Text(label, fontSize = 12.sp, color = tebesirColors().baseContent.copy(alpha = 0.75f))
	}
}

/**
 * Same list and dialog as the web: every action is sent from the command dialog, so nothing
 * reboots or locks a board on a single stray tap.
 */
@Composable
private fun QuickActions(device: DeviceFull, onCommand: (CommandDraft) -> Unit) {
	val actions = buildList {
		add("message" to Icons.AutoMirrored.Filled.Message)
		add("lock_screen" to Icons.Filled.Lock)
		add("unlock_screen" to Icons.Filled.LockOpen)
		add("touch_lock" to Icons.Filled.DoNotTouch)
		add("touch_unlock" to Icons.Filled.FrontHand)
		add("set_volume" to Icons.AutoMirrored.Filled.VolumeUp)
		if ("brightness" in device.capabilities) add("set_brightness" to Icons.Filled.LightMode)
		add("push_file" to Icons.Filled.AttachFile)
		add("play_video_url" to Icons.Filled.PlayArrow)
		add("reboot" to Icons.Filled.RestartAlt)
		add("shutdown" to Icons.Filled.PowerSettingsNew)
	}
	WebSection("Hızlı işlemler") {
		Column(Modifier.padding(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
			EqualGrid({ (it / 185.dp).toInt().coerceIn(2, 4) }, spacing = 6.dp) {
				actions.forEach { (kind, icon) ->
					WebButton(commandLabel(kind), icon) {
						onCommand(CommandDraft(kind, device.telemetry?.volumePct.takeIf { kind == "set_volume" }))
					}
				}
			}
			if (!device.online) WebNotice("Çevrimdışı tahtalar komutu yeniden bağlandıklarında alır (süre dolmadıysa).")
		}
	}
}

@Composable
private fun ScreenshotSection(vm: AppViewModel, detail: DeviceDetail) {
	val p = tebesirColors()
	val scope = rememberCoroutineScope()
	val device = detail.device
	val latest = detail.latestScreenshot?.commandId
	var waiting by remember { mutableStateOf(false) }
	var image by remember { mutableStateOf<ImageBitmap?>(null) }
	/** Command the shown image belongs to, so a live refresh does not download it again. */
	var shownId by remember { mutableStateOf<String?>(null) }
	var takenAt by remember { mutableStateOf<String?>(null) }
	var problem by remember { mutableStateOf<String?>(null) }
	var zoomed by remember { mutableStateOf(false) }

	suspend fun show(row: CommandRow) {
		when (row.status) {
			"succeeded" -> {
				val picture = commandImage(row)
				if (picture == null) {
					problem = "sonuçta görüntü yok"
				} else {
					image = picture
					shownId = row.id
					takenAt = row.finishedAt
					problem = null
				}
			}
			"failed" -> problem = commandError(row) ?: "Başarısız"
			"expired", "cancelled" -> problem = commandStatusLabel(row.status)
			// Still waiting: an offline board delivers it when it reconnects.
			else -> problem = "tahta henüz yanıt vermedi"
		}
	}

	fun take() {
		waiting = true
		problem = null
		vm.sendCommand(listOf(device.id), "screenshot", notify = false, failed = { waiting = false }) { ids ->
			scope.launch {
				try {
					ids.firstOrNull()?.let { vm.waitForCommand(device.id, it) }?.let { show(it) }
				} finally {
					waiting = false
				}
			}
		}
	}

	// The page itself only carries the id of the newest finished screenshot.
	LaunchedEffect(latest, waiting) {
		if (latest == null || latest == shownId || waiting) return@LaunchedEffect
		try {
			show(vm.commandDetail(device.id, latest))
		} catch (_: ApiException) {
			// The next refresh tries again.
		}
	}

	WebSection(
		"Ekran görüntüsü",
		trailing = {
			if (detail.can.command && "screenshot" in device.capabilities) {
				WebButton("Şimdi al", Icons.Filled.PhotoCamera, enabled = !waiting, onClick = ::take)
			}
		}
	) {
		Column(Modifier.padding(8.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
			val shape = RoundedCornerShape(4.dp)
			Box(
				Modifier
					.fillMaxWidth()
					.aspectRatio(16f / 9f)
					.clip(shape)
					.background(p.base200)
					.border(2.dp, p.baseContent.copy(alpha = 0.6f), shape),
				contentAlignment = Alignment.Center
			) {
				val shown = image
				when {
					shown != null -> Image(
						shown,
						contentDescription = "Ekran görüntüsü",
						modifier = Modifier.fillMaxSize().clickable(onClickLabel = "Büyüt") { zoomed = true }
					)
					waiting -> LoadingBox()
					else -> Column(horizontalAlignment = Alignment.CenterHorizontally) {
						Icon(Icons.Filled.PhotoCamera, contentDescription = null, tint = p.baseContent.copy(alpha = 0.5f))
						WebMuted("Henüz ekran görüntüsü yok")
					}
				}
			}
			Box(Modifier.width(120.dp).height(4.dp).background(p.baseContent.copy(alpha = 0.25f)))
			when {
				waiting -> WebNotice("Tahtadan görüntü bekleniyor…", Modifier.fillMaxWidth())
				problem != null -> WebNotice("Görüntü alınamadı ($problem)", Modifier.fillMaxWidth())
				image != null -> WebNotice("Alındı: ${relativeTime(takenAt)}", Modifier.fillMaxWidth())
			}
		}
	}

	image?.takeIf { zoomed }?.let { picture ->
		Fullscreen(Color.Black, { zoomed = false }) {
			Box(Modifier.fillMaxSize().clickable(onClickLabel = "Kapat") { zoomed = false }) {
				Image(picture, contentDescription = "Ekran görüntüsü", modifier = Modifier.fillMaxSize())
				Icon(Icons.Filled.Close, contentDescription = "Kapat", tint = Color.White, modifier = Modifier.align(Alignment.TopEnd).padding(16.dp))
			}
		}
	}
}

private fun durationText(seconds: Double?): String {
	val s = seconds?.toLong()?.takeIf { it > 0 } ?: return "—"
	val days = s / 86_400
	val hours = s % 86_400 / 3600
	val minutes = s % 3600 / 60
	return if (days > 0) "$days gün $hours sa" else if (hours > 0) "$hours sa $minutes dk" else "$minutes dk"
}

@Composable
private fun IdentitySection(device: DeviceFull) {
	val p = tebesirColors()
	val t = device.telemetry
	val hw = device.hardware
	fun text(value: String?) = value?.ifBlank { null } ?: "—"
	WebSection("Kimlik ve donanım") {
		WebKVRows(
			listOf(
				Triple("Hostname", text(device.hostname), true),
				Triple("Seri no", text(device.serial), true),
				Triple("IP adresi", text(device.lastIp), true),
				Triple("MAC adresleri", text(device.macs.joinToString(", ")), true),
				Triple("Model", text(listOfNotNull(hw?.vendor, hw?.model).joinToString(" ")), false),
				Triple("İşlemci", text(listOfNotNull(hw?.cpuModel, hw?.cpuCores?.let { "$it çekirdek" }).joinToString(" · ")), false),
				Triple("Bellek", hw?.memTotalMb?.let { "${fixed(it / 1024, 1)} GB" } ?: "—", true),
				Triple("Disk", gigabytes(t?.diskUsedGb, t?.diskTotalGb, 0) ?: hw?.diskTotalGb?.let { "${fixed(it, 0)} GB" } ?: "—", true),
				Triple("Çözünürlük", text(hw?.resolution), true),
				Triple("İşletim sistemi", text(device.osPrettyName), false),
				Triple("ETAP sürümü", text(device.etapVersion), true),
				Triple("Çekirdek", text(device.kernel), true),
				Triple("Ajan sürümü", text(device.agentVersion), true),
				Triple("Görüntü sunucusu", text(device.displayServer), true),
				Triple("Yetenekler", text(device.capabilities.joinToString(", ")), true),
				Triple("Çalışma süresi", if (device.online) durationText(t?.uptimeSec) else "—", true),
				Triple("Açılış", dateTime(device.bootTime), true),
				Triple("Oturumdaki öğretmen", if (device.online) t?.activeUser ?: "Oturum yok" else "—", true),
				Triple("Ses düzeyi", t?.volumePct?.let { "%${it.toInt()}" } ?: "—", true),
				Triple("Kayıt", dateTime(device.enrolledAt), true),
				Triple("Son görülme", "${relativeTime(device.lastSeenAt)} · ${dateTime(device.lastSeenAt)}", true)
			)
		)
		if (!device.notes.isNullOrBlank()) {
			HorizontalDivider(color = p.base300)
			Column(Modifier.padding(12.dp)) {
				WebMuted("Notlar")
				Text(device.notes, fontSize = 13.sp, color = p.baseContent)
			}
		}
	}
}

// ---------------------------------------------------------------------------
// Other tabs
// ---------------------------------------------------------------------------

@Composable
private fun SoftwareTab(vm: AppViewModel, detail: DeviceDetail, onUpgrade: () -> Unit) {
	val p = tebesirColors()
	var query by rememberSaveable { mutableStateOf("") }
	LaunchedEffect(Unit) { if (vm.commandOptions == null) vm.loadCommandOptions() }
	val canUpgrade = detail.can.command && "apt_upgrade" in vm.commandOptions?.kinds.orEmpty() && detail.upgradable.isNotEmpty()

	WebSection(
		"Güncellenebilir paketler (${detail.upgradable.size})",
		trailing = if (canUpgrade) ({ WebButton("Tümünü güncelle", Icons.Filled.Download, onClick = onUpgrade) }) else null
	) {
		if (detail.upgradable.isEmpty()) WebEmpty("Tahta güncel; bekleyen paket yok.")
		detail.upgradable.forEach { pkg ->
			WebTableRow {
				WebRowText(pkg.name)
				WebMuted("${pkg.current} → ${pkg.candidate}", mono = true, tint = p.info)
			}
		}
	}
	val needle = query.trim().lowercase(Locale.ROOT)
	val matching = remember(detail.packages, needle) { detail.packages.filter { needle in it.name.lowercase(Locale.ROOT) } }
	val shown = matching.take(200)
	WebSection("Kurulu paketler (${detail.packages.size})") {
		if (detail.packages.isEmpty()) {
			WebEmpty("Paket envanteri henüz gelmedi. Ajan bağlandığında gönderir.")
			return@WebSection
		}
		WebSearchField(query, "Paket ara", { query = it }, Modifier.fillMaxWidth().padding(12.dp))
		if (shown.isEmpty()) WebEmpty("“$query” ile eşleşen paket yok")
		shown.forEach { pkg ->
			WebTableRow {
				WebRowText(pkg.name, mono = true)
				WebMuted(pkg.version, mono = true)
			}
		}
		if (matching.size > shown.size) {
			WebNotice("${matching.size} sonuçtan ilk ${shown.size} tanesi gösteriliyor; aramayı daraltın.", Modifier.padding(12.dp))
		}
	}
}

@Composable
private fun CommandsTab(
	vm: AppViewModel,
	detail: DeviceDetail,
	onSend: () -> Unit,
	onResult: (CommandRow) -> Unit,
	onOpenJob: (String) -> Unit
) {
	val p = tebesirColors()
	WebSection(
		"Komut geçmişi",
		trailing = if (detail.can.command) ({ WebButton("Komut gönder", Icons.AutoMirrored.Filled.Send, onClick = onSend) }) else null
	) {
		if (detail.commands.isEmpty()) {
			WebEmpty("Bu tahtaya henüz komut gönderilmedi.")
			return@WebSection
		}
		detail.commands.forEach { command ->
			WebTableRow({ onResult(command) }) {
				Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
					Row { WebRowText(commandLabel(command.kind), relativeTime(command.createdAt)) }
					command.error?.takeIf { it.isNotBlank() }?.let {
						Text(it, fontSize = 11.sp, color = p.error, maxLines = 2, overflow = TextOverflow.Ellipsis)
					}
				}
				WebMuted(
					commandStatusLabel(command.status) + (command.progress?.takeIf { command.status == "acked" }?.let { " · %$it" } ?: ""),
					tint = p.error.takeIf { command.status == "failed" }
				)
				command.jobId?.let { WebIconButton(Icons.AutoMirrored.Filled.OpenInNew, "Toplu işi aç") { onOpenJob(it) } }
				if (detail.can.command && (command.status == "queued" || command.status == "sent")) {
					WebIconButton(Icons.Filled.Close, "İptal et", tone = WebTone.Danger, enabled = !vm.busy) {
						vm.deviceAction(detail.device.id, jsonOf("action" to "cancel", "commandId" to command.id), "Komut iptal edildi")
					}
				}
			}
		}
		WebNotice("Son 100 komut gösteriliyor.", Modifier.padding(12.dp))
	}
}

@Composable
private fun EventsTab(detail: DeviceDetail) {
	WebSection("Olaylar") {
		if (detail.events.isEmpty()) WebEmpty("Olay kaydı yok.")
		detail.events.forEach { event ->
			WebTableRow {
				WebRowText(event.message, event.kind, titleLines = 3)
				WebMuted(shortDate(event.ts))
			}
		}
	}
}

// ---------------------------------------------------------------------------
// Administration
// ---------------------------------------------------------------------------

@Composable
private fun AdminTab(vm: AppViewModel, detail: DeviceDetail, onOpen: (DeviceDialog) -> Unit) {
	val device = detail.device
	EtaSection(vm, device)
	AdminSection("Sınıf", place(device), "Sınıf değiştir", Icons.Filled.MeetingRoom) { onOpen(DeviceDialog.Move) }
	AdminSection(
		"Grup üyelikleri",
		detail.groups.joinToString(" · ") { it.name }.ifBlank { "Bu tahta hiçbir grupta değil." },
		"Düzenle",
		Icons.Filled.Groups
	) { onOpen(DeviceDialog.Groups) }
	AdminSection("Notlar", device.notes.orEmpty().ifBlank { "Not yok." }, "Düzenle", Icons.Filled.Edit) { onOpen(DeviceDialog.Notes) }
	WebSection("Tahtanın kaydını iptal et") {
		Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
			WebNotice("Tahta ağ geçidinden koparılır ve anahtarı geçersiz olur. Yeniden kullanmak için tahta yeniden kaydedilmelidir.")
			WebButton("Kaydı iptal et…", Icons.Filled.Block, tone = WebTone.Danger, enabled = device.revokedAt == null) { onOpen(DeviceDialog.Revoke) }
		}
	}
}

@Composable
private fun AdminSection(title: String, text: String, action: String, icon: ImageVector, onClick: () -> Unit) {
	WebSection(title, trailing = { WebButton(action, icon, onClick = onClick) }) {
		Text(text, fontSize = 13.sp, color = tebesirColors().baseContent, modifier = Modifier.padding(12.dp))
	}
}

@Composable
private fun EtaSection(vm: AppViewModel, device: DeviceFull) {
	val p = tebesirColors()
	val eta = device.eta
	WebSection("ETA Kayıt") {
		Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
			if (eta == null) {
				WebNotice("Henüz ETA Kayıt bilgisi yok. Ajan MEB kaydını günde bir kez sorgular; ETA Kayıt kurulu olmayan veya kayda erişemeyen tahtalar bilgi göndermez.")
				return@WebSection
			}
			val checked = eta.checkedAt?.let { relativeTime(Instant.ofEpochMilli(it.toLong())) } ?: "—"
			if (!eta.registered) {
				WebNotice("Bu tahta ETA Kayıt'a kayıtlı değil (MAC ${eta.mac ?: "—"}). · Sorgulandı $checked")
				return@WebSection
			}
			val town = listOfNotNull(eta.townName, eta.cityName).filter { it.isNotBlank() }.joinToString(" / ")
			WebNotice("Okul: ${eta.schoolName ?: "—"} (${eta.schoolCode ?: "—"}) · $town")
			WebNotice("Sınıf: ${eta.unitName?.ifBlank { null } ?: "—"} · Sorgulandı $checked")
			if (!eta.schoolMatches) {
				WebAlert(
					"ETA Kayıt bu tahtayı farklı bir okulda gösteriyor (kurum kodu ${eta.schoolCode ?: "—"}). Sınıf bilgisi uygulanmadı.",
					p.warning,
					Icons.Filled.Warning
				)
			} else if (eta.inRoom) {
				WebNotice("Tahtanın sınıfıyla aynı.")
			} else if (eta.applicable) {
				WebButton("${eta.unitName.orEmpty()} sınıfına taşı", Icons.Filled.MeetingRoom, enabled = !vm.busy) {
					vm.deviceAction(device.id, jsonOf("action" to "applyEta"), "Sınıf ETA Kayıt'tan ayarlandı")
				}
				WebNotice("Okulda bu adla bir sınıf yoksa oluşturulur.")
			}
		}
	}
}
