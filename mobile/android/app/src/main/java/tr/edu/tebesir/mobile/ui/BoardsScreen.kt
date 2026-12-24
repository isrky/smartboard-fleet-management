package tr.edu.tebesir.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.CheckBox
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.min
import kotlin.math.roundToInt
import kotlinx.coroutines.delay
import tr.edu.tebesir.mobile.AppViewModel
import tr.edu.tebesir.mobile.DeviceQuery
import tr.edu.tebesir.mobile.LiveScreen
import tr.edu.tebesir.mobile.data.DeviceSummary

/** [narrow] is a column next to the board that is [open]. */
@Composable
fun BoardsScreen(vm: AppViewModel, onDevice: (String) -> Unit, onEnroll: () -> Unit, narrow: Boolean = false, open: String? = null) {
	val p = tebesirColors()
	// The view model remembers the last filter, so coming back to the tab shows the same list.
	var query by rememberSaveable { mutableStateOf(vm.deviceQuery.text) }
	var status by rememberSaveable { mutableStateOf(vm.deviceQuery.status) }
	var school by rememberSaveable { mutableStateOf(vm.deviceQuery.school) }
	var page by rememberSaveable { mutableIntStateOf(vm.deviceQuery.page) }
	var selecting by rememberSaveable { mutableStateOf(false) }
	var selected by rememberSaveable { mutableStateOf(listOf<String>()) }
	var sending by remember { mutableStateOf(false) }

	val filter = DeviceQuery(query.trim(), status, school, page)
	val filtered = query.isNotBlank() || status.isNotEmpty() || school.isNotEmpty()
	fun clear() {
		query = ""
		status = ""
		school = ""
		page = 1
	}
	fun stopSelecting() {
		selecting = false
		selected = emptyList()
	}

	LaunchedEffect(filter) {
		if (query.isNotBlank()) delay(300)
		vm.loadDevices(filter)
	}
	LiveEffect(vm, LiveScreen.Boards)

	val result = vm.devices
	val items = result?.items.orEmpty()
	val counts = result?.counts

	WebPage(onRefresh = { vm.loadDevices(filter) }) {
		WebPageHeader(
			title = "Tahtalar",
			subtitle = "Okullardaki etkileşimli tahtaların anlık durumu",
			actions = if (vm.can("enroll")) ({ WebButton("Tahta ekle", Icons.Filled.Add, onClick = onEnroll) }) else null
		)
		// Counts describe the whole filtered set, not just this page.
		WebStatusStrip(
			listOf(
				WebStatusCell("Tahta", "${counts?.total ?: result?.total ?: "—"}", large = true),
				WebStatusCell("Çevrimiçi", "${counts?.online ?: "—"}", large = true, tint = p.success, dot = true),
				WebStatusCell("Çevrimdışı", "${counts?.offline ?: "—"}", large = true, tint = p.error, dot = true),
				WebStatusCell("Derste kullanımda", "${counts?.inUse ?: "—"}", large = true),
				WebStatusCell("Güncelleme bekleyen", "${counts?.updates ?: "—"}", large = true, tint = p.warning.takeIf { (counts?.updates ?: 0) > 0 }),
				WebStatusCell("Disk %90 üstü", "${counts?.diskHigh ?: "—"}", large = true, tint = p.error.takeIf { (counts?.diskHigh ?: 0) > 0 })
			)
		)
		val search = @Composable { modifier: Modifier ->
			WebSearchField(
				value = query,
				placeholder = "Ad, makine adı, seri no veya IP",
				onValueChange = {
					query = it
					page = 1
				},
				modifier = modifier
			)
		}
		val wide = LocalTablet.current && !narrow
		if (!wide) search(Modifier.fillMaxWidth())
		WebFilters(onClear = if (filtered) ::clear else null) {
			if (wide) {
				Column(Modifier.width(280.dp)) {
					Text("Tahta ara", fontSize = 11.sp, color = p.baseContent.copy(alpha = 0.7f), maxLines = 1)
					Spacer(Modifier.height(3.dp))
					search(Modifier.fillMaxWidth())
				}
			}
			WebLabeledSelect(
				"Durum",
				listOf("" to "Tümü", "online" to "Çevrimiçi", "offline" to "Çevrimdışı"),
				status,
				{
					status = it
					page = 1
				},
				Modifier.width(150.dp)
			)
			val schools = vm.me?.schools.orEmpty()
			if (schools.size > 1) {
				WebLabeledSelect(
					"Okul",
					listOf("" to "Tüm okullar") + schools.map { it.id to it.name },
					school,
					{
						school = it
						page = 1
					},
					Modifier.width(170.dp)
				)
			}
		}

		when {
			result == null -> LoadingOrError(vm.loading, "Tahtalar yüklenemedi.") { vm.loadDevices(filter) }
			result.total == 0 && filtered -> WebEmptyPanel(
				"Filtrelerle eşleşen tahta yok",
				"Yukarıdaki etkin filtrelerden birini kaldırın ya da hepsini temizleyin."
			) { WebButton("Filtreleri temizle", Icons.Filled.Close, onClick = ::clear) }
			result.total == 0 -> WebEmptyPanel(
				"Henüz kayıtlı tahta yok",
				"Tahtalar, BT ekibi Pardus ETAP üzerine ajanı kurup kayıt anahtarıyla eşleştirdiğinde burada görünür."
			) { if (vm.can("enroll")) WebButton("Tahta ekle", Icons.Filled.Add, tone = WebTone.Primary, onClick = onEnroll) }
			else -> {
				if (vm.can("command")) {
					// One row: the count changes with every tap and must not move the list below.
					Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
						if (selecting) {
							WebButton("Gönder (${selected.size})", Icons.AutoMirrored.Filled.Send, tone = WebTone.Primary, enabled = selected.isNotEmpty()) { sending = true }
							WebButton("Tümünü seç", Icons.Filled.CheckBox) { selected = (selected + items.map { it.id }).distinct() }
							WebButton("Vazgeç", tone = WebTone.Ghost, onClick = ::stopSelecting)
						} else {
							WebButton("Seç", Icons.Filled.CheckBox) { selecting = true }
						}
					}
				}
				val checked = { device: DeviceSummary -> (device.id in selected).takeIf { selecting } }
				val tap = { device: DeviceSummary ->
					if (selecting) selected = selected.toggled(device.id) else onDevice(device.id)
				}
				BoxWithConstraints {
					val columns = BoardColumns.fitting(maxWidth / LocalDensity.current.fontScale.coerceAtLeast(1f), selecting)
					WebPanel {
						if (columns != null) BoardTable(items, columns, open, checked, tap)
						else items.forEach { device -> BoardRow(device, checked(device), device.id == open) { tap(device) } }
					}
				}
				WebPager("tahtadan", result.total, result.page, result.pageSize) { page = it }
			}
		}
	}

	if (sending) CommandDialog(vm, selected, onDismiss = { sending = false }, onSent = ::stopSelecting)
}

/** Columns of the web table that fit; below the last one the boards are shown as [BoardRow]. */
private enum class BoardColumns(val minWidth: Dp) {
	Full(900.dp),
	Medium(764.dp),
	Small(640.dp);

	companion object {
		fun fitting(width: Dp, selecting: Boolean): BoardColumns? = entries.firstOrNull { width >= it.minWidth + if (selecting) 32.dp else 0.dp }
	}
}

@Composable
private fun BoardTable(
	items: List<DeviceSummary>,
	columns: BoardColumns,
	open: String?,
	checked: (DeviceSummary) -> Boolean?,
	onTap: (DeviceSummary) -> Unit
) {
	val p = tebesirColors()
	val line = Modifier.fillMaxWidth().padding(horizontal = 12.dp)
	Row(line.padding(vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
		if (items.firstOrNull()?.let(checked) != null) Spacer(Modifier.width(20.dp))
		HeadCell("Durum", 88.dp)
		HeadCell("Tahta", null)
		if (columns != BoardColumns.Small) HeadCell("ETAP", 52.dp)
		HeadCell("İşlemci", 48.dp, TextAlign.End)
		if (columns != BoardColumns.Small) HeadCell("Bellek", 48.dp, TextAlign.End)
		HeadCell("Disk", 44.dp, TextAlign.End)
		HeadCell("Sıcaklık", 52.dp, TextAlign.End)
		if (columns == BoardColumns.Full) HeadCell("Oturumdaki öğretmen", 124.dp)
		HeadCell("Güncelleme", 66.dp, TextAlign.End)
		HeadCell("Son görülme", 92.dp, TextAlign.End)
	}
	HorizontalDivider(color = p.base300)
	items.forEach { device ->
		val t = device.telemetry
		Row(
			Modifier
				.then(if (device.id == open) Modifier.background(p.base200).semantics { selected = true } else Modifier)
				.clickable { onTap(device) }
				.then(line)
				.heightIn(min = 48.dp),
			verticalAlignment = Alignment.CenterVertically,
			horizontalArrangement = Arrangement.spacedBy(12.dp)
		) {
			checked(device)?.let { Box(Modifier.width(20.dp)) { WebCheck(it, device.name) } }
			Row(Modifier.scaledWidth(88.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
				StatusDot(device.online)
				Text(if (device.online) "Çevrimiçi" else "Çevrimdışı", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = p.baseContent, maxLines = 1)
			}
			Column(Modifier.weight(1f).padding(vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
				BoardName(device)
				Text(
					listOf(device.place.ifBlank { "Sınıf atanmamış" }, device.schoolName).filter { it.isNotBlank() }.joinToString(" — "),
					fontSize = 11.sp,
					color = p.baseContent.copy(alpha = 0.7f),
					maxLines = 1,
					overflow = TextOverflow.Ellipsis
				)
			}
			if (columns != BoardColumns.Small) TableCell(device.etapVersion ?: "—", 52.dp)
			NumberCell(t?.cpuPct.takeIf { device.online }, 48.dp)
			if (columns != BoardColumns.Small) NumberCell(t?.memPct.takeIf { device.online }, 48.dp)
			NumberCell(t?.diskPct, 44.dp, high = (t?.diskPct ?: 0.0) >= 90)
			NumberCell(t?.tempC.takeIf { device.online }, 52.dp, "°C", high = (t?.tempC ?: 0.0) >= 80)
			if (columns == BoardColumns.Full) {
				val user = t?.activeUser.takeIf { device.online }
				TableCell(user ?: "—", 124.dp, muted = user == null)
			}
			if (device.upgradableCount > 0) {
				Box(Modifier.scaledWidth(66.dp), contentAlignment = Alignment.CenterEnd) { WebBadge("${device.upgradableCount}", tone = p.info, mono = true) }
			} else {
				TableCell("0", 66.dp, TextAlign.End, muted = true)
			}
			TableCell(relativeTime(device.lastSeenAt), 92.dp, TextAlign.End, muted = true)
		}
		HorizontalDivider(color = p.base300)
	}
}

/** Column widths grow with the user's text size. */
@Composable
private fun Modifier.scaledWidth(width: Dp): Modifier = width(width * LocalDensity.current.fontScale.coerceAtLeast(1f))

/** Without a [width] the cell takes the room that is left. */
@Composable
private fun RowScope.HeadCell(text: String, width: Dp?, align: TextAlign = TextAlign.Start) {
	val p = tebesirColors()
	Text(
		text,
		fontSize = 11.sp,
		fontWeight = FontWeight.Medium,
		color = p.baseContent.copy(alpha = 0.6f),
		textAlign = align,
		maxLines = 1,
		overflow = TextOverflow.Ellipsis,
		modifier = if (width == null) Modifier.weight(1f) else Modifier.scaledWidth(width)
	)
}

@Composable
private fun TableCell(text: String, width: Dp, align: TextAlign = TextAlign.Start, muted: Boolean = false, tint: Color? = null) {
	val p = tebesirColors()
	Text(
		text,
		fontSize = 12.sp,
		fontFamily = FontFamily.Monospace,
		fontWeight = if (tint == null) FontWeight.Normal else FontWeight.SemiBold,
		color = tint ?: p.baseContent.copy(alpha = if (muted) 0.6f else 1f),
		textAlign = align,
		maxLines = 1,
		overflow = TextOverflow.Ellipsis,
		modifier = Modifier.scaledWidth(width)
	)
}

@Composable
private fun NumberCell(value: Double?, width: Dp, unit: String = "%", high: Boolean = false) {
	val p = tebesirColors()
	TableCell(
		value?.let { metricText(it.roundToInt().toDouble(), unit) } ?: "—",
		width,
		TextAlign.End,
		muted = value == null,
		tint = p.warning.takeIf { high && value != null }
	)
}

@Composable
private fun BoardName(device: DeviceSummary) {
	val p = tebesirColors()
	Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
		Text(
			device.name,
			fontSize = 13.sp,
			fontWeight = FontWeight.Medium,
			color = p.baseContent,
			maxLines = 1,
			overflow = TextOverflow.Ellipsis,
			modifier = Modifier.weight(1f, fill = false)
		)
		if (device.openAlerts > 0) WebBadge("${device.openAlerts}", tone = p.warning, icon = Icons.Filled.Warning)
	}
}

@Composable
private fun BoardRow(device: DeviceSummary, checked: Boolean?, open: Boolean, onClick: () -> Unit) {
	val p = tebesirColors()
	WebTableRow(onClick, open) {
		checked?.let { WebCheck(it, device.name) }
		Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
			BoardName(device)
			WebMuted(device.place.ifBlank { "Sınıf atanmamış" })
			Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
				val t = device.telemetry
				Metric("CPU", t?.cpuPct.takeIf { device.online })
				Metric("Disk", t?.diskPct, high = (t?.diskPct ?: 0.0) >= 90)
				Metric("Sıcaklık", t?.tempC.takeIf { device.online }, "°C", high = (t?.tempC ?: 0.0) >= 80)
			}
			if (device.upgradableCount > 0) WebBadge("${device.upgradableCount} güncelleme", tone = p.info, mono = true)
		}
		Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(3.dp)) {
			Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
				StatusDot(device.online)
				Text(if (device.online) "Çevrimiçi" else "Çevrimdışı", fontSize = 11.sp, fontWeight = FontWeight.Medium, color = p.baseContent)
			}
			WebMuted(relativeTime(device.lastSeenAt), mono = true)
		}
	}
}

@Composable
private fun Metric(label: String, value: Double?, unit: String = "%", high: Boolean = false) {
	val p = tebesirColors()
	Row(horizontalArrangement = Arrangement.spacedBy(3.dp)) {
		WebMuted(label)
		WebMuted(
			value?.let { metricText(it.roundToInt().toDouble(), unit) } ?: "—",
			mono = true,
			tint = if (high) p.warning else p.baseContent
		)
	}
}
