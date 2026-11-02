package tr.edu.tebesir.mobile.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import tr.edu.tebesir.mobile.data.DeviceSummary
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private val tr = Locale.forLanguageTag("tr-TR")

fun relativeTime(iso: String?): String {
	if (iso.isNullOrBlank()) return "—"
	val instant = runCatching { Instant.parse(iso) }.getOrNull() ?: return "—"
	val diff = java.time.Duration.between(instant, Instant.now()).seconds.coerceAtLeast(0)
	return when {
		diff < 60 -> "az önce"
		diff < 3600 -> "${diff / 60} dk önce"
		diff < 86_400 -> "${diff / 3600} sa önce"
		diff < 172_800 -> "dün"
		diff < 7 * 86_400 -> "${diff / 86_400} gün önce"
		else -> dateTime(iso)
	}
}

fun dateTime(iso: String?): String {
	if (iso.isNullOrBlank()) return "—"
	val instant = runCatching { Instant.parse(iso) }.getOrNull() ?: return "—"
	return DateTimeFormatter.ofPattern("d MMM yyyy HH:mm", tr)
		.withZone(ZoneId.systemDefault())
		.format(instant)
}

fun shortDate(iso: String?): String {
	if (iso.isNullOrBlank()) return "—"
	val instant = runCatching { Instant.parse(iso) }.getOrNull() ?: return "—"
	return DateTimeFormatter.ofPattern("d MMM HH:mm", tr)
		.withZone(ZoneId.systemDefault())
		.format(instant)
}

fun commandLabel(kind: String): String = when (kind) {
	"reboot" -> "Yeniden başlat"
	"shutdown" -> "Kapat"
	"lock_screen" -> "Ekranı kilitle"
	"unlock_screen" -> "Ekran kilidini aç"
	"touch_lock" -> "Dokunmatiği kilitle"
	"touch_unlock" -> "Dokunmatik kilidini aç"
	"message" -> "Ekrana mesaj"
	"screenshot" -> "Ekran görüntüsü"
	"set_volume" -> "Ses düzeyi"
	"set_brightness" -> "Parlaklık"
	"apt_install" -> "Paket kur"
	"apt_remove" -> "Paket kaldır"
	"apt_upgrade" -> "Güncelle"
	"run_script" -> "Betik çalıştır"
	"collect_logs" -> "Günlük topla"
	"wake_neighbor" -> "Komşudan uyandır"
	"agent_update" -> "Ajanı güncelle"
	"set_power_schedule" -> "Güç takvimi uygula"
	else -> kind
}

fun commandStatusLabel(status: String): String = when (status) {
	"queued" -> "Kuyrukta"
	"sent" -> "Gönderildi"
	"acked" -> "Çalışıyor"
	"succeeded" -> "Başarılı"
	"failed" -> "Başarısız"
	"expired" -> "Süresi doldu"
	"cancelled" -> "İptal edildi"
	else -> status
}

fun roleLabel(role: String): String = when (role) {
	"superadmin" -> "Süper yönetici"
	"school_admin" -> "Okul yöneticisi"
	"technician" -> "Teknisyen"
	else -> "İzleyici"
}

fun tierLabel(tier: String): String = when (tier) {
	"group" -> "Grup"
	"school" -> "Okul"
	else -> "Genel"
}

fun severityLabel(severity: String): String = when (severity) {
	"critical" -> "Kritik"
	"warning" -> "Uyarı"
	"info" -> "Bilgi"
	else -> severity
}

fun scheduleText(frequency: String, time: String, weekday: Int?, dayOfMonth: Int?): String {
	val days = listOf("Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi", "Pazar")
	return when (frequency) {
		"weekly" -> "${days.getOrElse((weekday ?: 1) - 1) { "—" }} $time"
		"monthly" -> "Ayın ${dayOfMonth ?: 1}. günü $time"
		else -> "Her gün $time"
	}
}

@Composable
fun StatusDot(online: Boolean, modifier: Modifier = Modifier) {
	val palette = tebesirColors()
	Box(
		modifier
			.size(8.dp)
			.clip(CircleShape)
			.background(if (online) palette.success else palette.error)
	)
}

@Composable
fun StatCard(
	label: String,
	value: String,
	accent: Color? = null,
	modifier: Modifier = Modifier
) {
	val palette = tebesirColors()
	Column(
		modifier
			.clip(RoundedCornerShape(8.dp))
			.background(palette.base100)
			.border(1.dp, palette.base300, RoundedCornerShape(8.dp))
			.padding(12.dp)
	) {
		Text(label, style = MaterialTheme.typography.labelSmall, color = palette.baseContent.copy(alpha = 0.7f))
		Spacer(Modifier.height(2.dp))
		Row(verticalAlignment = Alignment.CenterVertically) {
			if (accent != null) {
				Box(Modifier.size(7.dp).clip(CircleShape).background(accent))
				Spacer(Modifier.width(6.dp))
			}
			Text(
				value,
				style = MaterialTheme.typography.headlineSmall,
				fontFamily = FontFamily.Monospace,
				fontWeight = FontWeight.Medium
			)
		}
	}
}

@Composable
fun SectionTitle(text: String, modifier: Modifier = Modifier) {
	Text(
		text,
		modifier = modifier,
		style = MaterialTheme.typography.titleSmall,
		fontWeight = FontWeight.SemiBold
	)
}

@Composable
fun SeverityBadge(severity: String) {
	val palette = tebesirColors()
	WebBadge(severityLabel(severity), tone = severityColor(severity, palette))
}

@Composable
fun DeviceCard(
	device: DeviceSummary,
	onClick: () -> Unit,
	modifier: Modifier = Modifier
) {
	val palette = tebesirColors()
	Row(
		modifier
			.fillMaxWidth()
			.clip(RoundedCornerShape(8.dp))
			.background(palette.base100)
			.border(1.dp, palette.base300, RoundedCornerShape(8.dp))
			.clickable(onClick = onClick)
			.padding(12.dp),
		verticalAlignment = Alignment.CenterVertically
	) {
		StatusDot(device.online)
		Spacer(Modifier.width(10.dp))
		Column(Modifier.weight(1f)) {
			Text(device.name, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
			Text(
				listOfNotNull(device.schoolName, device.place.takeIf { it.isNotBlank() })
					.joinToString(" · "),
				style = MaterialTheme.typography.bodySmall,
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
					style = MaterialTheme.typography.labelSmall,
					fontFamily = FontFamily.Monospace,
					color = palette.baseContent.copy(alpha = 0.6f)
				)
			}
			Text(relativeTime(device.lastSeenAt), style = MaterialTheme.typography.labelSmall, color = palette.baseContent.copy(alpha = 0.5f))
		}
		if (device.openAlerts > 0) {
			WebBadge(device.openAlerts.toString(), tone = palette.error, mono = true)
		}
		if (device.upgradableCount > 0) {
			Spacer(Modifier.width(4.dp))
			WebBadge(device.upgradableCount.toString(), tone = palette.info, mono = true)
		}
	}
}

@Composable
fun LineChart(
	values: List<Float>,
	color: Color,
	modifier: Modifier = Modifier,
	height: Int = 72
) {
	Canvas(modifier.fillMaxWidth().height(height.dp)) {
		if (values.size < 2) return@Canvas
		val max = (values.maxOrNull() ?: 100f).coerceAtLeast(1f)
		val step = size.width / (values.size - 1).coerceAtLeast(1)
		val path = Path()
		values.forEachIndexed { i, v ->
			val x = i * step
			val y = size.height - (v / max).coerceIn(0f, 1f) * size.height
			if (i == 0) path.moveTo(x, y) else path.lineTo(x, y)
		}
		drawLine(
			color = color.copy(alpha = 0.18f),
			start = Offset(0f, size.height),
			end = Offset(size.width, size.height),
			strokeWidth = 1f
		)
		drawPath(path, color = color, style = Stroke(width = 2.dp.toPx()))
	}
}

@Composable
fun LoadingBox(modifier: Modifier = Modifier) {
	Box(modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) {
		CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 2.dp)
	}
}

@Composable
fun EmptyBox(text: String, modifier: Modifier = Modifier) {
	val palette = tebesirColors()
	Box(
		modifier
			.fillMaxWidth()
			.clip(RoundedCornerShape(8.dp))
			.background(palette.base100)
			.border(1.dp, palette.base300, RoundedCornerShape(8.dp))
			.padding(24.dp),
		contentAlignment = Alignment.Center
	) {
		Text(text, style = MaterialTheme.typography.bodyMedium, color = palette.baseContent.copy(alpha = 0.65f))
	}
}

@Composable
fun KeyValueRow(label: String, value: String, modifier: Modifier = Modifier) {
	val palette = tebesirColors()
	Row(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
		Text(label, style = MaterialTheme.typography.bodySmall, color = palette.baseContent.copy(alpha = 0.65f))
		Text(
			value,
			style = MaterialTheme.typography.bodySmall,
			fontFamily = FontFamily.Monospace
		)
	}
}
