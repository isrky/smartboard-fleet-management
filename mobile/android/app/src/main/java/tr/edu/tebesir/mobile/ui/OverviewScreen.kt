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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.WifiOff
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import tr.edu.tebesir.mobile.AppViewModel
import tr.edu.tebesir.mobile.data.DeviceSummary
import tr.edu.tebesir.mobile.data.HealthRow
import tr.edu.tebesir.mobile.data.VersionCount

@Composable
fun OverviewScreen(
	vm: AppViewModel,
	onDevice: (String) -> Unit,
	onJob: (String) -> Unit,
	onAlerts: () -> Unit,
	onJobs: () -> Unit,
	onEnroll: () -> Unit
) {
	val palette = tebesirColors()
	val overview = vm.overview

	LaunchedEffect(Unit) {
		if (vm.overview == null) vm.loadOverview()
	}

	LazyColumn(
		contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
		verticalArrangement = Arrangement.spacedBy(12.dp)
	) {
		item {
			WebPageHeader(
				title = "Genel bakış",
				subtitle = "Ders başlamadan önce tahtaların durumu · Tüm okullar"
			)
		}

		if (overview == null) {
			item { if (vm.overviewLoading) LoadingBox() else EmptyBox("Genel bakış yüklenemedi.") }
			return@LazyColumn
		}

		val counts = overview.counts
		if (counts.devices == 0) {
			item {
				WebPanel {
					Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
						Text("Henüz tahta eklenmedi", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = palette.baseContent)
						WebNotice(
							"Tahtalar, üzerlerine Tebeşir ajanı kurulup bir kayıt anahtarıyla eklendiğinde burada görünür. Önce bir kayıt anahtarı oluşturun, ardından ajanı ETAP tahtalarına kurun."
						)
						if (vm.me?.can("enroll") == true) {
							WebButton("Tahta ekle", Icons.Filled.Add, tone = WebTone.Primary, onClick = onEnroll)
						} else {
							WebNotice("Tahta eklemek için yetkiniz yok; BT yöneticinizden kayıt anahtarı isteyin.")
						}
					}
				}
			}
			return@LazyColumn
		}

		item {
			val onlinePct = if (counts.devices > 0) Math.round(counts.online * 100.0 / counts.devices) else 0
			WebStatusStrip(
				listOf(
					WebStatusCell("Tahta", counts.devices.toString(), large = true, detail = "Tüm okullar"),
					WebStatusCell("Çevrimiçi", counts.online.toString(), large = true, tint = palette.success, dot = true, detail = "filonun %$onlinePct"),
					WebStatusCell("Çevrimdışı", counts.offline.toString(), large = true, tint = palette.error, dot = true),
					WebStatusCell("Güncelleme bekleyen", counts.pendingUpdates.toString(), large = true),
					WebStatusCell(
						"Açık uyarı",
						counts.openAlerts.toString(),
						large = true,
						detail = "${overview.alertCounts.critical} kritik · ${overview.alertCounts.warning} uyarı · ${overview.alertCounts.info} bilgi"
					),
					WebStatusCell("Başarısız komut", counts.failedCommands.toString(), large = true, tint = if (counts.failedCommands > 0) palette.error else palette.success)
				)
			)
		}

		item {
			WebSection(
				"İlgilenilmesi gerekenler",
				trailing = {
					WebBadge(overview.attention.size.toString(), mono = true)
				}
			) {
				if (overview.attention.isEmpty()) {
					WebEmpty("Şu an ilgilenilmesi gereken tahta yok: hepsi çevrimiçi, disk ve sıcaklık sınırların altında.")
				} else {
					overview.attention.forEachIndexed { index, device ->
						AttentionRow(device, onDevice)
						if (index < overview.attention.lastIndex) HorizontalDivider(color = palette.base300)
					}
				}
			}
		}

		item {
			WebSection("Okullara göre durum") {
				if (overview.health.isEmpty()) {
					WebEmpty("Görebildiğiniz okul yok.")
				} else {
					overview.health.forEachIndexed { index, school ->
						SchoolHealthRow(school, onDevice = null)
						if (index < overview.health.lastIndex) HorizontalDivider(color = palette.base300)
					}
				}
			}
		}

		item {
			WebSection("Sürüm dağılımı") {
				Column(Modifier.padding(vertical = 4.dp)) {
					Text("ETAP sürümü", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = palette.baseContent.copy(alpha = 0.7f), modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp))
					if (overview.versions.etap.isEmpty()) {
						WebEmpty("Bilinmiyor")
					} else {
						overview.versions.etap.take(6).forEach { v ->
							VersionRow(v.version ?: "Bilinmiyor", v.count, counts.devices, palette.primary)
						}
					}
					HorizontalDivider(color = palette.base300, modifier = Modifier.padding(vertical = 4.dp))
					Text("Ajan sürümü", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = palette.baseContent.copy(alpha = 0.7f), modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp))
					if (overview.versions.agent.isEmpty()) {
						WebEmpty("Bilinmiyor")
					} else {
						overview.versions.agent.take(6).forEach { v ->
							VersionRow(v.version ?: "Bilinmiyor", v.count, counts.devices, palette.secondary)
						}
					}
				}
			}
		}

		item {
			WebSection(
				"Son açık uyarılar",
				trailing = {
					WebButton("Tüm uyarılar", tone = WebTone.Ghost, onClick = onAlerts)
				}
			) {
				if (overview.recentAlerts.isEmpty()) {
					WebEmpty("Açık uyarı yok.")
				} else {
					overview.recentAlerts.forEachIndexed { index, alert ->
						Row(
							Modifier
								.fillMaxWidth()
								.clickable { onDevice(alert.deviceId) }
								.padding(horizontal = 12.dp, vertical = 8.dp),
							verticalAlignment = Alignment.CenterVertically,
							horizontalArrangement = Arrangement.spacedBy(8.dp)
						) {
							SeverityBadge(alert.severity)
							Column(Modifier.weight(1f)) {
								Text(alert.message, fontSize = 13.sp, color = palette.baseContent, maxLines = 1, overflow = TextOverflow.Ellipsis)
								Text(
									"${alert.deviceName} · ${alert.schoolName}",
									fontSize = 11.sp,
									color = palette.baseContent.copy(alpha = 0.6f),
									maxLines = 1,
									overflow = TextOverflow.Ellipsis
								)
							}
							Text(relativeTime(alert.openedAt), fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent.copy(alpha = 0.5f))
						}
						if (index < overview.recentAlerts.lastIndex) HorizontalDivider(color = palette.base300)
					}
				}
			}
		}

		item {
			WebSection(
				"Son toplu işler",
				trailing = {
					WebButton("Tüm işler", tone = WebTone.Ghost, onClick = onJobs)
				}
			) {
				if (overview.recentJobs.isEmpty()) {
					WebEmpty("Henüz toplu iş gönderilmedi.")
				} else {
					overview.recentJobs.forEachIndexed { index, job ->
						Row(
							Modifier
								.fillMaxWidth()
								.clickable { onJob(job.id) }
								.padding(horizontal = 12.dp, vertical = 8.dp),
							verticalAlignment = Alignment.CenterVertically
						) {
							Column(Modifier.weight(1f)) {
								Text(job.name, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.baseContent, maxLines = 1)
								Text(
									commandLabel(job.kind),
									fontSize = 11.sp,
									color = palette.baseContent.copy(alpha = 0.6f)
								)
								if (job.total > 0) {
									Text(
										"${job.succeeded} başarılı · ${job.failed} başarısız · ${job.pending} bekliyor",
										fontSize = 11.sp,
										fontFamily = FontFamily.Monospace,
										color = palette.baseContent.copy(alpha = 0.6f)
									)
								}
							}
							Text(relativeTime(job.createdAt), fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent.copy(alpha = 0.5f))
						}
						if (index < overview.recentJobs.lastIndex) HorizontalDivider(color = palette.base300)
					}
				}
			}
		}
	}
}

@Composable
private fun AttentionRow(device: DeviceSummary, onDevice: (String) -> Unit) {
	val palette = tebesirColors()
	val t = device.telemetry
	Row(
		Modifier
			.fillMaxWidth()
			.clickable { onDevice(device.id) }
			.padding(horizontal = 12.dp, vertical = 8.dp),
		verticalAlignment = Alignment.CenterVertically,
		horizontalArrangement = Arrangement.spacedBy(8.dp)
	) {
		StatusDot(device.online)
		Column(Modifier.weight(1f)) {
			Text(device.roomName ?: device.name, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.baseContent, maxLines = 1, overflow = TextOverflow.Ellipsis)
			Text(
				if (device.roomName != null) device.name else "Sınıf atanmamış",
				fontSize = 11.sp,
				color = palette.baseContent.copy(alpha = 0.65f),
				maxLines = 1
			)
			Text(
				listOfNotNull(device.block, device.floor?.let { "$it. kat" }, device.schoolName).joinToString(" · "),
				fontSize = 11.sp,
				color = palette.baseContent.copy(alpha = 0.6f),
				maxLines = 1,
				overflow = TextOverflow.Ellipsis
			)
		}
		Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
			if (!device.online) {
				WebBadge("Çevrimdışı", tone = palette.error, icon = Icons.Filled.WifiOff)
			}
			t?.diskPct?.takeIf { it >= 90 }?.let { WebBadge("Disk %${it.toInt()}", tone = palette.warning, mono = true) }
			t?.tempC?.takeIf { it >= 80 }?.let { WebBadge("${it.toInt()}°C", tone = palette.error, mono = true) }
		}
		if (device.online) {
			WebBadge("Çevrimiçi", tone = palette.success)
		} else {
			Text(relativeTime(device.lastSeenAt), fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent.copy(alpha = 0.6f))
		}
	}
}

@Composable
private fun SchoolHealthRow(school: HealthRow, onDevice: ((String) -> Unit)?) {
	val palette = tebesirColors()
	Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp)) {
		Text(school.schoolName, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.baseContent, maxLines = 1, overflow = TextOverflow.Ellipsis)
		if (school.total == 0) {
			Text("Henüz tahta yok", fontSize = 11.sp, color = palette.baseContent.copy(alpha = 0.65f))
		} else {
			Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
				Box(
					Modifier
						.weight(1f)
						.height(6.dp)
						.clip(RoundedCornerShape(3.dp))
						.background(palette.base300)
				) {
					val fraction = (school.online.toFloat() / school.total).coerceIn(0f, 1f)
					Box(Modifier.fillMaxWidth(fraction).height(6.dp).background(palette.primary))
				}
				Text(
					"${school.online}/${school.total} çevrimiçi",
					fontSize = 11.sp,
					fontFamily = FontFamily.Monospace,
					color = palette.baseContent.copy(alpha = 0.7f)
				)
			}
		}
		if (school.alerts > 0) {
			WebBadge("${school.alerts} uyarı", tone = palette.warning, mono = true)
		}
	}
}

@Composable
private fun VersionRow(version: String, count: Int, total: Int, color: Color) {
	val palette = tebesirColors()
	Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
		Text(
			version,
			modifier = Modifier.width(88.dp),
			fontSize = 11.sp,
			fontFamily = FontFamily.Monospace,
			color = palette.baseContent,
			maxLines = 1,
			overflow = TextOverflow.Ellipsis
		)
		Spacer(Modifier.width(6.dp))
		Row(
			Modifier
				.weight(1f)
				.height(6.dp)
				.clip(RoundedCornerShape(3.dp))
				.background(palette.base300)
		) {
			val fraction = if (total > 0) (count.toFloat() / total).coerceIn(0f, 1f) else 0f
			if (fraction > 0f) {
				Box(Modifier.weight(fraction).height(6.dp).background(color))
			}
			if (fraction < 1f) {
				Box(Modifier.weight(1f - fraction).height(6.dp))
			}
		}
		Spacer(Modifier.width(6.dp))
		Text(count.toString(), fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent.copy(alpha = 0.7f))
	}
}
