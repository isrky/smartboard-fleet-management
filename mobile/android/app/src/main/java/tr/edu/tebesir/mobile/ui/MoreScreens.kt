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
import androidx.compose.material.icons.filled.Business
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.ListAlt
import androidx.compose.material.icons.filled.Logout
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.SystemUpdate
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import tr.edu.tebesir.mobile.AppViewModel
import tr.edu.tebesir.mobile.data.AuditRow
import tr.edu.tebesir.mobile.data.CommandRow
import tr.edu.tebesir.mobile.data.JobRow
import tr.edu.tebesir.mobile.data.ScriptRow
import tr.edu.tebesir.mobile.data.UserRow

@Composable
fun MoreScreen(vm: AppViewModel, onNavigate: (String) -> Unit) {
	val palette = tebesirColors()
	val me = vm.me

	LaunchedEffect(Unit) { vm.loadMore() }

	LazyColumn(
		contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
		verticalArrangement = Arrangement.spacedBy(12.dp)
	) {
		item {
			WebPageHeader(title = "Daha fazla", subtitle = "Hesap ve yönetim")
		}

		item {
			WebPanel {
				Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
					Text(me?.user?.name ?: "—", fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = palette.baseContent)
					Text(me?.user?.email ?: "", fontSize = 12.sp, color = palette.baseContent.copy(alpha = 0.65f))
					WebBadge(roleLabel(me?.user?.role ?: "viewer"), tone = palette.primary)
					WebNotice(
						"${me?.schools?.size ?: 0} okul · ${me?.schools?.joinToString(", ") { it.name } ?: ""}"
					)
				}
			}
		}

		item {
			WebSection("Yönetim") {
				Column {
					if (me?.can("enroll") == true) {
						MoreRow(Icons.Filled.Add, "Tahta ekle", "Kayıt kodu ve kurulum komutu") { onNavigate("enrollment") }
						HorizontalDivider(color = palette.base300)
					}
					MoreRow(Icons.Filled.Business, "Okullar ve sınıflar", "${vm.schools.schools.size} okul") { onNavigate("schools") }
					HorizontalDivider(color = palette.base300)
					MoreRow(Icons.Filled.SystemUpdate, "Yazılım", "${vm.software.upgradable} bekleyen güncelleme") { onNavigate("software") }
					HorizontalDivider(color = palette.base300)
					MoreRow(Icons.Filled.ListAlt, "Toplu işler", "${vm.jobs.items.size} son iş") { onNavigate("jobs") }
					if (me?.can("manage_scripts") == true || me?.can("manage_software") == true) {
						HorizontalDivider(color = palette.base300)
						MoreRow(Icons.Filled.Description, "Betikler", "${vm.scripts.size} betik") { onNavigate("scripts") }
					}
					if (me?.can("audit") == true) {
						HorizontalDivider(color = palette.base300)
						MoreRow(Icons.Filled.History, "Denetim kaydı", "${vm.audit.total} kayıt") { onNavigate("audit") }
					}
					HorizontalDivider(color = palette.base300)
					MoreRow(
						Icons.Filled.Settings,
						"Ayarlar",
						if (me?.can("manage_users") == true) "Hesap, kullanıcılar, ajan" else "Hesap ve parola"
					) { onNavigate("settings") }
				}
			}
		}

		item {
			Row(
				Modifier
					.fillMaxWidth()
					.clip(RoundedCornerShape(8.dp))
					.background(palette.base100)
					.clickable { vm.signOut() }
					.padding(14.dp),
				verticalAlignment = Alignment.CenterVertically
			) {
				Icon(Icons.Filled.Logout, contentDescription = null, tint = palette.error, modifier = Modifier.size(18.dp))
				Spacer(Modifier.width(10.dp))
				Column(Modifier.weight(1f)) {
					Text("Çıkış yap", fontSize = 14.sp, color = palette.error)
					WebNotice("Bu cihazdaki oturum silinir")
				}
				Icon(Icons.Filled.ChevronRight, contentDescription = null, tint = palette.baseContent.copy(alpha = 0.4f), modifier = Modifier.size(18.dp))
			}
		}

		item {
			WebNotice("Deneysel mobil istemci · 0.1.0")
		}
	}
}

@Composable
private fun MoreRow(icon: ImageVector, title: String, subtitle: String, onClick: () -> Unit) {
	val palette = tebesirColors()
	Row(
		Modifier
			.fillMaxWidth()
			.clickable(onClick = onClick)
			.padding(horizontal = 12.dp, vertical = 10.dp),
		verticalAlignment = Alignment.CenterVertically
	) {
		Icon(icon, contentDescription = null, tint = palette.primary, modifier = Modifier.size(18.dp))
		Spacer(Modifier.width(12.dp))
		Column(Modifier.weight(1f)) {
			Text(title, fontSize = 14.sp, fontWeight = FontWeight.Medium, color = palette.baseContent)
			Text(subtitle, fontSize = 11.sp, color = palette.baseContent.copy(alpha = 0.55f))
		}
		Icon(Icons.Filled.ChevronRight, contentDescription = null, tint = palette.baseContent.copy(alpha = 0.4f), modifier = Modifier.size(18.dp))
	}
}

@Composable
fun AuditScreen(vm: AppViewModel) {
	val palette = tebesirColors()
	var query by remember { mutableStateOf("") }
	LaunchedEffect(Unit) { if (vm.audit.items.isEmpty()) vm.loadMore() }
	val entries = vm.audit.items.filter { row ->
		query.isBlank() || listOfNotNull(row.action, row.userEmail, row.targetType, row.targetId, row.ip)
			.any { it.contains(query, ignoreCase = true) }
	}
	val last24 = entries.count { row ->
		val instant = runCatching { java.time.Instant.parse(row.ts) }.getOrNull()
		instant != null && instant.isAfter(java.time.Instant.now().minusSeconds(86_400))
	}
	val actors = entries.mapNotNull { it.userEmail }.distinct().size

	LazyColumn(
		contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
		verticalArrangement = Arrangement.spacedBy(12.dp)
	) {
		item { WebPageHeader("Denetim kaydı", "Konsolda kim, ne zaman, hangi tahtada ne yaptı") }
		item {
			WebStatusStrip(
				listOf(
					WebStatusCell("Eşleşen kayıt", vm.audit.total.toString(), large = true),
					WebStatusCell("Son 24 saat", last24.toString(), large = true),
					WebStatusCell("Farklı kullanıcı", actors.toString(), large = true)
				)
			)
		}
		item {
			Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
				WebSearchField(
					value = query,
					placeholder = "İşlem, e-posta, hedef, IP veya ayrıntı",
					onValueChange = { query = it },
					modifier = Modifier.weight(1f)
				)
				if (query.isNotBlank()) WebButton("Filtreleri temizle", tone = WebTone.Ghost) { query = "" }
			}
		}
		if (entries.isEmpty()) {
			item {
				WebPanel {
					WebEmpty("Bu filtrelerle kayıt yok")
					WebNotice("Tarih aralığını genişletin ya da filtreleri temizleyin.")
					if (vm.moreLoading) LoadingBox()
				}
			}
		} else {
			item {
				WebPanel {
					entries.forEachIndexed { index, row ->
						AuditListRow(row)
						if (index < entries.lastIndex) HorizontalDivider(color = palette.base300)
					}
				}
			}
			item { WebNotice("${vm.audit.total} kayıt") }
		}
	}
}

@Composable
private fun AuditListRow(row: AuditRow) {
	val palette = tebesirColors()
	Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp)) {
		Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
			Text(dateTime(row.ts), fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent)
			Text(relativeTime(row.ts), fontSize = 11.sp, color = palette.baseContent.copy(alpha = 0.55f))
			Spacer(Modifier.weight(1f))
			Text(row.ip ?: "—", fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent.copy(alpha = 0.55f))
		}
		Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
			WebBadge(row.action, mono = true)
			row.targetType?.let { type ->
				Text(type, fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent.copy(alpha = 0.55f))
				row.targetId?.let { id ->
					Text(id.take(12), fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent.copy(alpha = 0.7f))
				}
			}
		}
		Text(row.userEmail ?: "Sistem", fontSize = 12.sp, color = palette.baseContent.copy(alpha = 0.8f), maxLines = 1, overflow = TextOverflow.Ellipsis)
		row.details?.let { details ->
			WebNotice("Ayrıntı: ${details.toString().take(240)}")
		}
	}
}

@Composable
fun JobsScreen(vm: AppViewModel, onJob: (String) -> Unit) {
	val palette = tebesirColors()
	LaunchedEffect(Unit) { vm.loadJobs() }
	val jobs = vm.jobs.items
	val running = jobs.count { it.pending > 0 }
	val failures = jobs.count { it.failed > 0 }
	val completed = jobs.count { it.pending == 0 && it.failed == 0 }
	val waiting = jobs.sumOf { it.pending }

	LazyColumn(
		contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
		verticalArrangement = Arrangement.spacedBy(12.dp)
	) {
		item { WebPageHeader("Toplu işler", "Birden fazla tahtaya gönderilen komutlar ve tahta bazında sonuçları") }
		item {
			WebStatusStrip(
				listOf(
					WebStatusCell("Süren iş", running.toString(), large = true),
					WebStatusCell("Hatayla biten iş", failures.toString(), large = true, tint = if (failures > 0) palette.error else palette.baseContent),
					WebStatusCell("Tamamlanan iş", completed.toString(), large = true, tint = palette.success),
					WebStatusCell("Tahtayı bekleyen komut", waiting.toString(), large = true, detail = "Çevrimdışı tahtalar bağlanınca alır")
				)
			)
		}
		item {
			WebSection("Toplu işler", trailing = { WebBadge(jobs.size.toString(), mono = true) }) {
				if (jobs.isEmpty()) {
					WebEmpty("Bu filtrelerle toplu iş yok")
					WebNotice("Tahtalar sayfasında birden çok tahta seçip komut gönderdiğinizde iş burada görünür.")
					if (vm.jobsLoading) LoadingBox()
				} else {
					jobs.forEachIndexed { index, job ->
						JobListRow(job, onClick = { onJob(job.id) })
						if (index < jobs.lastIndex) HorizontalDivider(color = palette.base300)
					}
				}
			}
		}
		item { WebNotice("${jobs.size} kayıt") }
	}
}

@Composable
private fun JobListRow(job: JobRow, onClick: () -> Unit) {
	val palette = tebesirColors()
	Column(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 12.dp, vertical = 8.dp)) {
		Row(verticalAlignment = Alignment.CenterVertically) {
			Column(Modifier.weight(1f)) {
				Text(job.name, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.baseContent, maxLines = 1, overflow = TextOverflow.Ellipsis)
				Text(commandLabel(job.kind), fontSize = 11.sp, color = palette.baseContent.copy(alpha = 0.6f))
				Text(job.id.take(8), fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent.copy(alpha = 0.5f))
			}
			WebBadge(
				when {
					job.pending > 0 -> "Sürüyor"
					job.failed > 0 -> "Hatalarla tamamlandı"
					else -> "Tamamlandı"
				},
				tone = when {
					job.pending > 0 -> palette.info
					job.failed > 0 -> palette.error
					else -> palette.success
				}
			)
		}
		Text(
			"${job.total} tahta · ${job.succeeded} başarılı · ${job.failed} hatalı · ${job.pending} bekliyor",
			fontSize = 11.sp,
			fontFamily = FontFamily.Monospace,
			color = palette.baseContent.copy(alpha = 0.65f)
		)
		Text(relativeTime(job.createdAt), fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent.copy(alpha = 0.5f))
	}
}

@Composable
fun JobDetailScreen(vm: AppViewModel, jobId: String) {
	val palette = tebesirColors()
	LaunchedEffect(jobId) { vm.loadJob(jobId) }
	val detail = vm.jobDetail
	var resultFilter by remember { mutableStateOf("") }

	LazyColumn(
		contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
		verticalArrangement = Arrangement.spacedBy(12.dp)
	) {
		if (detail == null) {
			item { LoadingBox() }
			return@LazyColumn
		}
		item {
			WebPageHeader(
				detail.job.name,
				listOfNotNull(commandLabel(detail.job.kind), detail.job.createdBy ?: "Sistem", dateTime(detail.job.createdAt)).joinToString(" · ")
			)
		}
		if (vm.me?.can("command") == true) {
			item {
				Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
					if (detail.commands.any { it.status == "failed" || it.status == "expired" }) {
						WebButton("Başarısızları yeniden dene", tone = WebTone.Primary) { vm.jobAction(jobId, "retry") }
					}
					if (detail.commands.any { it.status == "queued" || it.status == "sent" }) {
						WebButton("Bekleyenleri iptal et", tone = WebTone.Danger) { vm.jobAction(jobId, "cancel") }
					}
				}
			}
		}
		item {
			WebLabeledSelect(
				label = "Sonuca göre süz",
				options = listOf(
					"" to "Tümü",
					"succeeded" to "Başarılı",
					"failed" to "Başarısız",
					"queued" to "Kuyrukta",
					"sent" to "Gönderildi",
					"expired" to "Süresi doldu"
				),
				value = resultFilter,
				onSelect = { resultFilter = it },
				modifier = Modifier.fillMaxWidth()
			)
		}
		item {
			WebSection(
				"Komut ayrıntıları",
				trailing = { WebBadge("${detail.commands.size} tahta", mono = true) }
			) {
				val shown = detail.commands.filter { resultFilter.isBlank() || it.status == resultFilter }
				if (shown.isEmpty()) {
					WebEmpty("Bu durumda tahta yok.")
				} else {
					shown.forEachIndexed { index, cmd ->
						CommandListRow(cmd)
						if (index < shown.lastIndex) HorizontalDivider(color = palette.base300)
					}
				}
			}
		}
		item { WebNotice("Sonuçlar tahtalardan geldikçe canlı güncellenir.") }
	}
}

@Composable
private fun CommandListRow(cmd: CommandRow) {
	val palette = tebesirColors()
	Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp)) {
		Row(verticalAlignment = Alignment.CenterVertically) {
			Column(Modifier.weight(1f)) {
				Text(cmd.deviceName ?: "—", fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.baseContent)
				Text(cmd.schoolName ?: "", fontSize = 11.sp, color = palette.baseContent.copy(alpha = 0.6f))
			}
			WebBadge(
				commandStatusLabel(cmd.status),
				tone = when (cmd.status) {
					"failed", "expired" -> palette.error
					"succeeded" -> palette.success
					else -> palette.baseContent.copy(alpha = 0.7f)
				}
			)
		}
		cmd.progressMessage?.let {
			Text(it, fontSize = 11.sp, color = palette.baseContent.copy(alpha = 0.6f), maxLines = 1, overflow = TextOverflow.Ellipsis)
		}
		cmd.error?.takeIf { it.isNotBlank() }?.let {
			Text(it, fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.error, maxLines = 4, overflow = TextOverflow.Ellipsis)
		}
		cmd.output?.takeIf { it.isNotBlank() }?.let {
			Text(it.trim(), fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent.copy(alpha = 0.65f), maxLines = 5, overflow = TextOverflow.Ellipsis)
		}
		Text(
			listOfNotNull(
				relativeTime(cmd.createdAt),
				cmd.finishedAt?.let { "Bitti ${relativeTime(it)}" }
			).joinToString(" · "),
			fontSize = 11.sp,
			fontFamily = FontFamily.Monospace,
			color = palette.baseContent.copy(alpha = 0.5f)
		)
	}
}

@Composable
fun ScriptsScreen(vm: AppViewModel, onScript: (String) -> Unit) {
	val palette = tebesirColors()
	LaunchedEffect(Unit) { if (vm.scripts.isEmpty()) vm.loadMore() }
	LazyColumn(
		contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
		verticalArrangement = Arrangement.spacedBy(12.dp)
	) {
		item { WebPageHeader("Betikler", "İmzalı bakım betikleri; tahtadaki ajan yalnızca sunucu anahtarıyla imzalanmış betiği çalıştırır") }
		item {
			WebSection("Betikler", trailing = { WebBadge(vm.scripts.size.toString(), mono = true) }) {
				if (vm.scripts.isEmpty()) {
					WebEmpty("Betik kitaplığı boş")
				} else {
					vm.scripts.forEachIndexed { index, script ->
						ScriptListRow(script, onClick = { onScript(script.id) })
						if (index < vm.scripts.lastIndex) HorizontalDivider(color = palette.base300)
					}
				}
			}
		}
	}
}

@Composable
private fun ScriptListRow(script: ScriptRow, onClick: () -> Unit) {
	val palette = tebesirColors()
	Column(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 12.dp, vertical = 8.dp)) {
		Row(verticalAlignment = Alignment.CenterVertically) {
			Column(Modifier.weight(1f)) {
				Text(script.name, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.baseContent)
				script.description?.let { Text(it, fontSize = 11.sp, color = palette.baseContent.copy(alpha = 0.6f), maxLines = 2, overflow = TextOverflow.Ellipsis) }
			}
			if (script.signed) WebBadge("İmzalı", tone = palette.success) else WebBadge("İmza geçersiz", tone = palette.error)
		}
		Text(
			"${script.interpreter} · v${script.version} · ${script.timeoutSec} sn · ${script.lines} satır",
			fontSize = 11.sp,
			fontFamily = FontFamily.Monospace,
			color = palette.baseContent.copy(alpha = 0.55f)
		)
	}
}

@Composable
fun ScriptDetailScreen(vm: AppViewModel, scriptId: String) {
	val palette = tebesirColors()
	LaunchedEffect(scriptId) { vm.loadScript(scriptId) }
	val script = vm.scriptDetail
	LazyColumn(
		contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
		verticalArrangement = Arrangement.spacedBy(12.dp)
	) {
		if (script == null) {
			item { LoadingBox() }
			return@LazyColumn
		}
		item { WebPageHeader(script.name, "${script.interpreter} · v${script.version} · ${script.timeoutSec} sn") }
		item {
			WebPanel {
				Text(
					script.body,
					fontSize = 12.sp,
					fontFamily = FontFamily.Monospace,
					color = palette.baseContent,
					modifier = Modifier.padding(12.dp)
				)
			}
		}
	}
}

@Composable
fun SchoolsScreen(vm: AppViewModel) {
	val palette = tebesirColors()
	LaunchedEffect(Unit) { if (vm.schools.schools.isEmpty()) vm.loadMore() }
	LazyColumn(
		contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
		verticalArrangement = Arrangement.spacedBy(12.dp)
	) {
		item { WebPageHeader("Okullar ve sınıflar", "Kapsamınızdaki okullar, sınıfları ve tahtaları") }
		item {
			WebSection("Okullar", trailing = { WebBadge(vm.schools.schools.size.toString(), mono = true) }) {
				if (vm.schools.schools.isEmpty()) {
					WebEmpty("Henüz okul yok")
					if (vm.moreLoading) LoadingBox()
				} else {
					vm.schools.schools.forEachIndexed { index, school ->
						Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
							Column(Modifier.weight(1f)) {
								Text(school.name, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.baseContent)
								Text(
									listOfNotNull(school.district, school.city).joinToString(" / "),
									fontSize = 11.sp,
									color = palette.baseContent.copy(alpha = 0.6f)
								)
							}
							WebBadge("${school.online}/${school.devices}", tone = palette.success, mono = true)
						}
						if (index < vm.schools.schools.lastIndex) HorizontalDivider(color = palette.base300)
					}
				}
			}
		}
	}
}

@Composable
fun SoftwareScreen(vm: AppViewModel) {
	val palette = tebesirColors()
	LaunchedEffect(Unit) { if (vm.software.policies.isEmpty() && vm.software.packages == 0) vm.loadMore() }
	LazyColumn(
		contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
		verticalArrangement = Arrangement.spacedBy(12.dp)
	) {
		item { WebPageHeader("Yazılım", "Tahtalardaki güncellemeler, ETAP sürümleri, kurulu paketler ve paket politikaları") }
		item {
			WebSection("Paket politikaları", trailing = { WebBadge(vm.software.policies.size.toString(), mono = true) }) {
				if (vm.software.policies.isEmpty()) {
					WebEmpty("Tanımlı paket politikası yok.")
				} else {
					vm.software.policies.forEachIndexed { index, policy ->
						Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp)) {
							Text(policy.name, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.baseContent)
							WebBadge(if (policy.enabled) "Etkin" else "Devre dışı", tone = if (policy.enabled) palette.success else null)
							if (policy.required.isNotEmpty()) Text("Zorunlu: ${policy.required.joinToString(", ")}", fontSize = 11.sp, color = palette.baseContent.copy(alpha = 0.65f))
							if (policy.forbidden.isNotEmpty()) Text("Yasaklı: ${policy.forbidden.joinToString(", ")}", fontSize = 11.sp, color = palette.error)
							policy.targetEtapVersion?.let { Text("Hedef ETAP: $it", fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent) }
						}
						if (index < vm.software.policies.lastIndex) HorizontalDivider(color = palette.base300)
					}
				}
			}
		}
	}
}

@Composable
fun UsersScreen(vm: AppViewModel) {
	val palette = tebesirColors()
	LaunchedEffect(Unit) { if (vm.users.isEmpty()) vm.loadMore() }
	LazyColumn(
		contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
		verticalArrangement = Arrangement.spacedBy(12.dp)
	) {
		item { WebPageHeader("Kullanıcılar", "Hesap, roller ve okul atamaları") }
		item {
			WebSection("Kullanıcılar", trailing = { WebBadge(vm.users.size.toString(), mono = true) }) {
				if (vm.users.isEmpty()) {
					WebEmpty("Kullanıcı bulunamadı.")
				} else {
					vm.users.forEachIndexed { index, user ->
						UserListRow(user)
						if (index < vm.users.lastIndex) HorizontalDivider(color = palette.base300)
					}
				}
			}
		}
	}
}

@Composable
private fun UserListRow(user: UserRow) {
	val palette = tebesirColors()
	Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
		Column(Modifier.weight(1f)) {
			Text(user.name, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.baseContent)
			Text(user.email, fontSize = 11.sp, color = palette.baseContent.copy(alpha = 0.6f))
		}
		WebBadge(roleLabel(user.role), tone = palette.primary)
	}
}
