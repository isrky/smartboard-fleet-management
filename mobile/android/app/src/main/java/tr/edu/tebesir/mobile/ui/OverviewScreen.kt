package tr.edu.tebesir.mobile.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Monitor
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.roundToInt
import kotlinx.coroutines.flow.first
import tr.edu.tebesir.mobile.AppViewModel
import tr.edu.tebesir.mobile.LiveScreen
import tr.edu.tebesir.mobile.data.Overview
import tr.edu.tebesir.mobile.data.VersionCount

@Composable
fun OverviewScreen(
	vm: AppViewModel,
	onDevice: (String) -> Unit,
	onJob: (String) -> Unit,
	onBoards: () -> Unit,
	onAlerts: () -> Unit,
	onJobs: () -> Unit,
	onEnroll: () -> Unit
) {
	val overview = vm.overview
	LaunchedEffect(Unit) { vm.loadOverview(quiet = vm.overview != null) }
	LiveEffect(vm, LiveScreen.Overview)

	val schools = vm.me?.schools.orEmpty()
	val scope = when {
		vm.me?.canManageGlobal == true -> "Tüm okullar"
		schools.size == 1 -> schools.first().name
		else -> "${schools.size} okul"
	}

	WebPage(onRefresh = { vm.loadOverview() }) {
		WebPageHeader(
			title = "Genel bakış",
			subtitle = "Ders başlamadan önce tahtaların durumu · $scope",
			actions = if ((overview?.counts?.devices ?: 0) == 0) null
			else ({ WebButton("Tüm tahtalar", Icons.Filled.Monitor, onClick = onBoards) })
		)
		when {
			overview == null -> LoadingOrError(vm.loading, "Özet yüklenemedi.") { vm.loadOverview() }
			overview.counts.devices == 0 -> WebEmptyPanel(
				"Henüz tahta eklenmedi",
				"Tahtalar, üzerlerine Tebeşir ajanı kurulup bir kayıt anahtarıyla eklendiğinde burada görünür. Önce bir kayıt anahtarı oluşturun, ardından ajanı ETAP tahtalarına kurun."
			) {
				if (vm.can("enroll")) WebButton("Tahta ekle", Icons.Filled.Add, tone = WebTone.Primary, onClick = onEnroll)
				else WebNotice("Tahta eklemek için yetkiniz yok; BT yöneticinizden kayıt anahtarı isteyin.")
			}
			else -> {
				StatusStrip(overview)
				WebColumns(listOf(2f, 1f)) {
					AttentionPanel(overview, onDevice)
					InColumn(1) { HealthPanel(overview) }
					TrendPanel(overview)
					InColumn(1) { VersionPanel(overview) }
				}
				WebColumns {
					AlertsPanel(overview, onDevice, onAlerts)
					InColumn(1) { JobsPanel(overview, onJob, onJobs) }
				}
			}
		}
	}
}

@Composable
private fun StatusStrip(overview: Overview) {
	val p = tebesirColors()
	val c = overview.counts
	val a = overview.alertCounts
	val lost = c.failedCommands + c.expiredCommands
	WebStatusStrip(
		listOf(
			WebStatusCell("Tahta", "${c.devices}", large = true),
			WebStatusCell("Çevrimiçi", "${c.online}", large = true, tint = p.success, dot = true, detail = "filonun %${(c.online * 100.0 / c.devices).roundToInt()}"),
			WebStatusCell("Çevrimdışı", "${c.offline}", large = true, tint = p.error, dot = true),
			WebStatusCell("Güncelleme bekleyen", "${c.pendingUpdates}", large = true, tint = if (c.pendingUpdates > 0) p.warning else null),
			WebStatusCell("Açık uyarı", "${c.openAlerts}", large = true, detail = "${a.critical} kritik · ${a.warning} uyarı · ${a.info} bilgi"),
			WebStatusCell("Başarısız komut", "$lost", large = true, tint = if (lost > 0) p.error else null)
		)
	)
}

@Composable
private fun AttentionPanel(overview: Overview, onDevice: (String) -> Unit) {
	val p = tebesirColors()
	WebSection("İlgilenilmesi gerekenler", trailing = { WebBadge("${overview.attention.size}", mono = true) }) {
		WebNotice(
			"Çevrimdışı tahtalar en uzun süredir görülmeyenden başlayarak; ardından disk %90 üstü veya sıcaklık 80°C üstü olanlar.",
			Modifier.padding(start = 12.dp, end = 12.dp, top = 8.dp)
		)
		if (overview.attention.isEmpty()) {
			WebEmpty("Şu an ilgilenilmesi gereken tahta yok: hepsi çevrimiçi, disk ve sıcaklık sınırların altında.")
		}
		overview.attention.forEach { device ->
			WebTableRow({ onDevice(device.id) }) {
				WebRowText(device.name, "${device.place.ifBlank { "Sınıf atanmamış" }} · ${device.schoolName}")
				Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(3.dp)) {
					if (!device.online) WebBadge("Çevrimdışı", tone = p.error)
					device.telemetry?.diskPct?.takeIf { it >= 90 }?.let { WebBadge("Disk %${it.toInt()}", tone = p.warning) }
					device.telemetry?.tempC?.takeIf { device.online && it >= 80 }?.let { WebBadge("${it.toInt()}°C", tone = p.warning) }
					WebMuted(relativeTime(device.lastSeenAt), mono = true)
				}
			}
		}
	}
}

@Composable
private fun HealthPanel(overview: Overview) {
	val p = tebesirColors()
	WebSection("Okullara göre durum") {
		if (overview.health.isEmpty()) WebEmpty("Görebildiğiniz okul yok.")
		overview.health.forEach { school ->
			WebTableRow {
				Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
					Text(school.schoolName, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = p.baseContent, maxLines = 1, overflow = TextOverflow.Ellipsis)
					if (school.total == 0) {
						WebMuted("Henüz tahta yok")
					} else {
						Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
							WebBar(school.online.toFloat() / school.total, p.primary, Modifier.weight(1f))
							WebMuted("${school.online}/${school.total} çevrimiçi", mono = true)
						}
					}
				}
				if (school.alerts > 0) WebBadge("${school.alerts} uyarı", tone = p.warning, mono = true)
			}
		}
	}
}

@Composable
private fun TrendPanel(overview: Overview) {
	val p = tebesirColors()
	val points = overview.trend
	WebSection("Son 6 saatte filo ortalaması") {
		WebNotice("15 dakikalık aralıklarla tüm tahtaların ortalaması", Modifier.padding(start = 12.dp, end = 12.dp, top = 8.dp))
		if (points.isEmpty()) {
			WebEmpty("Son 6 saatte ölçüm gelmedi.")
		} else {
			Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
				val times = points.map { it.ts }
				MetricChart("İşlemci", "%", times, points.map { it.cpuPct }, p.primary)
				MetricChart("Sıcaklık", "°C", times, points.map { it.tempC }, p.secondary)
			}
		}
	}
}

@Composable
private fun VersionPanel(overview: Overview) {
	val p = tebesirColors()
	WebSection("Sürüm dağılımı") {
		Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
			VersionList("ETAP sürümü", overview.versions.etap, overview.counts.devices, p.primary)
			VersionList("Ajan sürümü", overview.versions.agent, overview.counts.devices, p.secondary)
		}
	}
}

@Composable
private fun VersionList(title: String, versions: List<VersionCount>, total: Int, color: Color) {
	val p = tebesirColors()
	WebMuted(title)
	versions.take(6).forEach { row ->
		Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
			Text(
				row.version ?: "Bilinmiyor",
				fontSize = 12.sp,
				fontFamily = FontFamily.Monospace,
				color = p.baseContent,
				maxLines = 1,
				overflow = TextOverflow.Ellipsis,
				modifier = Modifier.width(110.dp)
			)
			WebBar(if (total > 0) row.count.toFloat() / total else 0f, color, Modifier.weight(1f))
			WebMuted("${row.count}", mono = true)
		}
	}
}

@Composable
private fun AlertsPanel(overview: Overview, onDevice: (String) -> Unit, onAlerts: () -> Unit) {
	WebSection("Son açık uyarılar", trailing = { WebButton("Tüm uyarılar", tone = WebTone.Ghost, onClick = onAlerts) }) {
		if (overview.recentAlerts.isEmpty()) WebEmpty("Açık uyarı yok.")
		overview.recentAlerts.forEach { alert ->
			WebTableRow({ onDevice(alert.deviceId) }) {
				SeverityBadge(alert.severity)
				WebRowText(alert.message, "${alert.deviceName} · ${alert.schoolName}", titleLines = 2)
				WebMuted(relativeTime(alert.openedAt), mono = true)
			}
		}
	}
}

@Composable
private fun JobsPanel(overview: Overview, onJob: (String) -> Unit, onJobs: () -> Unit) {
	WebSection("Son toplu işler", trailing = { WebButton("Tüm işler", tone = WebTone.Ghost, onClick = onJobs) }) {
		if (overview.recentJobs.isEmpty()) WebEmpty("Henüz toplu iş gönderilmedi.")
		overview.recentJobs.forEach { job ->
			WebTableRow({ onJob(job.id) }) {
				WebRowText(
					job.name.ifBlank { commandLabel(job.kind) },
					commandLabel(job.kind).takeIf { it != job.name },
					"${job.succeeded} başarılı · ${job.failed} başarısız · ${job.pending} bekliyor"
				)
				WebMuted(relativeTime(job.createdAt), mono = true)
			}
		}
	}
}
