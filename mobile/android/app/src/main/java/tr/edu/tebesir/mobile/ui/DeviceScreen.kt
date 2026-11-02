package tr.edu.tebesir.mobile.ui

import android.graphics.BitmapFactory
import android.graphics.Paint
import android.graphics.Typeface
import android.util.Base64
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Dashboard
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.DesktopWindows
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.DoNotTouch
import androidx.compose.material.icons.filled.FrontHand
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Inventory2
import androidx.compose.material.icons.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.LightMode
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.LockOpen
import androidx.compose.material.icons.filled.Message
import androidx.compose.material.icons.filled.Monitor
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.PhotoCamera
import androidx.compose.material.icons.filled.PowerSettingsNew
import androidx.compose.material.icons.filled.RestartAlt
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Terminal
import androidx.compose.material.icons.filled.VolumeUp
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material.icons.filled.WifiOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.max
import kotlin.math.min
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import tr.edu.tebesir.mobile.AppViewModel
import tr.edu.tebesir.mobile.data.DeviceDetail
import tr.edu.tebesir.mobile.data.DeviceFull
import tr.edu.tebesir.mobile.data.MetricPoint
import tr.edu.tebesir.mobile.data.Telemetry

@Composable
fun DeviceScreen(
	vm: AppViewModel,
	deviceId: String,
	initialRemoteTab: Int? = null,
	onOpenJob: (String) -> Unit
) {
	val palette = tebesirColors()
	var range by remember { mutableStateOf("6h") }
	var selectedTab by remember {
		mutableStateOf(
			when (initialRemoteTab) {
				0 -> "remote"
				1 -> "terminal"
				else -> "overview"
			}
		)
	}
	var showMessage by remember { mutableStateOf(false) }
	var messageTitle by remember { mutableStateOf("Duyuru") }
	var messageBody by remember { mutableStateOf("") }
	var action by remember { mutableStateOf<String?>(null) }
	var rename by remember { mutableStateOf("") }
	var moveRoom by remember { mutableStateOf("") }
	var selectedGroups by remember { mutableStateOf(emptyList<String>()) }
	var notes by remember { mutableStateOf("") }
	var revokeConfirm by remember { mutableStateOf("") }
	var percentKind by remember { mutableStateOf<String?>(null) }
	var percent by remember { mutableStateOf(50f) }
	var shotWaiting by remember { mutableStateOf(false) }
	val autoStart = initialRemoteTab != null

	LaunchedEffect(deviceId, range) { vm.loadDevice(deviceId, range) }

	val detail: DeviceDetail? = vm.deviceDetail
	val device = detail?.device

	LazyColumn(
		contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
		verticalArrangement = Arrangement.spacedBy(12.dp)
	) {
		if (detail == null || device == null) {
			item { if (vm.deviceLoading) LoadingBox() else EmptyBox("Tahta yüklenemedi.") }
			return@LazyColumn
		}

		item { Breadcrumb(device, palette) }
		item { DeviceHeader(device, detail, onRename = { rename = device.name; action = "rename" }, palette = palette) }
		item { WebStatusStrip(statusCells(device, detail, palette)) }

		val tabs = buildList {
			add(WebTabItem("overview", "Genel bakış", Icons.Filled.Dashboard))
			add(WebTabItem("software", "Yazılım", Icons.Filled.Inventory2))
			add(WebTabItem("commands", "Komutlar", Icons.Filled.History))
			add(WebTabItem("events", "Olaylar", Icons.Filled.Notifications))
			if (detail.can.remote && device.capabilities.contains("vnc")) {
				add(WebTabItem("remote", "Uzak masaüstü", Icons.Filled.DesktopWindows))
			}
			if (detail.can.terminal && device.capabilities.contains("pty")) {
				add(WebTabItem("terminal", "Terminal", Icons.Filled.Terminal))
			}
			if (detail.can.manage) add(WebTabItem("admin", "Yönetim", Icons.Filled.Settings))
		}
		val effectiveTab = if (tabs.any { it.id == selectedTab }) selectedTab else "overview"

		item { WebTabBar(tabs, effectiveTab) { selectedTab = it } }

		when (effectiveTab) {
			"overview" -> overviewItems(
				detail,
				device,
				range,
				palette,
				onRange = { range = it },
				onMessage = { showMessage = true },
				onPercent = { kind ->
					percent = (device.telemetry?.volumePct?.toFloat() ?: 50f)
					percentKind = kind
				},
				onCommand = { kind -> vm.sendCommand(deviceId, kind) {} },
				shotWaiting = shotWaiting,
				onTakeShot = {
					shotWaiting = true
					vm.sendCommand(deviceId, "screenshot") {}
				}
			)
			"software" -> softwareItems(detail, palette)
			"commands" -> commandItems(detail, palette, onOpenJob)
			"events" -> eventItems(detail, palette)
			"remote" -> item {
				NativeRemoteDesktop(
					vm = vm,
					deviceId = deviceId,
					deviceName = device.name,
					online = device.online,
					hasVnc = device.capabilities.contains("vnc"),
					canRemote = detail.can.remote,
					displayServer = device.displayServer,
					autoStart = autoStart
				)
			}
			"terminal" -> item {
				NativeTerminal(
					vm = vm,
					deviceId = deviceId,
					deviceName = device.name,
					online = device.online,
					hasPty = device.capabilities.contains("pty"),
					canTerminal = detail.can.terminal,
					autoStart = autoStart
				)
			}
			"admin" -> item {
				AdminTabContent(
					detail = detail,
					device = device,
					palette = palette,
					onRename = { rename = device.name; action = "rename" },
					onMove = { moveRoom = device.roomId ?: ""; action = "move" },
					onGroups = { selectedGroups = detail.groups.map { it.id }; action = "groups" },
					onNotes = { notes = device.notes ?: ""; action = "notes" },
					onEta = { action = "eta" },
					onRevoke = { revokeConfirm = ""; action = "revoke" }
				)
			}
		}
	}

	when (action) {
		"rename" -> FormDialog(
			title = "Yeniden adlandır",
			onDismiss = { action = null },
			saving = vm.busy,
			onSave = {
				vm.deviceAction(deviceId, buildJsonObject { put("action", "rename"); put("name", rename) }.toString()) { action = null }
			},
			content = { FormText("Tahta adı", rename, { rename = it }) }
		)
		"move" -> {
			val rooms = detail?.options?.rooms ?: emptyList()
			FormDialog(
				title = "Odaya taşı",
				onDismiss = { action = null },
				saving = vm.busy,
				onSave = {
					vm.deviceAction(
						deviceId,
						buildJsonObject {
							put("action", "move")
							put("roomId", moveRoom.ifBlank { null as String? })
						}.toString()
					) { action = null }
				},
				content = {
					FormChoice(
						"Oda",
						listOf("" to "Oda seçme") + rooms.map { it.id to listOfNotNull(it.block, it.name).joinToString(" · ") },
						moveRoom
					) { moveRoom = it }
				}
			)
		}
		"groups" -> {
			val groups = detail?.options?.groups ?: emptyList()
			FormDialog(
				title = "Gruplar",
				onDismiss = { action = null },
				saving = vm.busy,
				onSave = {
					vm.deviceAction(
						deviceId,
						buildJsonObject {
							put("action", "groups")
							put("groupIds", buildJsonArray { selectedGroups.forEach { add(it) } })
						}.toString()
					) { action = null }
				},
				content = {
					FormMultiChoice("Tahta grupları", groups.map { it.id to it.name }, selectedGroups) { id ->
						selectedGroups = if (selectedGroups.contains(id)) selectedGroups - id else selectedGroups + id
					}
				}
			)
		}
		"notes" -> FormDialog(
			title = "Tahta notları",
			onDismiss = { action = null },
			saving = vm.busy,
			onSave = { vm.deviceAction(deviceId, buildJsonObject { put("action", "notes"); put("notes", notes) }.toString()) { action = null } },
			content = { FormText("Not", notes, { notes = it }, singleLine = false, lines = 5) }
		)
		"eta" -> AlertDialog(
			onDismissRequest = { action = null },
			title = { Text("ETA kaydından odaya taşı") },
			text = { Text("Tahtanın ETA Kayıt bilgisindeki sınıf adıyla eşleşen oda bulunur, yoksa oluşturulur. Mevcut oda ataması değiştirilir.") },
			confirmButton = {
				TextButton(onClick = { vm.deviceAction(deviceId, "{\"action\":\"applyEta\"}") { action = null } }) { Text("Uygula") }
			},
			dismissButton = { TextButton(onClick = { action = null }) { Text("Vazgeç") } }
		)
		"revoke" -> {
			val name = detail?.device?.name ?: ""
			FormDialog(
				title = "Tahtayı kaldır",
				onDismiss = { action = null },
				saving = vm.busy,
				saveLabel = "Kaldır",
				destructive = true,
				onSave = {
					vm.deviceAction(deviceId, buildJsonObject { put("action", "revoke"); put("confirm", revokeConfirm) }.toString()) { action = null }
				},
				content = {
					Text("Tahta sunucudan kaldırılacak ve yeniden kaydolana kadar komut alamayacak. Onaylamak için adını yazın:", style = MaterialTheme.typography.bodySmall)
					Text(name, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Medium)
					FormText("Tahta adı", revokeConfirm, { revokeConfirm = it })
				}
			)
		}
	}

	if (showMessage) {
		AlertDialog(
			onDismissRequest = { showMessage = false },
			title = { Text("Ekrana mesaj") },
			text = {
				Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
					OutlinedTextField(value = messageTitle, onValueChange = { messageTitle = it }, label = { Text("Başlık") }, singleLine = true)
					OutlinedTextField(value = messageBody, onValueChange = { messageBody = it }, label = { Text("Mesaj") }, minLines = 2)
				}
			},
			confirmButton = {
				TextButton(onClick = {
					vm.sendCommand(
						deviceId,
						"message",
						mapOf(
							"title" to JsonPrimitive(messageTitle),
							"body" to JsonPrimitive(messageBody),
							"style" to JsonPrimitive("toast"),
							"durationSec" to JsonPrimitive(10)
						)
					) {}
					showMessage = false
				}) { Text("Gönder") }
			},
			dismissButton = { TextButton(onClick = { showMessage = false }) { Text("Vazgeç") } }
		)
	}

	percentKind?.let { kind ->
		AlertDialog(
			onDismissRequest = { percentKind = null },
			title = { Text(if (kind == "set_volume") "Ses düzeyi" else "Parlaklık") },
			text = {
				Column {
					Text("Yüzde: ${percent.toInt()}%", fontFamily = FontFamily.Monospace)
					Slider(value = percent, onValueChange = { percent = it }, valueRange = 0f..100f, steps = 99)
				}
			},
			confirmButton = {
				TextButton(onClick = {
					vm.sendCommand(deviceId, kind, mapOf("pct" to JsonPrimitive(percent.toInt()))) {}
					percentKind = null
				}) { Text("Gönder") }
			},
			dismissButton = { TextButton(onClick = { percentKind = null }) { Text("Vazgeç") } }
		)
	}

	// refresh after an explicit screenshot request (the board answers asynchronously)
	LaunchedEffect(shotWaiting) {
		if (shotWaiting) {
			kotlinx.coroutines.delay(4000)
			vm.loadDevice(deviceId, range)
			shotWaiting = false
		}
	}
}

// MARK: page chrome -----------------------------------------------------------

@Composable
private fun Breadcrumb(device: DeviceFull, palette: tr.edu.tebesir.mobile.ui.TebesirPalette) {
	Row(
		Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
		verticalAlignment = Alignment.CenterVertically,
		horizontalArrangement = Arrangement.spacedBy(6.dp)
	) {
		Icon(Icons.Filled.Monitor, contentDescription = null, tint = palette.baseContent.copy(alpha = 0.7f), modifier = Modifier.size(16.dp))
		Text("Tahtalar", fontSize = 13.sp, color = palette.baseContent.copy(alpha = 0.7f))
		BreadcrumbChevron(palette)
		Text(device.schoolName, fontSize = 13.sp, color = palette.baseContent.copy(alpha = 0.7f))
		BreadcrumbChevron(palette)
		Text(placeText(device).ifBlank { "—" }, fontSize = 13.sp, color = palette.baseContent.copy(alpha = 0.7f))
		BreadcrumbChevron(palette)
		Text(device.name, fontSize = 13.sp, color = palette.baseContent, maxLines = 1)
	}
}

@Composable
private fun BreadcrumbChevron(palette: tr.edu.tebesir.mobile.ui.TebesirPalette) {
	Icon(Icons.Filled.KeyboardArrowRight, contentDescription = null, tint = palette.baseContent.copy(alpha = 0.4f), modifier = Modifier.size(14.dp))
}

@Composable
private fun DeviceHeader(
	device: DeviceFull,
	detail: DeviceDetail,
	onRename: () -> Unit,
	palette: tr.edu.tebesir.mobile.ui.TebesirPalette
) {
	Column(
		Modifier.fillMaxWidth().padding(bottom = 8.dp)
	) {
		Row(verticalAlignment = Alignment.CenterVertically) {
			Text(device.name, fontSize = 20.sp, fontWeight = FontWeight.SemiBold, color = palette.baseContent, maxLines = 1, modifier = Modifier.weight(1f, fill = false))
			if (detail.can.manage) {
				IconButton(onClick = onRename, modifier = Modifier.size(28.dp)) {
					Icon(Icons.Filled.Edit, contentDescription = "Yeniden adlandır", tint = palette.baseContent.copy(alpha = 0.7f), modifier = Modifier.size(14.dp))
				}
			}
			Spacer(Modifier.weight(1f))
		}
		Text(
			listOfNotNull(placeText(device).ifBlank { null }, device.schoolName.ifBlank { null }).joinToString(" · "),
			fontSize = 14.sp,
			color = palette.baseContent.copy(alpha = 0.7f)
		)
	}
}

private fun placeText(device: DeviceFull): String =
	listOfNotNull(device.block, device.floor?.let { "Kat $it" }, device.roomName)
		.filter { it.isNotBlank() }
		.joinToString(" · ")

private fun statusCells(device: DeviceFull, detail: DeviceDetail, palette: tr.edu.tebesir.mobile.ui.TebesirPalette): List<WebStatusCell> {
	val teacher = if (device.online) (device.telemetry?.activeUser ?: "Oturum yok") else "Oturum yok"
	return listOf(
		WebStatusCell(
			"Durum",
			if (device.online) "Çevrimiçi" else "Çevrimdışı",
			tint = if (device.online) palette.success else palette.error,
			dot = true
		),
		WebStatusCell("Son görülme", relativeTime(device.lastSeenAt), mono = true),
		WebStatusCell("Oturumdaki öğretmen", teacher, mono = true),
		WebStatusCell("Açık uyarı", detail.counts.openAlerts.toString(), large = true),
		WebStatusCell("Bekleyen komut", detail.counts.pendingCommands.toString(), large = true),
		WebStatusCell("Güncelleme bekleyen", device.upgradableCount.toString(), large = true)
	)
}

// MARK: overview --------------------------------------------------------------

private fun LazyListScope.overviewItems(
	detail: DeviceDetail,
	device: DeviceFull,
	range: String,
	palette: tr.edu.tebesir.mobile.ui.TebesirPalette,
	onRange: (String) -> Unit,
	onMessage: () -> Unit,
	onPercent: (String) -> Unit,
	onCommand: (String) -> Unit,
	shotWaiting: Boolean,
	onTakeShot: () -> Unit
) {
	val t = device.telemetry
	val mem = memoryPct(t)
	val disk = diskPct(t)
	item {
		WebPanel {
			Row(Modifier.fillMaxWidth()) {
				Box(Modifier.weight(1f)) {
					WebGauge(
						"CPU",
						t?.cpuPct,
						detail = t?.load1?.let { "load %.2f".format(it) },
						high = (t?.cpuPct ?: 0.0) > 90
					)
				}
				Box(Modifier.width(1.dp).height(72.dp).background(palette.base300))
				Box(Modifier.weight(1f)) {
					WebGauge("Bellek", mem, detail = memPair(t?.memUsedMb, t?.memTotalMb), high = (mem ?: 0.0) > 90)
				}
			}
			HorizontalDivider(color = palette.base300)
			Row(Modifier.fillMaxWidth()) {
				Box(Modifier.weight(1f)) {
					WebGauge("Disk", disk, detail = diskPair(t?.diskUsedGb, t?.diskTotalGb), high = (disk ?: 0.0) > 90)
				}
				Box(Modifier.width(1.dp).height(72.dp).background(palette.base300))
				Box(Modifier.weight(1f)) {
					WebGauge("Sıcaklık", t?.tempC, unit = "°C", high = (t?.tempC ?: 0.0) > 80)
				}
			}
		}
	}
	if (!device.online) {
		item {
			WebNotice("Tahta çevrimdışı; değerler son bağlantıya ait (${relativeTime(device.lastSeenAt)}).")
		}
	}
	item { UsageSection(detail.metrics, range, palette, onRange) }
	item { QuickActionsSection(device, palette, onMessage, onPercent, onCommand) }
	item { ScreenshotSection(detail, device, palette, shotWaiting, onTakeShot) }
	item { IdentitySection(detail, device, palette) }
}

private data class QuickAction(val label: String, val icon: ImageVector, val run: () -> Unit)

@Composable
private fun QuickActionsSection(
	device: DeviceFull,
	palette: tr.edu.tebesir.mobile.ui.TebesirPalette,
	onMessage: () -> Unit,
	onPercent: (String) -> Unit,
	onCommand: (String) -> Unit
) {
	val actions = buildList {
		add(QuickAction("Ekrana mesaj", Icons.Filled.Message, onMessage))
		add(QuickAction("Ekranı kilitle", Icons.Filled.Lock) { onCommand("lock_screen") })
		add(QuickAction("Ekran kilidini aç", Icons.Filled.LockOpen) { onCommand("unlock_screen") })
		add(QuickAction("Dokunmatiği kilitle", Icons.Filled.DoNotTouch) { onCommand("touch_lock") })
		add(QuickAction("Dokunmatik kilidini aç", Icons.Filled.FrontHand) { onCommand("touch_unlock") })
		add(QuickAction("Ses düzeyi", Icons.Filled.VolumeUp) { onPercent("set_volume") })
		if (device.capabilities.contains("brightness")) {
			add(QuickAction("Parlaklık", Icons.Filled.LightMode) { onPercent("set_brightness") })
		}
		add(QuickAction("Yeniden başlat", Icons.Filled.RestartAlt) { onCommand("reboot") })
		add(QuickAction("Kapat", Icons.Filled.PowerSettingsNew) { onCommand("shutdown") })
	}
	WebSection("Hızlı işlemler") {
		Column(Modifier.padding(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
			actions.chunked(2).forEach { row ->
				Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
					row.forEach { action ->
						WebButton(
							action.label,
							action.icon,
							modifier = Modifier.weight(1f),
							onClick = action.run
						)
					}
					if (row.size == 1) Spacer(Modifier.weight(1f))
				}
			}
		}
		if (!device.online) {
			HorizontalDivider(color = palette.base300)
			Text(
				"Çevrimdışı tahtalar komutu yeniden bağlandıklarında alır (süre dolmadıysa).",
				fontSize = 12.sp,
				color = palette.baseContent.copy(alpha = 0.7f),
				modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp)
			)
		}
	}
}

@Composable
private fun UsageSection(
	points: List<MetricPoint>,
	range: String,
	palette: tr.edu.tebesir.mobile.ui.TebesirPalette,
	onRange: (String) -> Unit
) {
	WebSection(
		"Kaynak kullanımı",
		trailing = {
			Row(
				Modifier.clip(RoundedCornerShape(6.dp)).border(1.dp, palette.base300, RoundedCornerShape(6.dp))
			) {
				listOf("6h" to "6 sa", "24h" to "24 sa", "7d" to "7 gün").forEach { (id, label) ->
					Box(
						Modifier
							.height(24.dp)
							.background(if (range == id) palette.base300 else palette.base100)
							.clickable { onRange(id) }
							.padding(horizontal = 8.dp),
						contentAlignment = Alignment.Center
					) {
						Text(label, fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent.copy(alpha = if (range == id) 1f else 0.65f))
					}
				}
			}
		}
	) {
		if (points.isEmpty()) {
			WebEmpty("Bu aralıkta ölçüm yok. Tahta çevrimiçi olduğunda veriler birikir.")
		} else {
			Row(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
				Legend("CPU", palette.baseContent, palette)
				Legend("Bellek", palette.primary, palette)
				Legend("Disk", palette.secondary, palette)
			}
			UsageChart(points, palette, Modifier.fillMaxWidth().height(150.dp).padding(horizontal = 4.dp))
			HorizontalDivider(color = palette.base300)
			UsageChart(points, palette, Modifier.fillMaxWidth().height(130.dp).padding(horizontal = 4.dp), temperature = true)
			HorizontalDivider(color = palette.base300)
			Column {
				Row {
					SummaryCell("CPU", points.map { it.cpuPct }, "%", palette, Modifier.weight(1f))
					SummaryCell("Bellek", points.map { it.memPct }, "%", palette, Modifier.weight(1f))
				}
				Row {
					SummaryCell("Disk", points.map { it.diskPct }, "%", palette, Modifier.weight(1f))
					SummaryCell("Sıcaklık", points.map { it.tempC }, "°C", palette, Modifier.weight(1f))
				}
			}
		}
	}
}

@Composable
private fun Legend(label: String, color: Color, palette: tr.edu.tebesir.mobile.ui.TebesirPalette) {
	Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
		Box(Modifier.size(7.dp).background(color, androidx.compose.foundation.shape.CircleShape))
		Text(label, fontSize = 12.sp, color = palette.baseContent.copy(alpha = 0.75f))
	}
}

@Composable
private fun SummaryCell(
	label: String,
	values: List<Double?>,
	unit: String,
	palette: tr.edu.tebesir.mobile.ui.TebesirPalette,
	modifier: Modifier = Modifier
) {
	val clean = values.filterNotNull()
	val avg = if (clean.isEmpty()) null else clean.average()
	val maxValue = clean.maxOrNull()
	Column(modifier.padding(horizontal = 12.dp, vertical = 6.dp)) {
		Text(label, fontSize = 12.sp, color = palette.baseContent.copy(alpha = 0.7f))
		Text(
			if (avg == null) "—" else "ort. %.1f%s · en yüksek %.1f%s".format(avg, unit, maxValue ?: 0.0, unit),
			fontSize = 12.sp,
			fontFamily = FontFamily.Monospace,
			color = palette.baseContent,
			maxLines = 1,
			overflow = TextOverflow.Ellipsis
		)
	}
}

@Composable
private fun UsageChart(
	points: List<MetricPoint>,
	palette: tr.edu.tebesir.mobile.ui.TebesirPalette,
	modifier: Modifier = Modifier,
	temperature: Boolean = false
) {
	val labelColor = palette.baseContent.copy(alpha = 0.55f)
	Canvas(modifier) {
		val padLeft = 30.dp.toPx()
		val padBottom = 4.dp.toPx()
		val width = size.width - padLeft
		val height = size.height - padBottom
		val paint = Paint().apply {
			color = labelColor.toArgb()
			textSize = 9.sp.toPx()
			typeface = Typeface.MONOSPACE
			isAntiAlias = true
		}
		for (i in 0..4) {
			val value = i * 25
			val y = padBottom + height * (1f - i / 4f)
			drawLine(palette.base300, Offset(padLeft, y), Offset(size.width, y), 1f)
			drawContext.canvas.nativeCanvas.drawText(value.toString(), 0f, y + 3.dp.toPx(), paint)
		}
		if (points.size > 1) {
			val series = if (temperature) {
				listOf(points.map { it.tempC ?: 0.0 } to palette.baseContent)
			} else {
				listOf(
					points.map { it.cpuPct ?: 0.0 } to palette.baseContent,
					points.map { it.memPct ?: 0.0 } to palette.primary,
					points.map { it.diskPct ?: 0.0 } to palette.secondary
				)
			}
			series.forEach { (values, color) ->
				val path = Path()
				values.forEachIndexed { index, value ->
					val x = padLeft + width * (index.toFloat() / (values.size - 1))
					val y = padBottom + height * (1f - (value / 100.0).toFloat().coerceIn(0f, 1f))
					if (index == 0) path.moveTo(x, y) else path.lineTo(x, y)
				}
				drawPath(path, color, style = Stroke(width = 1.5.dp.toPx()))
			}
		}
	}
}

@Composable
private fun ScreenshotSection(
	detail: DeviceDetail,
	device: DeviceFull,
	palette: tr.edu.tebesir.mobile.ui.TebesirPalette,
	waiting: Boolean,
	onTake: () -> Unit
) {
	val shot = detail.latestScreenshot
	val bitmap = remember(shot?.commandId) {
		runCatching {
			val bytes = Base64.decode(shot?.pngBase64 ?: "", Base64.DEFAULT)
			BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
		}.getOrNull()
	}
	WebSection(
		"Ekran görüntüsü",
		trailing = {
			if (detail.can.command && device.capabilities.contains("screenshot")) {
				WebButton("Şimdi al", Icons.Filled.PhotoCamera, enabled = !waiting, onClick = onTake)
			}
		}
	) {
		Column(Modifier.padding(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
			Box(
				Modifier
					.fillMaxWidth()
					.aspectRatio(16f / 9f)
					.clip(RoundedCornerShape(4.dp))
					.background(palette.base200)
					.border(2.dp, palette.baseContent.copy(alpha = 0.6f), RoundedCornerShape(4.dp)),
				contentAlignment = Alignment.Center
			) {
				when {
					bitmap != null -> Image(bitmap.asImageBitmap(), contentDescription = "Ekran görüntüsü", modifier = Modifier.fillMaxSize())
					waiting -> Column(horizontalAlignment = Alignment.CenterHorizontally) {
						CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
						Text("Tahtadan görüntü bekleniyor…", fontSize = 12.sp, color = palette.baseContent.copy(alpha = 0.6f))
					}
					else -> Column(horizontalAlignment = Alignment.CenterHorizontally) {
						Icon(Icons.Filled.PhotoCamera, contentDescription = null, tint = palette.baseContent.copy(alpha = 0.5f))
						Text("Henüz ekran görüntüsü yok", fontSize = 12.sp, color = palette.baseContent.copy(alpha = 0.6f))
					}
				}
			}
			Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
				Box(Modifier.width(120.dp).height(4.dp).background(palette.baseContent.copy(alpha = 0.25f)))
			}
		}
	}
}

@Composable
private fun IdentitySection(
	detail: DeviceDetail,
	device: DeviceFull,
	palette: tr.edu.tebesir.mobile.ui.TebesirPalette
) {
	val t = device.telemetry
	val hw = device.hardware
	val rows: List<Triple<String, String, Boolean>> = listOf(
		Triple("Hostname", device.hostname.ifBlank { "—" }, true),
		Triple("Seri no", device.serial.ifBlank { "—" }, true),
		Triple("IP adresi", device.lastIp ?: "—", true),
		Triple("MAC adresleri", device.macs.joinToString(", ").ifBlank { "—" }, true),
		Triple("Model", listOfNotNull(hw?.vendor, hw?.model).joinToString(" ").ifBlank { "—" }, false),
		Triple("İşlemci", listOfNotNull(hw?.cpuModel, hw?.cpuCores?.let { "$it çekirdek" }).joinToString(" · ").ifBlank { "—" }, false),
		Triple("Bellek", hw?.memTotalMb?.let { "%.1f GB".format(it / 1024) } ?: "—", true),
		Triple("Disk", if (t?.diskUsedGb != null && t.diskTotalGb != null) "%.0f / %.0f GB".format(t.diskUsedGb, t.diskTotalGb) else hw?.diskTotalGb?.let { "%.0f GB".format(it) } ?: "—", true),
		Triple("Çözünürlük", hw?.resolution ?: "—", true),
		Triple("İşletim sistemi", device.osPrettyName ?: "—", false),
		Triple("ETAP sürümü", device.etapVersion ?: "—", true),
		Triple("Çekirdek", device.kernel ?: "—", true),
		Triple("Ajan sürümü", device.agentVersion ?: "—", true),
		Triple("Görüntü sunucusu", device.displayServer ?: "—", true),
		Triple("Yetenekler", device.capabilities.joinToString(", ").ifBlank { "—" }, true),
		Triple("Çalışma süresi", if (device.online) durationText(t?.uptimeSec) else "—", true),
		Triple("Açılış", dateTime(device.bootTime), true),
		Triple("Oturumdaki öğretmen", if (device.online) (t?.activeUser ?: "Oturum yok") else "—", true),
		Triple("Ses düzeyi", t?.volumePct?.let { "${it.toInt()}%" } ?: "—", true),
		Triple("Kayıt", dateTime(device.enrolledAt), true),
		Triple("Son görülme", "${relativeTime(device.lastSeenAt)} · ${dateTime(device.lastSeenAt)}", true)
	)
	WebSection("Kimlik ve donanım") {
		rows.forEach { WebKVRow(it.first, it.second, it.third) }
		if (!device.notes.isNullOrBlank()) {
			HorizontalDivider(color = palette.base300)
			Column(Modifier.padding(12.dp)) {
				Text("Notlar", fontSize = 12.sp, color = palette.baseContent.copy(alpha = 0.7f))
				Text(device.notes ?: "", fontSize = 13.sp, color = palette.baseContent)
			}
		}
	}
}

// MARK: other tabs ------------------------------------------------------------

private fun LazyListScope.softwareItems(detail: DeviceDetail, palette: tr.edu.tebesir.mobile.ui.TebesirPalette) {
	item {
		WebSection("Yükseltilebilir (${detail.upgradable.size})") {
			if (detail.upgradable.isEmpty()) {
				WebEmpty("Bekleyen güncelleme yok.")
			} else {
				detail.upgradable.forEachIndexed { index, pkg ->
					Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
						Text(pkg.name, fontSize = 13.sp, color = palette.baseContent, maxLines = 1, modifier = Modifier.weight(1f))
						Text("${pkg.current} → ${pkg.candidate}", fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.info)
					}
					if (index < detail.upgradable.lastIndex) HorizontalDivider(color = palette.base300)
				}
			}
		}
	}
	item {
		WebSection("Kurulu paketler (${detail.packages.size})") {
			detail.packages.take(200).forEachIndexed { index, pkg ->
				Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp)) {
					Text(pkg.name, fontSize = 12.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent, modifier = Modifier.weight(1f))
					Text(pkg.version, fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent.copy(alpha = 0.65f))
				}
				if (index < min(detail.packages.size, 200) - 1) HorizontalDivider(color = palette.base300)
			}
		}
	}
}

private fun LazyListScope.commandItems(
	detail: DeviceDetail,
	palette: tr.edu.tebesir.mobile.ui.TebesirPalette,
	onOpenJob: (String) -> Unit
) {
	item {
		WebSection("Komut geçmişi") {
			if (detail.commands.isEmpty()) {
				WebEmpty("Henüz komut gönderilmedi.")
			} else {
				detail.commands.forEachIndexed { index, cmd ->
					Row(
						Modifier.fillMaxWidth().clickable { cmd.jobId?.let(onOpenJob) }.padding(horizontal = 12.dp, vertical = 8.dp),
						verticalAlignment = Alignment.CenterVertically
					) {
						Column(Modifier.weight(1f)) {
							Text(commandLabel(cmd.kind), fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.baseContent)
							Text(relativeTime(cmd.createdAt), fontSize = 11.sp, color = palette.baseContent.copy(alpha = 0.6f))
						}
						Text(
							commandStatusLabel(cmd.status),
							fontSize = 11.sp,
							color = if (cmd.status == "failed") palette.error else palette.baseContent.copy(alpha = 0.7f)
						)
					}
					if (index < detail.commands.lastIndex) HorizontalDivider(color = palette.base300)
				}
			}
		}
	}
}

private fun LazyListScope.eventItems(detail: DeviceDetail, palette: tr.edu.tebesir.mobile.ui.TebesirPalette) {
	item {
		WebSection("Olaylar") {
			if (detail.events.isEmpty()) {
				WebEmpty("Olay kaydı yok.")
			} else {
				detail.events.forEachIndexed { index, event ->
					Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
						Column(Modifier.weight(1f)) {
							Text(event.message, fontSize = 13.sp, color = palette.baseContent)
							Text(event.kind, fontSize = 11.sp, color = palette.baseContent.copy(alpha = 0.6f))
						}
						Text(relativeDate(event.ts), fontSize = 11.sp, color = palette.baseContent.copy(alpha = 0.5f))
					}
					if (index < detail.events.lastIndex) HorizontalDivider(color = palette.base300)
				}
			}
		}
	}
}

@Composable
private fun AdminTabContent(
	detail: DeviceDetail,
	device: DeviceFull,
	palette: tr.edu.tebesir.mobile.ui.TebesirPalette,
	onRename: () -> Unit,
	onMove: () -> Unit,
	onGroups: () -> Unit,
	onNotes: () -> Unit,
	onEta: () -> Unit,
	onRevoke: () -> Unit
) {
	Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
		WebSection("Tahta yönetimi") {
			Column(Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
				WebButton("Yeniden adlandır", Icons.Filled.Edit, modifier = Modifier.fillMaxWidth(), onClick = onRename)
				WebButton("Odaya taşı", Icons.Filled.Monitor, modifier = Modifier.fillMaxWidth(), onClick = onMove)
				WebButton("Gruplar", Icons.Filled.Notifications, modifier = Modifier.fillMaxWidth(), onClick = onGroups)
				WebButton("Notlar", Icons.Filled.Edit, modifier = Modifier.fillMaxWidth(), onClick = onNotes)
				WebButton("ETA kaydından odaya taşı", Icons.Filled.RestartAlt, modifier = Modifier.fillMaxWidth(), onClick = onEta)
				WebButton("Tahtayı kaldır", Icons.Filled.Delete, tone = WebTone.Danger, modifier = Modifier.fillMaxWidth(), onClick = onRevoke)
			}
		}
		if (detail.groups.isNotEmpty()) {
			WebSection("Gruplar") {
				Text(detail.groups.joinToString(" · ") { it.name }, fontSize = 13.sp, color = palette.baseContent, modifier = Modifier.padding(12.dp))
			}
		}
		if (!device.notes.isNullOrBlank()) {
			WebSection("Tahta notları") {
				Text(device.notes ?: "", fontSize = 13.sp, color = palette.baseContent, modifier = Modifier.padding(12.dp))
			}
		}
	}
}

// MARK: formatting ------------------------------------------------------------

private fun memoryPct(t: Telemetry?): Double? {
	if (t?.memUsedMb != null && t.memTotalMb != null && t.memTotalMb > 0) {
		return (t.memUsedMb / t.memTotalMb * 100).coerceIn(0.0, 100.0)
	}
	return t?.memPct
}

private fun diskPct(t: Telemetry?): Double? {
	if (t?.diskUsedGb != null && t.diskTotalGb != null && t.diskTotalGb > 0) {
		return (t.diskUsedGb / t.diskTotalGb * 100).coerceIn(0.0, 100.0)
	}
	return t?.diskPct
}

private fun memPair(used: Double?, total: Double?): String? {
	if (used == null || total == null) return null
	return "%.1f / %.1f GB".format(used / 1024, total / 1024)
}

private fun diskPair(used: Double?, total: Double?): String? {
	if (used == null || total == null) return null
	return "%.0f / %.0f GB".format(used, total)
}

private fun durationText(sec: Double?): String {
	val s = sec?.toLong() ?: return "—"
	val days = s / 86_400
	val hours = (s % 86_400) / 3600
	val minutes = (s % 3600) / 60
	return when {
		days > 0 -> "$days gün $hours sa"
		hours > 0 -> "$hours sa $minutes dk"
		else -> "$minutes dk"
	}
}

private fun relativeDate(iso: String?): String = relativeTime(iso)

@Composable
private fun HorizontalDivider(color: Color) {
	Box(Modifier.fillMaxWidth().height(1.dp).background(color))
}
