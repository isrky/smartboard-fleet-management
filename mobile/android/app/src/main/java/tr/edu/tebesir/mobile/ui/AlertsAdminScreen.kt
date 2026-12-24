package tr.edu.tebesir.mobile.ui

import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Checklist
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Error
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Monitor
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Podcasts
import androidx.compose.material.icons.filled.Warning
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.max
import kotlin.math.min
import kotlinx.serialization.json.add
import tr.edu.tebesir.mobile.AlertQuery
import tr.edu.tebesir.mobile.AppViewModel
import tr.edu.tebesir.mobile.LiveScreen
import tr.edu.tebesir.mobile.data.AlertMeta
import tr.edu.tebesir.mobile.data.AlertRow
import tr.edu.tebesir.mobile.data.AlertRuleRow
import tr.edu.tebesir.mobile.data.ChannelRow
import tr.edu.tebesir.mobile.data.NotifyCapabilities
import tr.edu.tebesir.mobile.data.jsonOf

@Composable
fun AlertsAdminScreen(vm: AppViewModel, onDevice: (String) -> Unit, initialTab: String = "active") {
	val p = tebesirColors()
	val canManage = vm.can("manage_alerts")
	val canAcknowledge = vm.can("command")
	var tab by rememberSaveable { mutableStateOf(initialTab) }
	var severity by rememberSaveable { mutableStateOf("") }
	var status by rememberSaveable { mutableStateOf("") }
	var school by rememberSaveable { mutableStateOf("") }
	var rule by rememberSaveable { mutableStateOf("") }
	var page by rememberSaveable { mutableIntStateOf(1) }
	var selected by rememberSaveable { mutableStateOf(listOf<String>()) }
	var deleting by remember { mutableStateOf<List<String>?>(null) }

	val listing = tab == "active" || tab == "history"
	// The counters above the tabs come with the list, so it is read on every tab.
	val query = AlertQuery(if (listing) tab else "active", severity, status, school, rule, page)
	val filtered = severity.isNotEmpty() || status.isNotEmpty() || school.isNotEmpty() || rule.isNotEmpty()

	fun clear() {
		severity = ""
		status = ""
		school = ""
		rule = ""
		page = 1
		selected = emptyList()
	}

	LaunchedEffect(Unit) { vm.loadAlertMeta() }
	LaunchedEffect(query) { vm.loadAlerts(query) }
	LiveEffect(vm, LiveScreen.Alerts)

	// Until the answer to a new filter arrives, the old rows belong to another tab.
	val loaded = vm.alerts
	val items = loaded?.items.orEmpty()
	val counts = loaded?.counts
	val meta = vm.alertMeta

	WebPage(onRefresh = {
		vm.loadAlertMeta()
		vm.loadAlerts(query)
	}) {
		WebPageHeader("Uyarılar", "Tahtalardan gelen sorunlar, uyarı kuralları ve bildirim kanalları")
		WebStatusStrip(
			listOfNotNull(
				WebStatusCell("Kritik", "${counts?.critical ?: "—"}", large = true, tint = p.error),
				WebStatusCell("Uyarı", "${counts?.warning ?: "—"}", large = true, tint = p.warning),
				WebStatusCell("Bilgi", "${counts?.info ?: "—"}", large = true, tint = p.info),
				WebStatusCell("Onaylandı", "${counts?.acknowledged ?: "—"}", large = true),
				WebStatusCell("Son 7 gün çözülen", "${counts?.resolved ?: "—"}", large = true, tint = p.success),
				WebStatusCell("Etkin kural", "${meta?.rules?.count { it.enabled } ?: "—"}", large = true).takeIf { canManage }
			)
		)
		WebTabBar(
			buildList {
				add(WebTabItem("active", "Etkin uyarılar", Icons.Filled.Notifications, counts?.run { critical + warning + info + acknowledged }))
				add(WebTabItem("history", "Çözülenler (7 gün)", Icons.Filled.History, counts?.resolved))
				if (canManage) {
					add(WebTabItem("rules", "Kurallar", Icons.Filled.Checklist, meta?.rules?.size))
					add(WebTabItem("channels", "Bildirim kanalları", Icons.Filled.Podcasts, meta?.channels?.size))
				}
			},
			tab
		) {
			tab = it
			clear()
		}

		if (tab == "rules" && canManage) {
			RulesTab(vm)
			return@WebPage
		}
		if (tab == "channels" && canManage) {
			ChannelsTab(vm)
			return@WebPage
		}

		WebFilters(onClear = if (filtered) ::clear else null) {
			fun changed(apply: () -> Unit) {
				apply()
				page = 1
				selected = emptyList()
			}
			WebLabeledSelect(
				"Okul",
				listOf("" to "Tüm okullar") + vm.me?.schools.orEmpty().map { it.id to it.name },
				school,
				{ changed { school = it } },
				Modifier.width(160.dp)
			)
			WebLabeledSelect(
				"Önem",
				listOf("" to "Tümü", "critical" to "Kritik", "warning" to "Uyarı", "info" to "Bilgi"),
				severity,
				{ changed { severity = it } },
				Modifier.width(160.dp)
			)
			if (tab == "active") {
				WebLabeledSelect(
					"Durum",
					listOf("" to "Açık ve onaylanan", "open" to "Açık", "acknowledged" to "Onaylandı"),
					status,
					{ changed { status = it } },
					Modifier.width(160.dp)
				)
			}
			WebLabeledSelect(
				"Kural",
				listOf("" to "Tümü") + loaded?.rules.orEmpty().map { it.id to it.name },
				rule,
				{ changed { rule = it } },
				Modifier.width(160.dp)
			)
		}

		when {
			loaded == null -> LoadingOrError(vm.loading, "Uyarılar yüklenemedi.") { vm.loadAlerts(query) }
			items.isEmpty() -> if (tab == "active") WebEmptyPanel(
				if (filtered) "Bu filtrelere uyan açık uyarı yok." else "Açık uyarı yok. Tüm tahtalar kurallara uygun çalışıyor.",
				"Yeni uyarılar kurallar değerlendirildikçe burada kendiliğinden belirir."
			)
			else WebEmptyPanel(if (filtered) "Bu filtrelere uyan çözülmüş uyarı yok." else "Son 7 günde çözülen uyarı yok.")
			else -> {
				WebActions {
					if (canAcknowledge && tab == "active") {
						// Only open alerts can be acknowledged; the rest of the selection is left alone.
						val open = items.filter { it.id in selected && it.status == "open" }.map { it.id }
						WebButton("Seçilenleri onayla (${open.size})", Icons.Filled.Check, tone = WebTone.Primary, enabled = open.isNotEmpty() && !vm.busy) {
							vm.acknowledge(open) { selected = emptyList() }
						}
					}
					if (canManage && tab == "history" && selected.isEmpty()) {
						WebButton("Görünenleri sil (${items.size})", Icons.Filled.Delete, tone = WebTone.Danger, enabled = !vm.busy) { deleting = items.map { it.id } }
					}
					if (canManage && selected.isNotEmpty()) {
						WebButton("Seçilenleri sil (${selected.size})", Icons.Filled.Delete, tone = WebTone.Danger, enabled = !vm.busy) { deleting = selected }
					}
					if (selected.isNotEmpty()) WebButton("Seçimi temizle", tone = WebTone.Ghost) { selected = emptyList() }
				}
				WebPanel {
					items.forEach { alert ->
						AlertItem(
							vm,
							alert,
							checked = (alert.id in selected).takeIf { canManage || (canAcknowledge && tab == "active") },
							onCheck = { selected = selected.toggled(alert.id) },
							onDevice = onDevice,
							onAcknowledge = { vm.acknowledge(listOf(alert.id)) {} }.takeIf { canAcknowledge && alert.status == "open" },
							onDelete = { deleting = listOf(alert.id) }.takeIf { canManage }
						)
					}
				}
				WebPager("kayıttan", loaded.total, loaded.page, loaded.pageSize) {
					page = it
					selected = emptyList()
				}
				if (tab == "history") WebNotice("Koşul ortadan kalkınca uyarılar kendiliğinden çözülür; burada son 7 gün gösterilir.")
			}
		}
	}

	ConfirmDialog(
		deleting,
		title = { if (it.size == 1) "Uyarıyı sil" else "Uyarıları sil" },
		message = { "${it.size} uyarı kalıcı olarak silinir. Silme işlemi denetim kaydına yazılır." },
		onDismiss = { deleting = null }
	) { ids -> vm.deleteAlerts(ids) { selected = selected - ids.toSet() } }
}

@Composable
private fun AlertItem(
	vm: AppViewModel,
	alert: AlertRow,
	checked: Boolean?,
	onCheck: () -> Unit,
	onDevice: (String) -> Unit,
	onAcknowledge: (() -> Unit)?,
	onDelete: (() -> Unit)?
) {
	val p = tebesirColors()
	WebTableRow {
		checked?.let { WebCheck(it, "${alert.deviceName} uyarısını seç") { onCheck() } }
		Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
			Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
				SeverityBadge(alert.severity)
				Box(Modifier.weight(1f)) { WebMuted(alert.ruleName) }
				WebMuted(relativeTime(alert.resolvedAt ?: alert.openedAt), mono = true)
			}
			Text(alert.message, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = p.baseContent)
			WebMuted(listOfNotNull(alert.deviceName, alert.roomName, alert.schoolName).filter { it.isNotBlank() }.joinToString(" · "))
			if (alert.status == "acknowledged") {
				WebMuted(listOfNotNull("Onaylandı", alert.acknowledgedBy, relativeTime(alert.acknowledgedAt)).joinToString(" · "))
			}
			WebActions {
				WebButton("Tahta", Icons.Filled.Monitor, tone = WebTone.Ghost) { onDevice(alert.deviceId) }
				onAcknowledge?.let { WebButton("Onayla", Icons.Filled.Check, tone = WebTone.Ghost, enabled = !vm.busy, onClick = it) }
				onDelete?.let { WebButton("Sil", Icons.Filled.Delete, tone = WebTone.Danger, enabled = !vm.busy, onClick = it) }
			}
		}
	}
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

@Composable
private fun RulesTab(vm: AppViewModel) {
	val p = tebesirColors()
	val meta = vm.alertMeta
	var editing by remember { mutableStateOf<AlertRuleRow?>(null) }
	var creating by remember { mutableStateOf(false) }
	var deleting by remember { mutableStateOf<AlertRuleRow?>(null) }

	WebNotice("Kurallar her dakika tüm tahtalarda değerlendirilir. Koşul sağlanınca uyarı açılır ve seçili kanallara bildirim gider; koşul geçince uyarı kendiliğinden çözülür.")
	WebButton("Yeni kural", Icons.Filled.Add, tone = WebTone.Primary, enabled = meta != null) { creating = true }
	when {
		meta == null -> LoadingOrError(vm.loading, "Uyarı kuralları yüklenemedi.") { vm.loadAlertMeta() }
		meta.rules.isEmpty() -> WebEmptyPanel("Henüz uyarı kuralı yok. Çevrimdışı tahtalar için bir kuralla başlayın.")
		else -> WebPanel {
			meta.rules.forEach { rule ->
				WebTableRow {
					Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
						Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
							WebBadge(if (rule.enabled) "Açık" else "Kapalı", tone = p.success.takeIf { rule.enabled })
							WebRowText(rule.name)
							if (rule.manageable) {
								WebToggle(checked = rule.enabled, name = "${rule.name} kuralını aç/kapat", enabled = !vm.busy) { vm.toggleRule(rule.id, it) }
							}
						}
						WebMuted(AlertKind.condition(rule))
						WebMuted("${AlertKind.label(rule.kind)} · ${severityLabel(rule.severity)} · ${rule.openCount} açık uyarı")
						WebMuted(rule.schoolName ?: "Tüm okullar")
						WebMuted(
							rule.channelIds.mapNotNull { id -> meta.channels.firstOrNull { it.id == id }?.name }
								.joinToString(", ").ifEmpty { "Yalnızca konsol" }
						)
						if (rule.manageable) {
							WebActions {
								WebButton("Düzenle", Icons.Filled.Edit, tone = WebTone.Ghost) { editing = rule }
								WebButton("Sil", Icons.Filled.Delete, tone = WebTone.Danger) { deleting = rule }
							}
						}
					}
				}
			}
		}
	}

	if (meta != null) {
		if (creating) RuleDialog(vm, meta, null) { creating = false }
		editing?.let { RuleDialog(vm, meta, it) { editing = null } }
	}
	ConfirmDialog(
		deleting,
		title = { "“${it.name}” kuralını sil" },
		message = { "Kural ve ona bağlı tüm açık ve geçmiş uyarılar silinir. Bu işlem geri alınamaz." },
		onDismiss = { deleting = null }
	) { vm.deleteRule(it.id) }
}

@Composable
private fun RuleDialog(vm: AppViewModel, meta: AlertMeta, rule: AlertRuleRow?, close: () -> Unit) {
	val p = tebesirColors()
	val firstKind = rule?.kind ?: "offline"
	fun threshold(kind: String) = AlertKind.number(meta.kindMeta[kind]?.defaultThreshold ?: 0.0)
	fun duration(kind: String) = "${meta.kindMeta[kind]?.defaultDuration ?: 5}"

	var name by remember { mutableStateOf(rule?.name.orEmpty()) }
	var kind by remember { mutableStateOf(firstKind) }
	var severity by remember { mutableStateOf(rule?.severity ?: "warning") }
	var limit by remember { mutableStateOf(rule?.let { AlertKind.number(it.threshold) } ?: threshold(firstKind)) }
	var minutes by remember { mutableStateOf(rule?.let { "${it.durationMin}" } ?: duration(firstKind)) }
	var school by remember {
		mutableStateOf(if (rule != null) rule.schoolId.orEmpty() else if (meta.canManageGlobal) "" else meta.schools.firstOrNull()?.id.orEmpty())
	}
	var channels by remember { mutableStateOf(rule?.channelIds.orEmpty()) }
	var enabled by remember { mutableStateOf(rule?.enabled ?: true) }

	val limits = meta.kindMeta[kind]
	val value = limit.replace(',', '.').toDoubleOrNull()
	val limitValid = limits?.unit == null ||
		(value != null && value >= (limits.min ?: 0.0) && value <= (limits.max ?: Double.MAX_VALUE))
	val durationValid = limits?.usesDuration != true || (minutes.toIntOrNull() ?: 0) > 0

	FormDialog(
		title = if (rule == null) "Yeni uyarı kuralı" else "Uyarı kuralını düzenle",
		subtitle = "Kural her dakika değerlendirilir.",
		saveEnabled = name.isNotBlank() && limitValid && durationValid && (meta.canManageGlobal || school.isNotEmpty()),
		onDismiss = close,
		onSave = {
			vm.saveRule(
				rule?.id,
				jsonOf(
					"name" to name,
					"kind" to kind,
					"severity" to severity,
					"threshold" to if (limits?.unit == null) 0 else value,
					"durationMin" to (minutes.toIntOrNull() ?: limits?.defaultDuration ?: 5),
					"channelIds" to channels,
					"enabled" to enabled,
					"schoolId" to school
				),
				close
			)
		}
	) {
		FormText("Kural adı", name, { name = it }, placeholder = "ör. Tahta 30 dk çevrimdışı")
		WebLabeledSelect("Ne izlensin?", meta.kinds.map { it to AlertKind.label(it) }, kind, {
			if (it != kind) {
				kind = it
				limit = threshold(it)
				minutes = duration(it)
			}
		})
		AlertKind.thresholdLabel(limits?.unit)?.let { label ->
			FormNumber(label, limit, { limit = it }, decimal = true)
			if (!limitValid) {
				WebAlert(
					"${AlertKind.number(limits?.min ?: 0.0)} ile ${AlertKind.number(limits?.max ?: 0.0)} arasında bir değer girin.",
					p.error,
					Icons.Filled.Error
				)
			}
		}
		WebNotice(AlertKind.hint(kind))
		if (limits?.usesDuration == true) {
			FormNumber("Ortalama süresi (dk)", minutes, { minutes = it })
			WebNotice("Kısa süreli ani yükselmeler uyarı açmaz; en az iki ölçüm gerekir.")
		}
		WebLabeledSelect("Önem düzeyi", listOf("critical" to "Kritik", "warning" to "Uyarı", "info" to "Bilgi"), severity, { severity = it })
		WebLabeledSelect(
			"Kapsam",
			(if (meta.canManageGlobal) listOf("" to "Tüm okullar") else emptyList()) + meta.schools.map { it.id to it.name },
			school,
			{ school = it }
		)
		if (!meta.canManageGlobal) WebNotice("Okul yöneticileri yalnızca kendi okullarına ait kural oluşturabilir.")
		WebField("Bildirim kanalları") {
			val manageable = meta.channels.filter { it.manageable }
			if (manageable.isEmpty()) WebNotice("Henüz bildirim kanalı yok; uyarı yalnızca konsolda görünür.")
			FormMultiChoice(manageable.map { it.id to "${it.name} (${channelKindLabel(it.kind)})" }, channels) { channels = channels.toggled(it) }
		}
		WebToggle("Kural etkin", enabled) { enabled = it }
	}
}

// ---------------------------------------------------------------------------
// Channels
// ---------------------------------------------------------------------------

private fun channelKindLabel(kind: String): String = when (kind) {
	"email" -> "E-posta"
	"telegram" -> "Telegram"
	"webhook" -> "Webhook"
	else -> kind
}

private fun channelTarget(channel: ChannelRow): String = when (channel.kind) {
	"email" -> channel.config?.to?.joinToString(", ")
	"telegram" -> channel.config?.chatId
	else -> channel.config?.url
}?.ifBlank { null } ?: "—"

@Composable
private fun ChannelsTab(vm: AppViewModel) {
	val p = tebesirColors()
	val meta = vm.alertMeta
	var editing by remember { mutableStateOf<ChannelRow?>(null) }
	var creating by remember { mutableStateOf(false) }
	var deleting by remember { mutableStateOf<ChannelRow?>(null) }

	WebNotice("Kurallar açılan ve çözülen uyarıları bu kanallara gönderir. Bir kanalı kaydettikten sonra test bildirimi göndererek doğrulayın.")
	WebButton("Yeni kanal", Icons.Filled.Add, tone = WebTone.Primary, enabled = meta != null) { creating = true }
	if (meta == null) {
		LoadingOrError(vm.loading, "Bildirim kanalları yüklenemedi.") { vm.loadAlertMeta() }
		return
	}
	// Channels that exist but cannot deliver, because the server lacks their settings.
	if (!meta.capabilities.smtp && meta.channels.any { it.kind == "email" }) {
		WebAlert("Sunucuda SMTP_URL tanımlı değil; e-posta gönderilemez.", p.warning, Icons.Filled.Warning)
	}
	if (!meta.capabilities.telegram && meta.channels.any { it.kind == "telegram" }) {
		WebAlert("Sunucuda TELEGRAM_BOT_TOKEN tanımlı değil; Telegram bildirimleri gönderilemez.", p.warning, Icons.Filled.Warning)
	}
	if (meta.channels.isEmpty()) {
		WebEmptyPanel("Henüz bildirim kanalı yok. BT ekibinin e-posta grubunu ekleyerek başlayın.")
	} else {
		WebPanel {
			meta.channels.forEach { channel ->
				WebTableRow {
					Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
						Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
							WebRowText(channel.name, "${channelKindLabel(channel.kind)} · ${channelTarget(channel)}")
							WebBadge(if (channel.enabled) "Açık" else "Kapalı", tone = p.success.takeIf { channel.enabled })
						}
						WebMuted(if (channel.usedBy.isEmpty()) "Kullanılmıyor" else "Kullanan kurallar: ${channel.usedBy.joinToString(", ")}")
						if (channel.manageable) {
							WebActions {
								WebButton("Test gönder", Icons.AutoMirrored.Filled.Send, tone = WebTone.Ghost, enabled = !vm.busy) { vm.testChannel(channel.id) }
								WebButton("Düzenle", Icons.Filled.Edit, tone = WebTone.Ghost) { editing = channel }
								WebButton("Sil", Icons.Filled.Delete, tone = WebTone.Danger) { deleting = channel }
							}
						}
					}
				}
			}
		}
	}

	if (creating) ChannelDialog(vm, meta.capabilities, null) { creating = false }
	editing?.let { ChannelDialog(vm, meta.capabilities, it) { editing = null } }
	ConfirmDialog(
		deleting,
		title = { "“${it.name}” kanalını sil" },
		message = {
			if (it.usedBy.isEmpty()) "Kanal silinir. Bu işlem geri alınamaz."
			else "Kanal silinir ve şu kurallardan çıkarılır: ${it.usedBy.joinToString(", ")}. Bu işlem geri alınamaz."
		},
		onDismiss = { deleting = null }
	) { vm.deleteChannel(it.id) }
}

@Composable
private fun ChannelDialog(vm: AppViewModel, capabilities: NotifyCapabilities, channel: ChannelRow?, close: () -> Unit) {
	val p = tebesirColors()
	var name by remember { mutableStateOf(channel?.name.orEmpty()) }
	var kind by remember { mutableStateOf(channel?.kind ?: "email") }
	var enabled by remember { mutableStateOf(channel?.enabled ?: true) }
	var recipients by remember { mutableStateOf(channel?.config?.to.orEmpty().joinToString("\n")) }
	var chatId by remember { mutableStateOf(channel?.config?.chatId.orEmpty()) }
	var url by remember { mutableStateOf(channel?.config?.url.orEmpty()) }
	val target = when (kind) {
		"email" -> words(recipients)
		"telegram" -> chatId
		else -> url
	}

	@Composable
	fun Setup(ready: Boolean, ok: String, missing: String) {
		if (ready) WebNotice(ok) else WebAlert(missing, p.warning, Icons.Filled.Warning)
	}

	FormDialog(
		title = if (channel == null) "Yeni bildirim kanalı" else "Bildirim kanalını düzenle",
		saveEnabled = name.isNotBlank() && if (target is List<*>) target.isNotEmpty() else target.toString().isNotBlank(),
		onDismiss = close,
		onSave = {
			val field = when (kind) {
				"email" -> "to"
				"telegram" -> "chatId"
				else -> "url"
			}
			vm.saveChannel(channel?.id, jsonOf("name" to name, "kind" to kind, "enabled" to enabled, field to target), close)
		}
	) {
		FormText("Kanal adı", name, { name = it }, placeholder = "ör. BT e-posta grubu")
		WebLabeledSelect("Tür", listOf("email", "telegram", "webhook").map { it to channelKindLabel(it) }, kind, { kind = it })
		when (kind) {
			"email" -> {
				FormText("Alıcılar", recipients, { recipients = it }, placeholder = "Her satıra bir adres", lines = 2, keyboard = KeyboardType.Email)
				Setup(
					capabilities.smtp,
					"Sunucuda SMTP_URL tanımlı; e-postalar bu sunucu üzerinden gider.",
					"Sunucuda SMTP_URL tanımlı değil; e-posta gönderilemez."
				)
			}
			"telegram" -> {
				FormText("Sohbet kimliği (chat id)", chatId, { chatId = it }, placeholder = "-1001234567890", mono = true)
				WebNotice("Grup kimlikleri eksiyle başlar (ör. -1001234567890) ya da @kanaladi yazın. Botu önce gruba ekleyin.")
				Setup(
					capabilities.telegram,
					"Sunucuda TELEGRAM_BOT_TOKEN tanımlı.",
					"Sunucuda TELEGRAM_BOT_TOKEN tanımlı değil; Telegram bildirimleri gönderilemez."
				)
			}
			else -> {
				FormText("Adres (URL)", url, { url = it }, placeholder = "https://…", mono = true, keyboard = KeyboardType.Uri)
				WebNotice("Uyarı ayrıntıları bu adrese JSON olarak POST edilir.")
			}
		}
		WebToggle("Kanal etkin", enabled) { enabled = it }
	}
}
