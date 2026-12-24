package tr.edu.tebesir.mobile.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Business
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Layers
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Public
import androidx.compose.material.icons.filled.Repeat
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.key
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.time.LocalDate
import kotlin.math.roundToInt
import kotlinx.coroutines.delay
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.put
import tr.edu.tebesir.mobile.AppViewModel
import tr.edu.tebesir.mobile.data.AutomationOptions
import tr.edu.tebesir.mobile.data.AutomationRow
import tr.edu.tebesir.mobile.data.DayPlan
import tr.edu.tebesir.mobile.data.EffectiveSchedule
import tr.edu.tebesir.mobile.data.PowerSchedule
import tr.edu.tebesir.mobile.data.ScheduleOptions
import tr.edu.tebesir.mobile.data.ScheduleRow
import tr.edu.tebesir.mobile.data.TargetGroup
import tr.edu.tebesir.mobile.data.jsonOf

private val WEEK = listOf(1, 2, 3, 4, 5, 6, 0)

@Composable
fun AutomationAdminScreen(vm: AppViewModel, onJob: (String) -> Unit, initialTab: String = "automations") {
	val canManage = vm.can("manage_alerts")
	var tab by rememberSaveable { mutableStateOf(initialTab) }
	var automation by remember { mutableStateOf<Editing<AutomationRow>?>(null) }
	var schedule by remember { mutableStateOf<Editing<ScheduleRow>?>(null) }

	LaunchedEffect(Unit) {
		vm.loadAutomation()
		vm.loadAutomationOptions()
		vm.loadScheduleOptions()
	}

	WebPage(onRefresh = { vm.loadAutomation() }) {
		WebPageHeader(
			"Otomasyonlar",
			"Zamanlanmış tekrarlayan komutlar ve güç takvimleri",
			actions = if (!canManage) null else ({
				if (tab == "schedules") {
					WebButton("Yeni takvim", Icons.Filled.Add, tone = WebTone.Primary, enabled = vm.scheduleOptions != null) { schedule = Editing(null) }
				} else {
					WebButton("Yeni otomasyon", Icons.Filled.Add, tone = WebTone.Primary, enabled = vm.automationOptions != null) { automation = Editing(null) }
				}
			})
		)
		WebTabBar(
			listOf(
				WebTabItem("automations", "Komut otomasyonları", Icons.Filled.Repeat, vm.automations?.size),
				WebTabItem("schedules", "Güç takvimleri", Icons.Filled.CalendarMonth, vm.schedules?.size)
			),
			tab
		) { tab = it }
		if (tab == "schedules") SchedulesTab(vm) { schedule = Editing(it) }
		else AutomationsTab(vm, onJob) { automation = Editing(it) }
	}

	val automationOptions = vm.automationOptions
	val scheduleOptions = vm.scheduleOptions
	if (automationOptions != null) automation?.let { AutomationDialog(vm, automationOptions, it.item) { automation = null } }
	if (scheduleOptions != null) schedule?.let { ScheduleDialog(vm, scheduleOptions, it.item) { schedule = null } }
}

/** An open edit dialog; [item] is null for a new record. */
data class Editing<T>(val item: T?)

// ---------------------------------------------------------------------------
// Automations
// ---------------------------------------------------------------------------

@Composable
private fun AutomationsTab(vm: AppViewModel, onJob: (String) -> Unit, onEdit: (AutomationRow) -> Unit) {
	val p = tebesirColors()
	val rows = vm.automations
	var deleting by remember { mutableStateOf<AutomationRow?>(null) }
	var running by remember { mutableStateOf<AutomationRow?>(null) }

	if (rows == null) {
		LoadingOrError(vm.loading, "Otomasyonlar yüklenemedi.") { vm.loadAutomation() }
		return
	}
	val enabled = rows.count { it.enabled }
	val failing = rows.count { it.lastError != null }
	WebStatusStrip(
		listOf(
			WebStatusCell("Otomasyon", "${rows.size}", large = true),
			WebStatusCell("Etkin", "$enabled", large = true, tint = p.success),
			WebStatusCell("Pasif", "${rows.size - enabled}", large = true),
			WebStatusCell("Son çalışma hatalı", "$failing", large = true, tint = p.error.takeIf { failing > 0 })
		)
	)
	if (rows.isEmpty()) {
		WebEmptyPanel(
			"Henüz otomasyon yok",
			"Örneğin tüm tahtalar için haftalık paket güncellemesi gibi tekrarlayan bir komut zamanlayın."
		)
		return
	}
	WebPanel {
		rows.forEach { row ->
			WebTableRow {
				Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
					Row {
						WebRowText(row.name, row.timezone, titleLines = 2)
						if (row.manageable) {
							WebToggle(checked = row.enabled, name = "${row.name}: etkin", enabled = !vm.busy) { vm.toggleAutomation(row.id, it) }
						}
					}
					WebActions {
						WebBadge(commandLabel(row.kind))
						WebBadge(row.targetName ?: "Tüm tahtalar")
					}
					WebMuted(scheduleText(row.frequency, row.time, row.weekday, row.dayOfMonth), mono = true)
					if (row.enabled && row.nextRunAt != null) WebMuted("Sonraki çalışma: ${dateTime(row.nextRunAt)}", mono = true)
					WebMuted(row.lastRunAt?.let { "Son çalışma: ${relativeTime(it)}" } ?: "Hiç çalışmadı")
					row.lastError?.let { Text(it, fontSize = 11.sp, color = p.error, maxLines = 3, overflow = TextOverflow.Ellipsis) }
					WebActions {
						row.lastJobId?.let { id -> WebButton("Çalışmayı aç", tone = WebTone.Ghost) { onJob(id) } }
						if (row.manageable) {
							WebButton("Şimdi çalıştır", Icons.Filled.PlayArrow, tone = WebTone.Ghost, enabled = !vm.busy) { running = row }
							WebButton("Düzenle", Icons.Filled.Edit, tone = WebTone.Ghost, enabled = vm.automationOptions != null) { onEdit(row) }
							WebButton("Sil", Icons.Filled.Delete, tone = WebTone.Danger) { deleting = row }
						}
					}
				}
			}
		}
	}
	WebNotice("Çalışmalar normal işler olarak oluşturulur. Çevrimdışı tahtalar komutu yeniden bağlandıklarında, komutun kuyruk süresi içinde alır.")

	ConfirmDialog(
		deleting,
		title = { "“${it.name}” otomasyonunu sil" },
		message = { "Zamanlama silinir. Daha önce gönderilen komutlar etkilenmez." },
		onDismiss = { deleting = null }
	) { vm.deleteAutomation(it.id) }
	ConfirmDialog(
		running,
		title = { "Otomasyonu şimdi çalıştır" },
		message = { "“${commandLabel(it.kind)}” komutu şu hedefe hemen gönderilir: ${it.targetName ?: "Tüm tahtalar"}." },
		confirmLabel = "Şimdi çalıştır",
		destructive = false,
		onDismiss = { running = null }
	) { vm.runAutomation(it.id) }
}

private fun groupOption(group: TargetGroup) = group.id to "${group.name} · ${group.schoolName ?: "tüm okullar"}"

@Composable
private fun AutomationDialog(vm: AppViewModel, options: AutomationOptions, row: AutomationRow?, close: () -> Unit) {
	val p = tebesirColors()
	val saved = row?.args
	fun list(key: String) = (saved.child(key) as? JsonArray)?.mapNotNull { it.text() }.orEmpty().joinToString(" ")
	fun number(key: String, default: Int) = saved.child(key).text()?.toDoubleOrNull()?.toInt()?.toString() ?: "$default"

	var name by remember { mutableStateOf(row?.name.orEmpty()) }
	var kind by remember { mutableStateOf(row?.kind ?: "reboot") }
	var target by remember { mutableStateOf(row?.targetKind ?: if (options.canManageGlobal) "all" else "school") }
	var school by remember { mutableStateOf(if (row != null) row.target?.schoolIds?.firstOrNull().orEmpty() else options.schools.singleOrNull()?.id.orEmpty()) }
	var group by remember { mutableStateOf(row?.target?.groupIds?.firstOrNull().orEmpty()) }
	var frequency by remember { mutableStateOf(row?.frequency ?: "daily") }
	var time by remember { mutableStateOf(row?.time ?: "03:00") }
	var weekday by remember { mutableIntStateOf(row?.weekday ?: 1) }
	var dayOfMonth by remember { mutableStateOf("${row?.dayOfMonth ?: 1}") }
	var enabled by remember { mutableStateOf(row?.enabled ?: true) }
	var title by remember { mutableStateOf(saved.child("title").text().orEmpty()) }
	var body by remember { mutableStateOf(saved.child("body").text().orEmpty()) }
	var style by remember { mutableStateOf(saved.child("style").text() ?: "toast") }
	var duration by remember { mutableStateOf(number("durationSec", 15)) }
	var percent by remember { mutableFloatStateOf(number("pct", 50).toFloat()) }
	var packages by remember { mutableStateOf(list("packages")) }
	var script by remember { mutableStateOf(saved.child("scriptId").text().orEmpty()) }
	var version by remember { mutableStateOf(saved.child("version").text().orEmpty()) }
	var hours by remember { mutableStateOf(number("sinceHours", 24)) }
	var macs by remember { mutableStateOf(list("macs")) }
	var delay by remember { mutableStateOf(number("delaySec", 0)) }

	fun within(value: String, range: IntRange) = value.toIntOrNull()?.let { it in range } ?: false
	val argsValid = when (kind) {
		"message" -> title.isNotBlank() && body.isNotBlank() && within(duration, 1..3600)
		"apt_install", "apt_remove" -> words(packages).isNotEmpty()
		"run_script" -> script.isNotEmpty()
		"agent_update" -> version.isNotEmpty()
		"collect_logs" -> within(hours, 1..168)
		"wake_neighbor" -> words(macs).isNotEmpty()
		"reboot", "shutdown" -> within(delay, 0..3600)
		else -> true
	}
	val valid = name.isNotBlank() && argsValid &&
		(target != "school" || school.isNotEmpty()) &&
		(target != "group" || group.isNotEmpty()) &&
		(frequency != "monthly" || within(dayOfMonth, 1..31))

	fun save() {
		val args: Map<String, Any?> = when (kind) {
			"message" -> mapOf("title" to title, "body" to body, "style" to style, "durationSec" to duration.toInt())
			"set_volume", "set_brightness" -> mapOf("pct" to percent.roundToInt())
			"apt_install", "apt_remove", "apt_upgrade" -> mapOf("packages" to words(packages))
			"run_script" -> mapOf("scriptId" to script)
			"agent_update" -> mapOf("version" to version)
			"collect_logs" -> mapOf("sinceHours" to hours.toInt())
			"wake_neighbor" -> mapOf("macs" to words(macs))
			"reboot", "shutdown" -> mapOf("delaySec" to delay.toInt())
			else -> emptyMap()
		}
		vm.saveAutomation(
			row?.id,
			jsonOf(
				"name" to name,
				"kind" to kind,
				"args" to args,
				"target" to buildMap {
					put("kind", target)
					if (target == "school") put("schoolId", school)
					if (target == "group") put("groupId", group)
				},
				"schedule" to buildMap<String, Any> {
					put("frequency", frequency)
					put("time", time)
					if (frequency == "weekly") put("weekday", weekday)
					if (frequency == "monthly") put("dayOfMonth", dayOfMonth.toInt())
				},
				"enabled" to enabled
			),
			close
		)
	}

	FormDialog(
		title = if (row == null) "Yeni otomasyon" else "Otomasyonu düzenle",
		subtitle = "Bir komut, hedef ve çalışma zamanı seçin.",
		saveLabel = "Otomasyonu kaydet",
		saveEnabled = valid,
		onDismiss = close,
		onSave = ::save
	) {
		FormText("Ad", name, { name = it })
		WebLabeledSelect(
			"Komut",
			(if (kind in options.kinds) options.kinds else listOf(kind) + options.kinds).map { it to commandLabel(it) },
			kind,
			{ kind = it }
		)
		WebLabeledSelect(
			"Hedef",
			listOfNotNull(
				// Only organisation-wide administrators may target every school.
				("all" to "Tüm tahtalar").takeIf { options.canManageGlobal || row?.targetKind == "all" },
				"school" to "Okul",
				"group" to "Grup"
			),
			target,
			{ target = it }
		)
		if (target == "school") WebLabeledSelect("Okul", listOf("" to "Seçin") + options.schools.map { it.id to it.name }, school, { school = it })
		if (target == "group") WebLabeledSelect("Grup", listOf("" to "Seçin") + options.groups.map(::groupOption), group, { group = it })

		Text("Komut ayarları", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = p.baseContent)
		when (kind) {
			"message" -> {
				FormText("Başlık", title, { title = it })
				FormText("Mesaj", body, { body = it }, lines = 2)
				MessageLook(style, { style = it }, duration) { duration = it }
			}
			"set_volume", "set_brightness" -> FormSlider("Yüzde", percent) { percent = it }
			"apt_install", "apt_remove", "apt_upgrade" -> {
				FormText("Paketler (boşlukla ayırın)", packages, { packages = it }, placeholder = "firefox-esr libreoffice-calc", mono = true)
				if (kind == "apt_upgrade") WebNotice("Boş bırakılırsa tüm paketler güncellenir.")
			}
			"run_script" -> WebLabeledSelect("Betik", listOf("" to "Seçin") + options.scripts.map { it.id to "${it.name} · v${it.version}" }, script, { script = it })
			"agent_update" -> WebLabeledSelect(
				"Sürüm",
				listOf("" to "Seçin") + options.releases.map { it.version to "${it.version} · ${it.channel}" },
				version,
				{ version = it }
			)
			"collect_logs" -> FormNumber("Son kaç saat", hours, { hours = it })
			"wake_neighbor" -> FormText("MAC adresleri", macs, { macs = it }, mono = true)
			"reboot", "shutdown" -> FormNumber("Gecikme (sn)", delay, { delay = it })
			else -> WebNotice("Bu komutun ayarı yok.")
		}

		Text("Zamanlama", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = p.baseContent)
		WebLabeledSelect("Sıklık", listOf("daily" to "Her gün", "weekly" to "Haftalık", "monthly" to "Aylık"), frequency, { frequency = it })
		WebField("Saat") { WebTimeField("Saat", time, initial = "03:00") { time = it } }
		if (frequency == "weekly") WebLabeledSelect("Hafta günü", WEEK.map { "$it" to weekdayName(it) }, "$weekday", { weekday = it.toInt() })
		if (frequency == "monthly") FormNumber("Ayın günü", dayOfMonth, { dayOfMonth = it })
		WebNotice("Saatler Europe/Istanbul’a göredir. Kaçırılan çalışmalar, sunucu yeniden açıldığında bir kez çalıştırılır.")
		WebToggle("Etkin", enabled) { enabled = it }
	}
}

// ---------------------------------------------------------------------------
// Power schedules
// ---------------------------------------------------------------------------

private val TIERS = listOf("group", "school", "global")

private fun tierIcon(tier: String): ImageVector = when (tier) {
	"group" -> Icons.Filled.Layers
	"school" -> Icons.Filled.Business
	else -> Icons.Filled.Public
}

private fun scheduleSummary(schedule: PowerSchedule): String = WEEK.mapNotNull { weekday ->
	val day = schedule.days.firstOrNull { it.weekday == weekday } ?: return@mapNotNull null
	val name = weekdayName(weekday)
	when {
		day.on == null && day.off == null -> "$name kapalı"
		day.on == null -> "$name yalnızca ${day.off} kapat"
		day.off == null -> "$name yalnızca ${day.on} aç"
		else -> "$name ${day.on}–${day.off}"
	}
}.joinToString(" · ").ifEmpty { "Program tanımsız" }

private fun nextHolidays(schedule: PowerSchedule): List<String> {
	val today = LocalDate.now().toString()
	return schedule.holidays.filter { it >= today }.sorted().take(4)
}

private fun day(value: String): String = runCatching { dayText(LocalDate.parse(value)) }.getOrDefault(value)

@Composable
private fun SchedulesTab(vm: AppViewModel, onEdit: (ScheduleRow) -> Unit) {
	val p = tebesirColors()
	val all = vm.schedules
	var deleting by remember { mutableStateOf<ScheduleRow?>(null) }
	var board by rememberSaveable { mutableStateOf("") }
	LaunchedEffect(board) { vm.loadEffectiveSchedule(board) }

	if (all == null) {
		LoadingOrError(vm.loading, "Güç takvimleri yüklenemedi.") { vm.loadAutomation() }
		return
	}
	val disabled = all.count { !it.enabled }
	WebStatusStrip(
		TIERS.map { tier -> WebStatusCell(tierLabel(tier), "${all.count { it.tier == tier }}", large = true) } +
			WebStatusCell("Devre dışı", "$disabled", large = true, tint = p.warning.takeIf { disabled > 0 })
	)
	WebColumns(listOf(3f, 2f), minWidth = 860.dp) {
		WebSection("Hangi takvim geçerli?") {
			Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
				Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
					TIERS.forEachIndexed { index, tier ->
						if (index > 0) Icon(Icons.Filled.ChevronRight, contentDescription = null, tint = p.baseContent.copy(alpha = 0.5f), modifier = Modifier.size(14.dp))
						WebBadge(tierLabel(tier), icon = tierIcon(tier))
					}
				}
				WebNotice("Bir tahtaya önce üyesi olduğu grubun takvimi, yoksa okulunun takvimi, o da yoksa genel takvim uygulanır. Aynı düzeyde birden çok takvim varsa en yeni oluşturulan geçerlidir.")
			}
		}

		if (all.isEmpty()) {
			WebEmptyPanel(
				"Henüz güç takvimi yok.",
				"Takvimi olmayan tahtalar kendiliğinden açılıp kapanmaz. Tüm okullar için genel bir takvimle başlayın."
			)
		} else {
			WebPanel {
				all.sortedWith(
					compareBy<ScheduleRow> { TIERS.indexOf(it.tier) }.thenBy { it.targetName.orEmpty() }.thenByDescending { it.createdAt.orEmpty() }
				).forEach { row -> ScheduleItem(vm, row, { onEdit(row) }, { deleting = row }) }
			}
			WebNotice("Her değişiklik çevrimiçi tahtalara hemen gönderilir; çevrimdışı tahtalar yeniden bağlandıklarında alır.")
		}

		WebSection("Tahta için geçerli takvim", Modifier.webColumn(1)) {
			Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
				val boards = vm.scheduleOptions?.boards.orEmpty()
				WebLabeledSelect(
					"Tahta",
					listOf("" to "Tahta seçin") + boards.map { it.id to listOfNotNull(it.name, it.roomName, it.schoolName).joinToString(" · ") },
					board,
					{ board = it }
				)
				vm.effectiveSchedule?.takeIf { it.device.id == board }?.let { EffectiveView(it) }
				if (vm.scheduleOptions != null && boards.isEmpty()) WebNotice("Kayıtlı tahta yok.")
			}
		}
	}

	ConfirmDialog(
		deleting,
		title = { "“${it.name}” takvimini sil" },
		message = { "Takvim silinir ve çevrimiçi tahtalara yeni ayar hemen gönderilir. Bu işlem geri alınamaz." },
		onDismiss = { deleting = null }
	) { vm.deleteSchedule(it.id) }
}

@Composable
private fun ScheduleItem(vm: AppViewModel, row: ScheduleRow, onEdit: () -> Unit, onDelete: () -> Unit) {
	WebTableRow {
		Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
			Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
				WebRowText(row.name, row.schedule?.timezone, titleLines = 2)
				if (row.manageable) {
					WebToggle(checked = row.enabled, name = "${row.name}: etkin", enabled = !vm.busy) { vm.toggleSchedule(row.id, it) }
				}
				if (!row.enabled) WebBadge("Devre dışı")
			}
			WebBadge(listOfNotNull(tierLabel(row.tier), row.targetName).joinToString(" · "), icon = tierIcon(row.tier))
			row.schedule?.let { schedule ->
				WebMuted(scheduleSummary(schedule), mono = true)
				WebMuted(
					"${schedule.holidays.size} tatil günü" + (nextHolidays(schedule).firstOrNull()?.let { " · sıradaki: ${day(it)}" } ?: ""),
					mono = true
				)
			}
			row.shadowedBy?.let { WebNotice("Aynı düzeyde daha yeni olan “$it” takvimi uygulanıyor.") }
			if (row.manageable) {
				WebActions {
					WebButton("Düzenle", Icons.Filled.Edit, tone = WebTone.Ghost, enabled = vm.scheduleOptions != null, onClick = onEdit)
					WebButton("Sil", Icons.Filled.Delete, tone = WebTone.Danger, onClick = onDelete)
				}
			}
		}
	}
}

@Composable
private fun EffectiveView(effective: EffectiveSchedule) {
	val p = tebesirColors()
	WebMuted(effective.groups.joinToString(" · ") { it.name }.ifEmpty { "Hiçbir gruba üye değil" })
	val winner = effective.winner
	if (winner == null) {
		WebAlert("Bu tahtaya uygulanan etkin bir takvim yok; tahta kendiliğinden açılıp kapanmaz.", p.warning, Icons.Filled.Warning)
	} else {
		WebMuted("Uygulanan takvim")
		Text(winner.name, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = p.baseContent)
		WebMuted("${tierLabel(winner.tier)} düzeyinden")
		winner.schedule?.let { schedule ->
			WebMuted(scheduleSummary(schedule), mono = true)
			WebMuted("${schedule.holidays.size} tatil günü", mono = true)
			WebActions { nextHolidays(schedule).forEach { WebBadge(day(it), mono = true) } }
		}
	}
	if (effective.shadowed.isNotEmpty()) {
		WebMuted("Geçersiz kalan takvimler")
		effective.shadowed.forEach {
			Text(
				it.name,
				fontSize = 11.sp,
				color = p.baseContent.copy(alpha = 0.55f),
				textDecoration = TextDecoration.LineThrough
			)
		}
	}
}

@Composable
private fun ScheduleDialog(vm: AppViewModel, options: ScheduleOptions, row: ScheduleRow?, close: () -> Unit) {
	val p = tebesirColors()
	// Only the schools and groups the caller may set a schedule for.
	val schools = options.schools.filter { options.canManageGlobal || it.id in options.manageableSchoolIds }
	val groups = options.groups.filter { options.canManageGlobal || it.schoolId in options.manageableSchoolIds }
	var name by remember { mutableStateOf(row?.name.orEmpty()) }
	var scope by remember { mutableStateOf(row?.tier ?: "school") }
	var school by remember { mutableStateOf(row?.schoolId ?: schools.singleOrNull()?.id.orEmpty()) }
	var group by remember { mutableStateOf(row?.groupId.orEmpty()) }
	var enabled by remember { mutableStateOf(row?.enabled ?: true) }
	var timezone by remember { mutableStateOf(row?.schedule?.timezone ?: "Europe/Istanbul") }
	var holidays by remember { mutableStateOf(row?.schedule?.holidays.orEmpty().sorted()) }
	var days by remember {
		mutableStateOf(
			WEEK.map { weekday ->
				if (row != null) {
					// An empty time means the board stays off (or on) that day; never fill it in.
					row.schedule?.days?.firstOrNull { it.weekday == weekday } ?: DayPlan(weekday)
				} else if (weekday == 0 || weekday == 6) {
					DayPlan(weekday)
				} else {
					DayPlan(weekday, "07:45", "17:30")
				}
			}
		)
	}

	fun update(plan: DayPlan) {
		days = days.map { if (it.weekday == plan.weekday) plan else it }
	}

	FormDialog(
		title = if (row == null) "Yeni güç takvimi" else "Güç takvimini düzenle",
		saveEnabled = name.isNotBlank() && (scope != "school" || school.isNotEmpty()) && (scope != "group" || group.isNotEmpty()),
		onDismiss = close,
		onSave = {
			vm.saveSchedule(
				row?.id,
				jsonOf(
					"name" to name,
					"enabled" to enabled,
					"scope" to buildMap {
						put("kind", scope)
						if (scope == "school") put("schoolId", school)
						if (scope == "group") put("groupId", group)
					},
					"schedule" to jsonOf(
						"enabled" to enabled,
						"timezone" to timezone,
						"days" to days.map { jsonOf("weekday" to it.weekday, "on" to it.on, "off" to it.off) },
						"holidays" to holidays
					)
				),
				close
			)
		}
	) {
		FormText("Takvim adı", name, { name = it }, placeholder = "ör. Normal öğretim (07:45–17:30)")
		WebLabeledSelect(
			"Kapsam",
			listOfNotNull(
				("global" to "Genel").takeIf { options.canManageGlobal },
				"school" to "Okul",
				("group" to "Grup").takeIf { groups.isNotEmpty() }
			),
			scope,
			{ scope = it }
		)
		if (scope == "school") WebLabeledSelect("Okul", listOf("" to "Seçin") + schools.map { it.id to it.name }, school, { school = it })
		if (scope == "group") WebLabeledSelect("Grup", listOf("" to "Seçin") + groups.map(::groupOption), group, { group = it })
		FormText("Saat dilimi", timezone, { timezone = it }, placeholder = "Europe/Istanbul", mono = true)
		WebToggle("Etkin", enabled) { enabled = it }

		Text("Haftalık program", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = p.baseContent)
		days.forEach { plan ->
			val label = weekdayName(plan.weekday)
			Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
				Text(label, fontSize = 12.sp, color = p.baseContent, modifier = Modifier.width(72.dp))
				WebTimeField("$label açılış", plan.on.orEmpty(), clearable = true, initial = "07:45") { update(plan.copy(on = it.ifEmpty { null })) }
				Text("–", color = p.baseContent.copy(alpha = 0.4f))
				WebTimeField("$label kapanış", plan.off.orEmpty(), clearable = true, initial = "17:30") { update(plan.copy(off = it.ifEmpty { null })) }
			}
		}
		WebNotice("Açılış veya kapanıştan birini boş bırakabilirsiniz. Saatler seçilen saat dilimine göre uygulanır; tatil günlerinde tahta açılmaz.")

		WebField("Tatil günleri") {
			Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
				WebDayField("Tatil günü ekle", "") { if (it.isNotEmpty() && it !in holidays) holidays = (holidays + it).sorted() }
				WebActions {
					holidays.forEach { value ->
						Box(Modifier.clickable(onClickLabel = "Tatili kaldır") { holidays = holidays - value }) {
							WebBadge(day(value), icon = Icons.Filled.Close, mono = true)
						}
					}
				}
			}
		}
	}
}
