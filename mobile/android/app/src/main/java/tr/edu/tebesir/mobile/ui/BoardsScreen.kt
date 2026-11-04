package tr.edu.tebesir.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import tr.edu.tebesir.mobile.AppViewModel
import tr.edu.tebesir.mobile.data.DeviceSummary

@Composable
fun BoardsScreen(vm: AppViewModel, onDevice: (String) -> Unit, onEnroll: () -> Unit) {
	val palette = tebesirColors()
	var query by remember { mutableStateOf("") }
	var status by remember { mutableStateOf("") }

	LaunchedEffect(query, status) {
		delay(if (query.isBlank()) 0 else 300)
		vm.loadDevices(query, status)
	}

	val items = vm.devices.items
	val counts = vm.devices.counts
	// The list is paginated; these counters must describe the whole filtered set.
	val online = counts?.online ?: items.count { it.online }
	val offline = counts?.offline ?: items.count { !it.online }
	val inUse = counts?.inUse ?: items.count { it.online && !it.telemetry?.activeUser.isNullOrBlank() }
	val updateBoards = counts?.updates ?: items.count { it.upgradableCount > 0 }
	val updatePackages = counts?.pendingUpdates ?: items.sumOf { it.upgradableCount }
	val alerts = counts?.openAlerts ?: items.sumOf { it.openAlerts }

	LazyColumn(
		contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
		verticalArrangement = Arrangement.spacedBy(12.dp)
	) {
		item {
			WebPageHeader(
				title = "Tahtalar",
				subtitle = "Okullardaki etkileşimli tahtaların anlık durumu",
				actions = {
					WebButton("Tahta ekle", Icons.Filled.Add, onClick = onEnroll)
				}
			)
		}

		item {
			WebStatusStrip(
				listOf(
					WebStatusCell("Tahta", (counts?.total ?: vm.devices.total).toString(), large = true),
					WebStatusCell("Çevrimiçi", online.toString(), large = true, tint = palette.success, dot = true),
					WebStatusCell("Çevrimdışı", offline.toString(), large = true, tint = palette.error, dot = true),
					WebStatusCell("Derste kullanımda", inUse.toString(), large = true),
					WebStatusCell("Güncelleme bekleyen", updateBoards.toString(), large = true, tint = if (updateBoards > 0) palette.info else palette.baseContent, detail = "$updatePackages paket"),
					WebStatusCell("Açık uyarı", alerts.toString(), large = true, tint = if (alerts > 0) palette.warning else palette.baseContent)
				)
			)
		}

		item {
			Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
				WebSearchField(
					value = query,
					placeholder = "Ad, makine adı, seri no veya IP",
					onValueChange = { query = it },
					modifier = Modifier.fillMaxWidth()
				)
				Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
					WebLabeledSelect(
						label = "Durum",
						options = listOf(
							"" to "Tümü",
							"online" to "Çevrimiçi",
							"offline" to "Çevrimdışı",
							"revoked" to "Kaydı iptal edildi"
						),
						value = status,
						onSelect = { status = it },
						modifier = Modifier.weight(1f)
					)
					if (query.isNotBlank() || status.isNotBlank()) {
						WebButton("Filtreleri temizle", tone = WebTone.Ghost, onClick = {
							query = ""
							status = ""
						})
					}
				}
			}
		}

		if (items.isEmpty()) {
			item {
				WebPanel {
					WebEmpty(
						if (query.isNotBlank() || status.isNotBlank()) "Filtrelerle eşleşen tahta yok"
						else "Bu okulda henüz kayıtlı tahta yok"
					)
					if (vm.devicesLoading) LoadingBox()
				}
			}
		} else {
			item {
				WebPanel {
					Row(
						Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
						verticalAlignment = Alignment.CenterVertically
					) {
						Text("Tahta", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = palette.baseContent)
						Spacer(Modifier.weight(1f))
						WebBadge(vm.devices.total.toString(), mono = true)
					}
					HorizontalDivider(color = palette.base300)
					if (vm.devicesLoading) LoadingBox()
					items.forEachIndexed { index, device ->
						BoardRow(device, onClick = { onDevice(device.id) })
						if (index < items.lastIndex) HorizontalDivider(color = palette.base300)
					}
				}
			}
			if (vm.devices.total > items.size) {
				item {
					WebNotice("${vm.devices.total} tahtadan 1–${items.size} arası")
				}
			}
		}
	}
}

@Composable
private fun BoardRow(device: DeviceSummary, onClick: () -> Unit) {
	val palette = tebesirColors()
	Row(
		Modifier
			.fillMaxWidth()
			.clickable(onClick = onClick)
			.padding(horizontal = 12.dp, vertical = 8.dp),
		verticalAlignment = Alignment.CenterVertically,
		horizontalArrangement = Arrangement.spacedBy(10.dp)
	) {
		Box(
			Modifier
				.size(8.dp)
				.clip(CircleShape)
				.background(if (device.online) palette.success else palette.error)
		)
		Column(Modifier.weight(1f)) {
			Text(device.name, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.baseContent, maxLines = 1, overflow = TextOverflow.Ellipsis)
			Text(
				listOfNotNull(device.schoolName, device.place.takeIf { it.isNotBlank() }).joinToString(" · "),
				fontSize = 11.sp,
				color = palette.baseContent.copy(alpha = 0.65f),
				maxLines = 1,
				overflow = TextOverflow.Ellipsis
			)
			val t = device.telemetry
			if (t != null) {
				Text(
					buildString {
						t.cpuPct?.let { append("CPU %${it.toInt()}  ") }
						t.memPct?.let { append("RAM %${it.toInt()}") }
						t.diskPct?.let { append("  Disk %${it.toInt()}") }
					}.trim(),
					fontSize = 11.sp,
					fontFamily = FontFamily.Monospace,
					color = palette.baseContent.copy(alpha = 0.6f)
				)
			}
			Text(
				relativeTime(device.lastSeenAt),
				fontSize = 11.sp,
				fontFamily = FontFamily.Monospace,
				color = palette.baseContent.copy(alpha = 0.5f)
			)
		}
		if (device.openAlerts > 0) {
			WebBadge(device.openAlerts.toString(), tone = palette.error, mono = true)
		}
		if (device.upgradableCount > 0) {
			WebBadge(device.upgradableCount.toString(), tone = palette.info, mono = true)
		}
	}
}
