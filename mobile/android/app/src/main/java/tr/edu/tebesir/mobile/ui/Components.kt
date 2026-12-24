package tr.edu.tebesir.mobile.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

val tr: Locale = Locale.forLanguageTag("tr-TR")

fun relativeTime(iso: String?): String {
	return relativeTime(parseTime(iso) ?: return "—")
}

fun relativeTime(instant: Instant): String {
	// The web console clamps clock skew to "just now" instead of showing future times.
	val diff = Duration.between(instant, Instant.now()).seconds.coerceAtLeast(0)
	return when {
		diff < 60 -> "az önce"
		diff < 3600 -> "${diff / 60} dk önce"
		diff < 86_400 -> "${diff / 3600} sa önce"
		diff < 172_800 -> "dün"
		diff < 7 * 86_400 -> "${diff / 86_400} gün önce"
		else -> format(instant, "d MMM HH:mm")
	}
}

fun parseTime(iso: String?): Instant? = iso?.let { runCatching { Instant.parse(it) }.getOrNull() }

fun format(instant: Instant, pattern: String): String =
	DateTimeFormatter.ofPattern(pattern, tr).withZone(ZoneId.systemDefault()).format(instant)

fun dateTime(iso: String?): String = parseTime(iso)?.let { format(it, "d MMM yyyy HH:mm") } ?: "—"

fun shortDate(iso: String?): String = parseTime(iso)?.let { format(it, "d MMM HH:mm") } ?: "—"

fun dayText(day: LocalDate): String = DateTimeFormatter.ofPattern("d MMM yyyy", tr).format(day)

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
	"push_file" -> "Dosya gönder"
	"play_video_url" -> "Video oynat (URL)"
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

private val weekdays = listOf("Pazar", "Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi")

/** The server counts weekdays from Sunday (0), like JavaScript. */
fun weekdayName(weekday: Int): String = weekdays.getOrElse(weekday) { "—" }

fun alertStatusLabel(status: String): String = when (status) {
	"open" -> "Açık"
	"acknowledged" -> "Onaylandı"
	"resolved" -> "Çözüldü"
	else -> status
}

fun scheduleText(frequency: String, time: String, weekday: Int?, dayOfMonth: Int?): String {
	return when (frequency) {
		"weekly" -> "${weekdayName(weekday ?: 1)} $time"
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
fun SeverityBadge(severity: String) {
	WebBadge(severityLabel(severity), tone = severityColor(severity, tebesirColors()))
}

@Composable
fun LoadingBox(modifier: Modifier = Modifier) {
	Box(modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) {
		CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 2.dp)
	}
}

/** What a page shows until its data is there: a spinner, or the failure with a retry button. */
@Composable
fun LoadingOrError(loading: Boolean, text: String, onRetry: () -> Unit) {
	if (loading) LoadingBox() else WebLoadError(text, onRetry)
}

data class ChartLine(val color: Color, val values: List<Double?>)

/**
 * Lines over time on a 0–100 scale. A missing sample breaks the line instead of dropping to zero.
 * [times] are the ISO timestamps of the values.
 */
@Composable
fun LineChart(times: List<String>, lines: List<ChartLine>, description: String, height: Dp = 150.dp) {
	val p = tebesirColors()
	val measurer = rememberTextMeasurer()
	val label = TextStyle(fontSize = 9.sp, color = p.baseContent.copy(alpha = 0.55f))
	val seconds = remember(times) { times.map { parseTime(it)?.epochSecond } }
	val start = seconds.firstNotNullOfOrNull { it } ?: return
	val span = ((seconds.lastOrNull { it != null } ?: start) - start).coerceAtLeast(1)
	val pattern = if (span > 36 * 3600) "d MMM" else "HH:mm"
	Canvas(Modifier.fillMaxWidth().height(height).semantics { contentDescription = description }) {
		val left = 26.dp.toPx()
		val bottom = size.height - 16.dp.toPx()
		val top = 6.dp.toPx()
		val width = size.width - left - 6.dp.toPx()
		fun x(second: Long) = left + width * (second - start) / span
		fun y(value: Double) = bottom - (bottom - top) * (value.coerceIn(0.0, 100.0) / 100).toFloat()
		for (mark in 0..100 step 25) {
			val at = y(mark.toDouble())
			drawLine(p.base300, Offset(left, at), Offset(left + width, at), 1.dp.toPx())
			val text = measurer.measure("$mark", label)
			drawText(text, topLeft = Offset(left - text.size.width - 4.dp.toPx(), at - text.size.height / 2f))
		}
		for (step in 0..3) {
			val second = start + span * step / 3
			val text = measurer.measure(format(Instant.ofEpochSecond(second), pattern), label)
			val at = (x(second) - text.size.width / 2f).coerceIn(left, size.width - text.size.width)
			drawText(text, topLeft = Offset(at, bottom + 3.dp.toPx()))
		}
		lines.forEach { line ->
			val path = Path()
			var open = false
			line.values.forEachIndexed { index, value ->
				val second = seconds.getOrNull(index)
				if (value == null || second == null) {
					open = false
				} else {
					if (open) path.lineTo(x(second), y(value)) else path.moveTo(x(second), y(value))
					open = true
				}
			}
			drawPath(path, line.color, style = Stroke(1.5.dp.toPx()))
		}
	}
}

/** One measured value over time, with its latest reading. */
@Composable
fun MetricChart(title: String, unit: String, times: List<String>, values: List<Double?>, color: Color) {
	val p = tebesirColors()
	val last = values.lastOrNull { it != null }
	Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
		Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
			Box(Modifier.size(8.dp).background(color, CircleShape))
			Text(title, fontSize = 12.sp, color = p.baseContent.copy(alpha = 0.7f), modifier = Modifier.weight(1f))
			last?.let { WebMuted("Şu an ${metricText(it, unit)}", mono = true) }
		}
		if (values.count { it != null } > 1) LineChart(times, listOf(ChartLine(color, values)), "$title grafiği", 120.dp)
		else WebMuted("Veri yok")
	}
}

/** Thin progress bar; [fraction] is between 0 and 1. */
@Composable
fun WebBar(fraction: Float, color: Color, modifier: Modifier = Modifier) {
	Box(modifier.height(6.dp).clip(CircleShape).background(tebesirColors().base300)) {
		Box(Modifier.fillMaxWidth(fraction.coerceIn(0f, 1f)).height(6.dp).background(color))
	}
}
