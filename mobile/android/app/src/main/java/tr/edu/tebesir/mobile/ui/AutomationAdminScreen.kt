package tr.edu.tebesir.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Repeat
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import tr.edu.tebesir.mobile.AppViewModel
import tr.edu.tebesir.mobile.data.AutomationRow
import tr.edu.tebesir.mobile.data.DayPlan
import tr.edu.tebesir.mobile.data.PowerSchedule
import tr.edu.tebesir.mobile.data.ScheduleRow
import tr.edu.tebesir.mobile.data.ScheduleWinner

private val json = Json { ignoreUnknownKeys = true }

@Composable
fun AutomationAdminScreen(vm: AppViewModel, initialTab: Int = 0) {
	val palette = tebesirColors()
	var tab by remember { mutableStateOf(initialTab) }
	var editAutomation by remember { mutableStateOf<AutomationRow?>(null) }
	var newAutomation by remember { mutableStateOf(false) }
	var deleteAutomation by remember { mutableStateOf<AutomationRow?>(null) }
	var editSchedule by remember { mutableStateOf<ScheduleRow?>(null) }
	var newSchedule by remember { mutableStateOf(false) }
	var deleteSchedule by remember { mutableStateOf<ScheduleRow?>(null) }
	var effectiveBoard by remember { mutableStateOf("") }

	LaunchedEffect(Unit) {
		vm.loadAutomation()
		vm.loadAutomationOptions()
		vm.loadScheduleOptions()
	}

	val enabled = vm.automations.count { it.enabled }
	val disabled = vm.automations.count { !it.enabled }
	val failing = vm.automations.count { it.lastError != null }
	val schedules = vm.schedules
	val schedulesTab = tab == 1

	LazyColumn(
		contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
		verticalArrangement = Arrangement.spacedBy(12.dp)
	) {
		item {
			WebPageHeader(
				title = "Otomasyonlar",
				subtitle = "Zamanlanmış tekrarlayan komutlar ve güç takvimleri",
				actions = {
					if (schedulesTab) {
						WebButton("Yeni takvim", Icons.Filled.Add, tone = WebTone.Primary) { newSchedule = true }
					} else {
						WebButton("Yeni otomasyon", Icons.Filled.Add, tone = WebTone.Primary) { newAutomation = true }
					}
				}
			)
		}

		item {
			WebTabBar(
				listOf(
					WebTabItem("automations", "Komut otomasyonları", Icons.Filled.Repeat, vm.automations.size),
					WebTabItem("schedules", "Güç takvimleri", Icons.Filled.CalendarMonth, schedules.size)
				),
				if (schedulesTab) "schedules" else "automations"
			) { tab = if (it == "schedules") 1 else 0 }
		}

		if (schedulesTab) {
			item {
				WebStatusStrip(
					listOf(
						WebStatusCell("Grup", schedules.count { it.tier == "group" }.toString(), large = true),
						WebStatusCell("Okul", schedules.count { it.tier == "school" }.toString(), large = true),
						WebStatusCell("Genel", schedules.count { it.tier == "global" }.toString(), large = true),
						WebStatusCell("Devre dışı", schedules.count { !it.enabled }.toString(), large = true)
					)
				)
			}
			item {
				Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
					Text("Hangi takvim geçerli?", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = palette.baseContent.copy(alpha = 0.7f))
					Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
						WebBadge("Grup")
						Text("›", color = palette.baseContent.copy(alpha = 0.5f))
						WebBadge("Okul")
						Text("›", color = palette.baseContent.copy(alpha = 0.5f))
						WebBadge("Genel")
					}
					WebNotice("Bir tahtaya önce üyesi olduğu grubun takvimi, yoksa okulunun takvimi, o da yoksa genel takvim uygulanır. Aynı düzeyde birden çok takvim varsa en yeni oluşturulan geçerlidir.")
				}
			}

			item {
				WebSection("Tahta için geçerli takvim") {
					Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
						WebNotice("Bir tahtanın hangi takvimi aldığını ve hangilerinin geçersiz kaldığını görün.")
						val boards = vm.scheduleOptions?.boards ?: emptyList()
						WebLabeledSelect(
							label = "Tahta",
							options = listOf("" to "Tahta seçin") + boards.map { it.id to "${it.name} · ${it.schoolName}" },
							value = effectiveBoard,
							onSelect = {
								effectiveBoard = it
								vm.loadEffectiveSchedule(it)
							},
							modifier = Modifier.fillMaxWidth()
						)
						vm.effectiveSchedule?.let { eff ->
							HorizontalDivider(color = palette.base300)
							Text(
								listOfNotNull(eff.device.name, eff.device.roomName, eff.device.schoolName).joinToString(" · "),
								fontSize = 13.sp,
								fontWeight = FontWeight.Medium,
								color = palette.baseContent
							)
							if (eff.groups.isNotEmpty()) {
								Text("Gruplar: ${eff.groups.joinToString(", ") { it.name }}", fontSize = 11.sp, color = palette.baseContent.copy(alpha = 0.6f))
							} else {
								WebNotice("Hiçbir gruba üye değil")
							}
							if (eff.winner != null) {
								Text("Uygulanan takvim", fontSize = 11.sp, color = palette.baseContent.copy(alpha = 0.7f))
								Text(eff.winner.name, fontSize = 14.sp, fontWeight = FontWeight.Medium, color = palette.baseContent)
								WebBadge("${tierLabel(eff.winner.tier)} düzeyinden")
								ScheduleMini(eff.winner.schedule)
							} else {
								WebAlert("Bu tahtaya uygulanan etkin bir takvim yok; tahta kendiliğinden açılıp kapanmaz.", palette.warning)
							}
							if (eff.shadowed.isNotEmpty()) {
								Text("Geçersiz kalan takvimler", fontSize = 11.sp, color = palette.baseContent.copy(alpha = 0.7f))
								Text(eff.shadowed.joinToString(" · ") { it.name }, fontSize = 11.sp, color = palette.baseContent.copy(alpha = 0.55f))
							}
						}
					}
				}
			}

			item {
				WebSection(
					"Güç takvimleri",
					trailing = { WebBadge(schedules.size.toString(), mono = true) }
				) {
					if (schedules.isEmpty()) {
						WebEmpty("Henüz güç takvimi yok.")
						Column(Modifier.padding(horizontal = 12.dp, vertical = 4.dp)) {
							WebNotice("Takvimi olmayan tahtalar kendiliğinden açılıp kapanmaz. Tüm okullar için genel bir takvimle başlayın.")
							Spacer(Modifier.height(6.dp))
							WebButton("Yeni takvim", Icons.Filled.Add, tone = WebTone.Primary) { newSchedule = true }
						}
					} else {
						schedules.sortedBy { listOf("group", "school", "global").indexOf(it.tier) }.forEachIndexed { index, row ->
							ScheduleListRow(
								row = row,
								onToggle = { vm.toggleSchedule(row.id, it) },
								onEdit = { editSchedule = row },
								onDelete = { deleteSchedule = row }
							)
							if (index < schedules.lastIndex) HorizontalDivider(color = palette.base300)
						}
					}
				}
			}
			item { WebNotice("Her değişiklik çevrimiçi tahtalara hemen gönderilir; çevrimdışı tahtalar yeniden bağlandıklarında alır.") }
		} else {
			item {
				WebStatusStrip(
					listOf(
						WebStatusCell("Otomasyon", vm.automations.size.toString(), large = true),
						WebStatusCell("Etkin", enabled.toString(), large = true, tint = palette.success),
						WebStatusCell("Pasif", disabled.toString(), large = true),
						WebStatusCell("Son çalışma hatalı", failing.toString(), large = true, tint = if (failing > 0) palette.error else palette.baseContent)
					)
				)
			}

			item {
				WebSection(
					"Otomasyonlar",
					trailing = { WebBadge(vm.automations.size.toString(), mono = true) }
				) {
					if (vm.automations.isEmpty()) {
						WebEmpty("Henüz otomasyon yok")
						Column(Modifier.padding(horizontal = 12.dp, vertical = 4.dp)) {
							WebNotice("Örneğin tüm tahtalar için haftalık paket güncellemesi gibi tekrarlayan bir komut zamanlayın.")
							Spacer(Modifier.height(6.dp))
							WebButton("Yeni otomasyon", Icons.Filled.Add, tone = WebTone.Primary) { newAutomation = true }
						}
					} else {
						vm.automations.forEachIndexed { index, row ->
							AutomationListRow(
								row = row,
								onToggle = { vm.toggleAutomation(row.id, it) },
								onRun = { vm.runAutomation(row.id) },
								onEdit = { editAutomation = row },
								onDelete = { deleteAutomation = row }
							)
							if (index < vm.automations.lastIndex) HorizontalDivider(color = palette.base300)
						}
					}
				}
			}
			item { WebNotice("Çalışmalar normal işler olarak oluşturulur. Çevrimdışı tahtalar komutu yeniden bağlandıklarında, komutun kuyruk süresi içinde alır.") }
		}
	}

	if (newAutomation) AutomationDialog(vm, null, { newAutomation = false })
	editAutomation?.let { AutomationDialog(vm, it, { editAutomation = null }) }
	deleteAutomation?.let { row ->
		ConfirmDelete("“${row.name}” otomasyonunu sil", "Zamanlama silinir. Daha önce gönderilen komutlar etkilenmez.", { deleteAutomation = null }) {
			vm.deleteAutomation(row.id)
			deleteAutomation = null
		}
	}
	if (newSchedule) ScheduleDialog(vm, null, { newSchedule = false })
	editSchedule?.let { ScheduleDialog(vm, it, { editSchedule = null }) }
	deleteSchedule?.let { row ->
		ConfirmDelete("“${row.name}” takvimini sil", "Takvim silinir ve çevrimiçi tahtalara yeni ayar hemen gönderilir. Bu işlem geri alınamaz.", { deleteSchedule = null }) {
			vm.deleteSchedule(row.id)
			deleteSchedule = null
		}
	}
}

@Composable
private fun AutomationListRow(
	row: AutomationRow,
	onToggle: (Boolean) -> Unit,
	onRun: () -> Unit,
	onEdit: () -> Unit,
	onDelete: () -> Unit
) {
	val palette = tebesirColors()
	Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp)) {
		Row(verticalAlignment = Alignment.CenterVertically) {
			Column(Modifier.weight(1f)) {
				Text(row.name, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.baseContent)
				Text(row.timezone, fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent.copy(alpha = 0.55f))
			}
			if (row.manageable) {
				WebToggle(checked = row.enabled, onChange = onToggle)
			} else {
				WebBadge(if (row.enabled) "Etkin" else "Pasif")
			}
		}
		Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
			WebBadge(commandLabel(row.kind))
			WebBadge(row.targetName ?: "Tüm tahtalar")
		}
		Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
			Text("◷", fontSize = 11.sp, color = palette.baseContent.copy(alpha = 0.6f))
			Text(scheduleText(row.frequency, row.time, row.weekday, row.dayOfMonth), fontSize = 12.sp, color = palette.baseContent)
		}
		Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
			Text(
				if (row.enabled && row.nextRunAt != null) "Sonraki: ${dateTime(row.nextRunAt)}" else "Sonraki: —",
				fontSize = 11.sp,
				fontFamily = FontFamily.Monospace,
				color = palette.baseContent.copy(alpha = 0.6f)
			)
			Text(
				if (row.lastRunAt != null) "Son çalışma: ${relativeTime(row.lastRunAt)}" else "Hiç çalışmadı",
				fontSize = 11.sp,
				color = palette.baseContent.copy(alpha = 0.55f)
			)
		}
		row.lastError?.let {
			Text(it, fontSize = 11.sp, color = palette.error, maxLines = 2, overflow = TextOverflow.Ellipsis)
		}
		if (row.manageable) {
			Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
				WebButton("Şimdi çalıştır", Icons.Filled.PlayArrow, tone = WebTone.Ghost, onClick = onRun)
				WebButton("Düzenle", Icons.Filled.Edit, tone = WebTone.Ghost, onClick = onEdit)
				WebButton("Sil", Icons.Filled.Delete, tone = WebTone.Danger, onClick = onDelete)
			}
		}
	}
}

@Composable
private fun ScheduleListRow(
	row: ScheduleRow,
	onToggle: (Boolean) -> Unit,
	onEdit: () -> Unit,
	onDelete: () -> Unit
) {
	val palette = tebesirColors()
	Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp)) {
		Row(verticalAlignment = Alignment.CenterVertically) {
			Column(Modifier.weight(1f)) {
				Text(row.name, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.baseContent)
				Text("${tierLabel(row.tier)} · ${row.targetName ?: "Tüm okullar"}", fontSize = 11.sp, color = palette.baseContent.copy(alpha = 0.6f))
			}
			if (row.manageable) {
				WebToggle(checked = row.enabled, onChange = onToggle)
			} else {
				WebBadge(if (row.enabled) "Etkin" else "Devre dışı", tone = if (row.enabled) palette.success else null)
			}
		}
		ScheduleMini(row.schedule)
		val holidays = scheduleHolidayCount(row.schedule)
		Text("$holidays tatil günü", fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent.copy(alpha = 0.55f))
		if (row.manageable) {
			Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
				WebButton("Düzenle", Icons.Filled.Edit, tone = WebTone.Ghost, onClick = onEdit)
				WebButton("Sil", Icons.Filled.Delete, tone = WebTone.Danger, onClick = onDelete)
			}
		}
	}
}

private fun scheduleHolidayCount(element: JsonElement?): Int =
	runCatching { json.decodeFromJsonElement(PowerSchedule.serializer(), element ?: return 0).holidays.size }.getOrDefault(0)

@Composable
private fun ConfirmDelete(title: String, body: String, onDismiss: () -> Unit, onConfirm: () -> Unit) {
	androidx.compose.material3.AlertDialog(
		onDismissRequest = onDismiss,
		title = { Text(title) },
		text = { Text(body) },
		confirmButton = { TextButton(onClick = onConfirm) { Text("Sil", color = tebesirColors().error) } },
		dismissButton = { TextButton(onClick = onDismiss) { Text("Vazgeç") } }
	)
}

@Composable
private fun ScheduleMini(element: JsonElement?) {
	val palette = tebesirColors()
	val s = runCatching { json.decodeFromJsonElement(PowerSchedule.serializer(), element ?: return) }.getOrNull() ?: return
	val days = s.days.sortedBy { WEEK_ORDER.indexOf(it.weekday).let { i -> if (i < 0) 9 else i } }
	val summary = days.groupBy { it.on to it.off }.map { (pair, list) ->
		val names = list.joinToString(", ") { dayName(it.weekday) }
		when {
			pair.first == null && pair.second == null -> "$names kapalı"
			pair.first == null -> "$names yalnızca ${pair.second} kapat"
			pair.second == null -> "$names yalnızca ${pair.first} aç"
			else -> "$names ${pair.first}–${pair.second}"
		}
	}.joinToString(" · ")
	Text(
		summary.ifBlank { "Program tanımsız" },
		style = MaterialTheme.typography.labelSmall,
		fontFamily = FontFamily.Monospace,
		color = palette.baseContent.copy(alpha = 0.6f)
	)
}

@Composable
private fun AutomationDialog(vm: AppViewModel, row: AutomationRow?, onDismiss: () -> Unit) {
	val options = vm.automationOptions
	var name by remember { mutableStateOf(row?.name ?: "") }
	var kind by remember { mutableStateOf(row?.kind ?: "reboot") }
	var targetKind by remember { mutableStateOf(row?.targetKind ?: "all") }
	var schoolId by remember { mutableStateOf("") }
	var groupId by remember { mutableStateOf("") }
	var frequency by remember { mutableStateOf(row?.frequency ?: "daily") }
	var time by remember { mutableStateOf(row?.time ?: "03:00") }
	var weekday by remember { mutableStateOf((row?.weekday ?: 1).toString()) }
	var dayOfMonth by remember { mutableStateOf((row?.dayOfMonth ?: 1).toString()) }
	var enabled by remember { mutableStateOf(row?.enabled ?: true) }
	var messageTitle by remember { mutableStateOf("Duyuru") }
	var messageBody by remember { mutableStateOf("") }
	var pct by remember { mutableStateOf("50") }
	var packages by remember { mutableStateOf("") }
	var scriptId by remember { mutableStateOf("") }
	var version by remember { mutableStateOf("") }
	var sinceHours by remember { mutableStateOf("24") }
	var macs by remember { mutableStateOf("") }
	var delaySec by remember { mutableStateOf("0") }

	val schoolOptions = options?.schools ?: emptyList()
	val groupOptions = options?.groups ?: emptyList()
	val scriptOptions = options?.scripts ?: emptyList()
	val releaseOptions = options?.releases ?: emptyList()

	FormDialog(
		title = if (row == null) "Yeni otomasyon" else "Otomasyonu düzenle",
		onDismiss = onDismiss,
		saving = vm.busy,
		onSave = {
			val args = buildJsonObject {
				when (kind) {
					"message" -> {
						put("title", messageTitle)
						put("body", messageBody)
						put("style", "toast")
						put("durationSec", 15)
					}
					"set_volume", "set_brightness" -> put("pct", pct.toIntOrNull() ?: 50)
					"apt_install", "apt_remove", "apt_upgrade" -> put("packages", buildJsonArray {
						packages.split(",", " ").map { it.trim() }.filter { it.isNotBlank() }.forEach { add(it) }
					})
					"run_script" -> put("scriptId", scriptId)
					"agent_update" -> put("version", version)
					"collect_logs" -> put("sinceHours", sinceHours.toIntOrNull() ?: 24)
					"wake_neighbor" -> put("macs", buildJsonArray {
						macs.split(",", " ").map { it.trim() }.filter { it.isNotBlank() }.forEach { add(it) }
					})
					"reboot", "shutdown" -> put("delaySec", delaySec.toIntOrNull() ?: 0)
				}
			}
			val target = buildJsonObject {
				put("kind", targetKind)
				if (targetKind == "school") put("schoolId", schoolId)
				if (targetKind == "group") put("groupId", groupId)
			}
			val body = buildJsonObject {
				put("name", name)
				put("kind", kind)
				put("args", args)
				put("target", target)
				put("schedule", buildJsonObject {
					put("frequency", frequency)
					put("time", time)
					if (frequency == "weekly") put("weekday", weekday.toIntOrNull() ?: 1)
					if (frequency == "monthly") put("dayOfMonth", dayOfMonth.toIntOrNull() ?: 1)
				})
				put("enabled", enabled)
			}.toString()
			vm.saveAutomation(row?.id, body) { onDismiss() }
		},
		content = {
			FormText("Ad", name, { name = it })
			FormChoice(
				"Komut",
				((options?.kinds ?: emptyList()).ifEmpty { listOf("reboot", "shutdown", "message", "screenshot", "lock_screen", "unlock_screen") })
					.map { it to commandLabel(it) },
				kind
			) { kind = it }
			FormChoice("Hedef", listOf("all" to "Tüm tahtalar", "school" to "Okul", "group" to "Grup"), targetKind) { targetKind = it }
			if (targetKind == "school") {
				FormChoice("Okul", schoolOptions.map { it.id to it.name }, schoolId) { schoolId = it }
			}
			if (targetKind == "group") {
				FormChoice("Grup", groupOptions.map { it.id to it.name }, groupId) { groupId = it }
			}
			when (kind) {
				"message" -> {
					FormText("Başlık", messageTitle, { messageTitle = it })
					FormText("Mesaj", messageBody, { messageBody = it }, singleLine = false, lines = 3)
				}
				"set_volume", "set_brightness" -> FormNumber("Yüzde", pct, { pct = it })
				"apt_install", "apt_remove" -> FormText("Paketler", packages, { packages = it }, placeholder = "Virgülle ayırın")
				"apt_upgrade" -> FormText("Paketler (boş = tümü)", packages, { packages = it }, placeholder = "İsteğe bağlı")
				"run_script" -> FormChoice("Betik", scriptOptions.map { it.id to "${it.name} · v${it.version}" }, scriptId) { scriptId = it }
				"agent_update" -> FormChoice("Sürüm", releaseOptions.map { it.version to "${it.version} · ${it.channel}" }, version) { version = it }
				"collect_logs" -> FormNumber("Son kaç saat", sinceHours, { sinceHours = it })
				"wake_neighbor" -> FormText("MAC adresleri", macs, { macs = it }, placeholder = "aa:bb:cc:dd:ee:ff")
				"reboot", "shutdown" -> FormNumber("Gecikme (sn)", delaySec, { delaySec = it })
			}
			FormChoice("Sıklık", listOf("daily" to "Her gün", "weekly" to "Haftalık", "monthly" to "Aylık"), frequency) { frequency = it }
			FormText("Saat", time, { time = it }, placeholder = "03:00", monospace = true)
			if (frequency == "weekly") FormNumber("Gün (0=Pazar … 6=Cumartesi)", weekday, { weekday = it })
			if (frequency == "monthly") FormNumber("Ayın günü (1–28)", dayOfMonth, { dayOfMonth = it })
			FormSwitch("Etkin", enabled, { enabled = it })
		}
	)
}

@Composable
private fun ScheduleDialog(vm: AppViewModel, row: ScheduleRow?, onDismiss: () -> Unit) {
	val options = vm.scheduleOptions
	val existing = row?.schedule?.let { runCatching { json.decodeFromJsonElement(PowerSchedule.serializer(), it) }.getOrNull() }
	var name by remember { mutableStateOf(row?.name ?: "") }
	var scopeKind by remember { mutableStateOf(row?.tier ?: "school") }
	var schoolId by remember { mutableStateOf(row?.schoolId ?: "") }
	var groupId by remember { mutableStateOf(row?.groupId ?: "") }
	var enabled by remember { mutableStateOf(row?.enabled ?: true) }
	var timezone by remember { mutableStateOf(existing?.timezone ?: "Europe/Istanbul") }
	var holidays by remember { mutableStateOf(existing?.holidays?.joinToString(", ") ?: "") }
	var days by remember {
		mutableStateOf(
			WEEK_ORDER.map { weekday ->
				val day = existing?.days?.firstOrNull { it.weekday == weekday }
				Triple(weekday, day?.on ?: "", day?.off ?: "")
			}
		)
	}

	FormDialog(
		title = if (row == null) "Yeni güç takvimi" else "Güç takvimini düzenle",
		onDismiss = onDismiss,
		saving = vm.busy,
		onSave = {
			val payload = buildJsonObject {
				put("name", name)
				put("enabled", enabled)
				put("scope", buildJsonObject {
					put("kind", scopeKind)
					if (scopeKind == "school") put("schoolId", schoolId)
					if (scopeKind == "group") put("groupId", groupId)
				})
				put("schedule", buildJsonObject {
					put("enabled", enabled)
					put("timezone", timezone)
					put("days", buildJsonArray {
						days.forEach { (weekday, on, off) ->
							add(buildJsonObject {
								put("weekday", weekday)
								put("on", if (on.isBlank()) null else on)
								put("off", if (off.isBlank()) null else off)
							})
						}
					})
					put("holidays", buildJsonArray {
						holidays.split(",", " ").map { it.trim() }.filter { it.matches(Regex("\\d{4}-\\d{2}-\\d{2}")) }.forEach { add(it) }
					})
				})
			}.toString()
			vm.saveSchedule(row?.id, payload) { onDismiss() }
		},
		content = {
			FormText("Takvim adı", name, { name = it }, placeholder = "ör. Normal öğretim (07:45–17:30)")
			FormChoice(
				"Kapsam",
				listOfNotNull(
					"global".takeIf { options?.canManageGlobal == true }?.let { it to "Tüm kurum" },
					"school" to "Okul",
					"group".takeIf { options?.groups?.isNotEmpty() == true }?.let { it to "Grup" }
				),
				scopeKind
			) { scopeKind = it }
			if (scopeKind == "school") {
				FormChoice(
					"Okul",
					(options?.schools ?: emptyList()).filter { options?.manageableSchoolIds?.contains(it.id) != false }.map { it.id to it.name },
					schoolId
				) { schoolId = it }
			}
			if (scopeKind == "group") {
				FormChoice("Grup", (options?.groups ?: emptyList()).map { it.id to it.name }, groupId) { groupId = it }
			}
			FormSwitch("Etkin", enabled, { enabled = it })
			FormText("Saat dilimi", timezone, { timezone = it }, monospace = true)
			Text("Haftalık program", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = tebesirColors().baseContent.copy(alpha = 0.7f))
			days.forEachIndexed { index, (weekday, on, off) ->
				Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
					Text(dayName(weekday), modifier = Modifier.width(76.dp), style = MaterialTheme.typography.bodySmall)
					Column(Modifier.weight(1f)) {
						FormText("Açılış", on, { value ->
							days = days.toMutableList().also { it[index] = Triple(weekday, value, off) }
						}, placeholder = "07:45", monospace = true)
					}
					Spacer(Modifier.width(6.dp))
					Column(Modifier.weight(1f)) {
						FormText("Kapanış", off, { value ->
							days = days.toMutableList().also { it[index] = Triple(weekday, on, value) }
						}, placeholder = "17:30", monospace = true)
					}
				}
			}
			Text(
				"Bir günü kapatmak için iki alanı da boş bırakın.",
				style = MaterialTheme.typography.labelSmall,
				color = tebesirColors().baseContent.copy(alpha = 0.5f)
			)
			FormText("Tatil günleri", holidays, { holidays = it }, placeholder = "2026-01-01, 2026-04-23", singleLine = false, lines = 2, monospace = true)
		}
	)
}

private val WEEK_ORDER = listOf(1, 2, 3, 4, 5, 6, 0)

private fun dayName(weekday: Int): String = when (weekday) {
	1 -> "Pazartesi"
	2 -> "Salı"
	3 -> "Çarşamba"
	4 -> "Perşembe"
	5 -> "Cuma"
	6 -> "Cumartesi"
	else -> "Pazar"
}
