package tr.edu.tebesir.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Business
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Code
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Inventory
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.key
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import tr.edu.tebesir.mobile.AppViewModel
import tr.edu.tebesir.mobile.AuditQuery
import tr.edu.tebesir.mobile.BuildConfig
import tr.edu.tebesir.mobile.JobQuery
import tr.edu.tebesir.mobile.LiveScreen
import tr.edu.tebesir.mobile.data.JobRow

@Composable
fun MoreScreen(vm: AppViewModel, onOpen: (String) -> Unit) {
	val p = tebesirColors()
	val user = vm.me?.user
	Column(
		Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 8.dp),
		verticalArrangement = Arrangement.spacedBy(12.dp)
	) {
		WebPageHeader("Daha fazla")
		WebSection("Hesap bilgileri") {
			Row(Modifier.padding(12.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
				Box(Modifier.size(40.dp).background(p.primary.copy(alpha = 0.14f), CircleShape), contentAlignment = Alignment.Center) {
					Text(
						user?.name.orEmpty().split(" ").filter { it.isNotBlank() }.take(2).joinToString("") { it.take(1).uppercase() },
						fontSize = 14.sp,
						fontWeight = FontWeight.SemiBold,
						color = p.primary
					)
				}
				Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
					Text(user?.name.orEmpty().ifBlank { "—" }, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = p.baseContent)
					WebMuted(user?.email.orEmpty(), mono = true)
					Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
						WebBadge(roleLabel(user?.role ?: "viewer"), tone = p.primary)
						WebMuted("${vm.me?.schools.orEmpty().size} okul")
					}
				}
			}
		}
		WebSection("Filo") {
			HubRow(Icons.Filled.Business, "Okullar ve sınıflar", "Kapsamınızdaki okullar, sınıflar ve tahtalar") { onOpen("schools") }
			HubRow(Icons.Filled.Inventory, "Yazılım", "Güncellemeler, sürümler, paketler ve politikalar") { onOpen("software") }
		}
		WebSection("Operasyon") {
			HubRow(Icons.AutoMirrored.Filled.List, "Toplu işler", "Birden fazla tahtaya gönderilen komutlar") { onOpen("jobs") }
			if (vm.can("command")) HubRow(Icons.Filled.Code, "Betikler", "İmzalı bakım betikleri") { onOpen("scripts") }
			if (vm.can("audit")) HubRow(Icons.Filled.History, "Denetim kaydı", "Konsolda kim, ne zaman, ne yaptı") { onOpen("audit") }
		}
		WebSection("Yönetim") {
			if (vm.can("enroll")) HubRow(Icons.Filled.Add, "Tahta ekle", "Kayıt anahtarı ve kurulum komutu") { onOpen("enrollment") }
			HubRow(
				Icons.Filled.Settings,
				"Ayarlar",
				if (vm.can("manage_users")) "Hesap, kullanıcılar, ajan ve sürümler" else "Hesap ve parola"
			) { onOpen("settings") }
		}
		Row(verticalAlignment = Alignment.CenterVertically) {
			WebButton("Çıkış yap", Icons.AutoMirrored.Filled.Logout, tone = WebTone.Danger) { vm.signOut() }
			Spacer(Modifier.weight(1f))
			WebMuted("Sürüm ${BuildConfig.VERSION_NAME}")
		}
	}
}

@Composable
private fun HubRow(icon: ImageVector, title: String, subtitle: String, onClick: () -> Unit) {
	val p = tebesirColors()
	WebTableRow(onClick) {
		Icon(icon, contentDescription = null, tint = p.primary, modifier = Modifier.size(20.dp).align(Alignment.CenterVertically))
		WebRowText(title, subtitle)
		Icon(
			Icons.Filled.ChevronRight,
			contentDescription = null,
			tint = p.baseContent.copy(alpha = 0.35f),
			modifier = Modifier.size(18.dp).align(Alignment.CenterVertically)
		)
	}
}

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------

/** State of a whole job, as in `src/lib/components/jobs/status.ts`. */
@Composable
private fun JobStateBadge(job: JobRow) {
	val p = tebesirColors()
	when {
		job.pending > 0 -> WebBadge("Sürüyor", tone = p.info)
		job.total > 0 && job.cancelled == job.total -> WebBadge("İptal edildi")
		job.failed > 0 -> WebBadge("Hatalarla tamamlandı", tone = p.error)
		else -> WebBadge("Tamamlandı", tone = p.success)
	}
}

/** [open] is the job shown beside the list. */
@Composable
fun JobsScreen(vm: AppViewModel, onJob: (String) -> Unit, open: String? = null) {
	val p = tebesirColors()
	var kind by rememberSaveable { mutableStateOf("") }
	var status by rememberSaveable { mutableStateOf("") }
	var mine by rememberSaveable { mutableStateOf(false) }
	var page by rememberSaveable { mutableIntStateOf(1) }
	val filter = JobQuery(kind, status, mine, page)
	val filtered = kind.isNotEmpty() || status.isNotEmpty() || mine

	LaunchedEffect(filter) { vm.loadJobs(filter) }
	LiveEffect(vm, LiveScreen.Jobs)

	val result = vm.jobs
	val strip = result?.strip
	WebPage(onRefresh = { vm.loadJobs(filter) }) {
		WebPageHeader("Toplu işler", "Birden fazla tahtaya gönderilen komutlar ve tahta bazında sonuçları")
		WebStatusStrip(
			listOf(
				WebStatusCell("Süren iş", "${strip?.running ?: "—"}", large = true, tint = p.info),
				WebStatusCell("Hatayla biten iş", "${strip?.failures ?: "—"}", large = true, tint = p.error),
				WebStatusCell("Tamamlanan iş", "${strip?.completed ?: "—"}", large = true, tint = p.success),
				WebStatusCell("Tahtayı bekleyen komut", "${strip?.waiting ?: "—"}", large = true, tint = p.warning)
			)
		)
		WebFilters(
			onClear = if (!filtered) null else ({
				kind = ""
				status = ""
				mine = false
				page = 1
			})
		) {
			WebLabeledSelect(
				"Komut türü",
				listOf("" to "Tüm komutlar") + result?.kinds.orEmpty().map { it to commandLabel(it) },
				kind,
				{
					kind = it
					page = 1
				},
				Modifier.width(160.dp)
			)
			WebLabeledSelect(
				"Durum",
				listOf(
					"" to "Tüm durumlar",
					"running" to "Sürüyor",
					"completed" to "Tamamlandı",
					"failures" to "Hatalarla tamamlandı",
					"cancelled" to "İptal edildi"
				),
				status,
				{
					status = it
					page = 1
				},
				Modifier.width(160.dp)
			)
			WebToggle("Yalnızca benim başlattıklarım", mine, modifier = Modifier.align(Alignment.Bottom)) {
				mine = it
				page = 1
			}
		}
		when {
			result == null -> LoadingOrError(vm.loading, "Toplu işler yüklenemedi.") { vm.loadJobs(filter) }
			result.items.isEmpty() -> WebEmptyPanel(
				if (filtered) "Bu filtrelerle toplu iş yok" else "Henüz toplu iş gönderilmedi.",
				"Tahtalar sayfasında birden çok tahta seçip komut gönderdiğinizde iş burada görünür."
			)
			else -> {
				WebPanel {
					result.items.forEach { job ->
						WebTableRow({ onJob(job.id) }, job.id == open) {
							Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
								Row {
									WebRowText(
										job.name.ifBlank { commandLabel(job.kind) },
										commandLabel(job.kind).takeIf { it != job.name },
										"${job.createdBy ?: "Sistem"} · ${relativeTime(job.createdAt)}"
									)
								}
								Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
									WebBar(
										(job.total - job.pending).toFloat() / job.total.coerceAtLeast(1),
										if (job.failed > 0) p.error else p.primary,
										Modifier.width(90.dp)
									)
									WebMuted("${job.total - job.pending} / ${job.total} tahta bitti", mono = true)
								}
							}
							JobStateBadge(job)
						}
					}
				}
				WebPager("kayıttan", result.total, result.page, result.pageSize) { page = it }
			}
		}
	}
}

private fun argLabel(key: String): String = when (key) {
	"title" -> "Başlık"
	"body" -> "Mesaj"
	"style" -> "Görünüm"
	"durationSec" -> "Süre (saniye)"
	"delaySec" -> "Gecikme (saniye)"
	"pct" -> "Yüzde"
	"packages" -> "Paketler"
	"scriptId" -> "Betik"
	"version" -> "Sürüm"
	"interpreter" -> "Yorumlayıcı"
	"timeoutSec" -> "Zaman aşımı (sn)"
	"sinceHours" -> "Son kaç saat"
	"macs" -> "MAC adresleri"
	"fileName", "name" -> "Dosya"
	"url" -> "Video bağlantısı"
	"loop" -> "Döngü"
	"volume" -> "Ses düzeyi"
	else -> key
}

@Composable
fun JobDetailScreen(vm: AppViewModel, jobId: String, onDevice: (String) -> Unit) {
	val p = tebesirColors()
	var asking by remember { mutableStateOf<String?>(null) }
	LaunchedEffect(jobId) { vm.loadJob(jobId) }
	LiveEffect(vm, LiveScreen.Job)

	// Another job may still be loaded from the previous page.
	val detail = vm.jobDetail?.takeIf { it.job.id == jobId }
	val job = detail?.job
	val commands = detail?.commands.orEmpty()
	val waiting = commands.count { it.status == "queued" || it.status == "sent" }

	WebLazyPage(onRefresh = { vm.loadJob(jobId) }) {
		item {
			WebPageHeader(
				job?.name?.ifBlank { null } ?: job?.let { commandLabel(it.kind) } ?: "Toplu iş",
				job?.let { "${commandLabel(it.kind)} · ${it.createdBy ?: "Sistem"} · ${relativeTime(it.createdAt)}" }
			)
			Spacer(Modifier.height(12.dp))
		}
		if (job == null) {
			item { LoadingOrError(vm.loading, "İş yüklenemedi.") { vm.loadJob(jobId) } }
			return@WebLazyPage
		}
		item {
			Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
				WebStatusStrip(
					listOf(
						WebStatusCell("Hedef tahta", "${job.total}", large = true),
						WebStatusCell("Başarılı", "${job.succeeded}", large = true, tint = p.success),
						WebStatusCell("Başarısız", "${job.failed}", large = true, tint = p.error),
						WebStatusCell("Süren veya bekleyen", "${job.pending}", large = true, tint = p.warning)
					)
				)
				if (vm.can("command") && (job.failed > 0 || waiting > 0)) {
					WebActions {
						if (job.failed > 0) WebButton("Başarısızları yeniden dene", Icons.Filled.Refresh, enabled = !vm.busy) { asking = "retry" }
						if (waiting > 0) WebButton("Bekleyenleri iptal et", Icons.Filled.Close, tone = WebTone.Danger, enabled = !vm.busy) { asking = "cancel" }
					}
				}
				if (job.summary.isNotEmpty()) {
					WebSection("Komut ayrıntıları") { WebKVRows(job.summary.map { Triple(argLabel(it.key), it.value, true) }) }
				}
				Text("Komutlar", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = p.baseContent)
			}
			Spacer(Modifier.height(8.dp))
			HorizontalDivider(color = p.base300)
		}
		if (commands.isEmpty()) item { WebEmpty("Bu durumda tahta yok.") }
		items(commands, key = { it.id }) { command ->
			WebTableRow(command.deviceId?.let { id -> { onDevice(id) } }) {
				Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
					Text(command.deviceName ?: "—", fontSize = 13.sp, fontWeight = FontWeight.Medium, color = p.baseContent)
					WebMuted(command.schoolName.orEmpty())
					command.progressMessage?.takeIf { it.isNotBlank() }?.let { WebMuted(it) }
					command.error?.takeIf { it.isNotBlank() }?.let { Clipped(it, p.error, 4) }
					command.output?.trim()?.takeIf { it.isNotBlank() }?.let { Clipped(it, p.baseContent.copy(alpha = 0.65f), 6) }
				}
				CommandStatusBadge(command.status)
			}
		}
	}

	ConfirmDialog(
		asking,
		title = { if (it == "retry") "Başarısız tahtalara yeniden gönder" else "Bekleyen komutları iptal et" },
		message = {
			if (it == "retry") "${commandLabel(job?.kind.orEmpty())} komutu, başarısız olan veya süresi dolan ${job?.failed ?: 0} tahtaya yeni bir iş olarak gönderilecek. Başarılı tahtalar etkilenmez."
			else "Henüz tahtada çalışmaya başlamamış $waiting komut iptal edilecek. Çalışmakta olanlar ve bitenler etkilenmez. Bu işlem geri alınamaz."
		},
		confirmLabel = if (asking == "cancel") "İptal et" else "Yeniden gönder",
		destructive = asking == "cancel",
		onDismiss = { asking = null }
	) { vm.jobAction(jobId, it) }
}

@Composable
private fun Clipped(text: String, color: Color, lines: Int) {
	Text(text, fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = color, maxLines = lines, overflow = TextOverflow.Ellipsis)
}

@Composable
fun CommandStatusBadge(status: String) {
	val p = tebesirColors()
	WebBadge(
		commandStatusLabel(status),
		tone = when (status) {
			"succeeded" -> p.success
			"failed", "expired" -> p.error
			"acked", "sent" -> p.info
			else -> null
		}
	)
}

// ---------------------------------------------------------------------------
// Audit log
// ---------------------------------------------------------------------------

@Composable
fun AuditScreen(vm: AppViewModel, onDevice: (String) -> Unit, onJob: (String) -> Unit) {
	val p = tebesirColors()
	var text by rememberSaveable { mutableStateOf("") }
	var user by rememberSaveable { mutableStateOf("") }
	var action by rememberSaveable { mutableStateOf("") }
	var target by rememberSaveable { mutableStateOf("") }
	var from by rememberSaveable { mutableStateOf("") }
	var to by rememberSaveable { mutableStateOf("") }
	var page by rememberSaveable { mutableIntStateOf(1) }
	val filter = AuditQuery(text.trim(), user, action, target, from, to, page)
	val filtered = filter.copy(page = 1) != AuditQuery()

	LaunchedEffect(filter) {
		if (text.isNotBlank()) delay(300)
		vm.loadAudit(filter)
	}

	val result = vm.audit
	val options = result?.options
	WebPage(onRefresh = { vm.loadAudit(filter) }) {
		WebPageHeader("Denetim kaydı", "Konsolda kim, ne zaman, hangi tahtada ne yaptı")
		WebStatusStrip(
			listOf(
				WebStatusCell("Eşleşen kayıt", "${result?.strip?.total ?: "—"}", large = true),
				WebStatusCell("Son 24 saat", "${result?.strip?.last24h ?: "—"}", large = true),
				WebStatusCell("Farklı kullanıcı", "${result?.strip?.actors ?: "—"}", large = true)
			)
		)
		WebSearchField(
			text,
			"İşlem, e-posta, hedef, IP veya ayrıntı",
			{
				text = it
				page = 1
			},
			Modifier.fillMaxWidth()
		)
		WebFilters(
			onClear = if (!filtered) null else ({
				text = ""
				user = ""
				action = ""
				target = ""
				from = ""
				to = ""
				page = 1
			})
		) {
			WebLabeledSelect(
				"Kullanıcı",
				listOf("" to "Tüm kullanıcılar") + options?.users.orEmpty().map { it.id to it.name.ifBlank { it.email } },
				user,
				{
					user = it
					page = 1
				},
				Modifier.width(160.dp)
			)
			WebLabeledSelect(
				"İşlem grubu",
				listOf("" to "Tüm işlemler") + options?.actions.orEmpty().map { it to "$it.*" },
				action,
				{
					action = it
					page = 1
				},
				Modifier.width(160.dp)
			)
			WebLabeledSelect(
				"Hedef türü",
				listOf("" to "Tüm hedefler") + options?.targetTypes.orEmpty().map { it to it },
				target,
				{
					target = it
					page = 1
				},
				Modifier.width(160.dp)
			)
			WebField("Başlangıç") {
				WebDayField("Başlangıç", from) {
					from = it
					page = 1
				}
			}
			WebField("Bitiş") {
				WebDayField("Bitiş", to) {
					to = it
					page = 1
				}
			}
		}
		when {
			result == null -> LoadingOrError(vm.loading, "Denetim kaydı yüklenemedi.") { vm.loadAudit(filter) }
			result.items.isEmpty() -> WebEmptyPanel(
				if (filtered) "Bu filtrelerle kayıt yok" else "Henüz kayıt yok",
				if (filtered) "Tarih aralığını genişletin ya da filtreleri temizleyin." else null
			)
			else -> {
				WebPanel {
					result.items.forEach { entry ->
						val open: (() -> Unit)? = entry.targetId?.let { id ->
							when (entry.targetType) {
								"device" -> ({ onDevice(id) })
								"job" -> ({ onJob(id) })
								else -> null
							}
						}
						WebTableRow(open) {
							Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
								Text(entry.userEmail ?: "Sistem", fontSize = 12.sp, color = p.baseContent, maxLines = 1, overflow = TextOverflow.Ellipsis)
								WebBadge(entry.action, mono = true)
								WebMuted("${dateTime(entry.ts)} · ${relativeTime(entry.ts)}", mono = true)
							}
							Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(2.dp)) {
								WebMuted(entry.targetType ?: "—", mono = true)
								entry.targetId?.let { WebMuted(it.take(8), mono = true, tint = if (open != null) p.primary else null) }
								WebMuted(entry.ip ?: "—", mono = true)
							}
						}
					}
				}
				WebPager("kayıttan", result.total, result.page, result.pageSize) { page = it }
			}
		}
	}
}
