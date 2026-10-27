package tr.edu.tebesir.mobile.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Email
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.List
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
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
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import tr.edu.tebesir.mobile.AppViewModel
import tr.edu.tebesir.mobile.data.AlertRow
import tr.edu.tebesir.mobile.data.AlertRuleRow
import tr.edu.tebesir.mobile.data.ChannelRow

private val alertJson = Json { ignoreUnknownKeys = true }

@Composable
fun AlertsAdminScreen(vm: AppViewModel, onDevice: (String) -> Unit, initialTab: String = "active") {
	val palette = tebesirColors()
	var tab by remember { mutableStateOf(initialTab) }
	var severity by remember { mutableStateOf("") }
	var confirmDelete by remember { mutableStateOf<AlertRow?>(null) }
	var editRule by remember { mutableStateOf<AlertRuleRow?>(null) }
	var newRule by remember { mutableStateOf(false) }
	var deleteRule by remember { mutableStateOf<AlertRuleRow?>(null) }
	var editChannel by remember { mutableStateOf<ChannelRow?>(null) }
	var newChannel by remember { mutableStateOf(false) }
	var deleteChannel by remember { mutableStateOf<ChannelRow?>(null) }

	val canManage = vm.me?.can("manage_alerts") == true
	val rules = vm.alertMeta?.rules ?: emptyList()
	val channels = vm.alertMeta?.channels ?: emptyList()
	val effectiveTab = if (!canManage && (tab == "rules" || tab == "channels")) "active" else tab

	LaunchedEffect(effectiveTab, severity) {
		if (effectiveTab == "active" || effectiveTab == "history") vm.loadAlerts(effectiveTab, severity)
		else vm.loadAlertMeta()
	}
	LaunchedEffect(Unit) {
		if (canManage) vm.loadAlertMeta()
	}

	val counts = vm.alerts.counts
	val tabs = buildList {
		add(WebTabItem("active", "Etkin uyarılar", Icons.Filled.Notifications, counts.critical + counts.warning + counts.info + counts.acknowledged))
		add(WebTabItem("history", "Çözülenler (7 gün)", Icons.Filled.History, counts.resolved))
		if (canManage) {
			add(WebTabItem("rules", "Kurallar", Icons.Filled.List, rules.size))
			add(WebTabItem("channels", "Bildirim kanalları", Icons.Filled.Email, channels.size))
		}
	}

	LazyColumn(
		contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
		verticalArrangement = Arrangement.spacedBy(12.dp)
	) {
		item {
			WebPageHeader(
				title = "Uyarılar",
				subtitle = "Tahtalardan gelen sorunlar, uyarı kuralları ve bildirim kanalları"
			)
		}

		item {
			WebStatusStrip(
				listOf(
					WebStatusCell("Kritik", counts.critical.toString(), large = true, tint = palette.error, dot = true),
					WebStatusCell("Uyarı", counts.warning.toString(), large = true, tint = palette.warning, dot = true),
					WebStatusCell("Bilgi", counts.info.toString(), large = true, tint = palette.info, dot = true),
					WebStatusCell("Onaylandı", counts.acknowledged.toString(), large = true, tint = palette.secondary),
					WebStatusCell("Son 7 gün çözülen", counts.resolved.toString(), large = true, tint = palette.success),
					WebStatusCell("Etkin kural", rules.count { it.enabled }.toString(), large = true)
				)
			)
		}

		item { WebTabBar(tabs, effectiveTab) { tab = it } }

		if (effectiveTab == "active" || effectiveTab == "history") {
			item {
				Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
					WebLabeledSelect(
						label = "Önem",
						options = listOf(
							"" to "Tümü",
							"critical" to "Kritik",
							"warning" to "Uyarı",
							"info" to "Bilgi"
						),
						value = severity,
						onSelect = { severity = it },
						modifier = Modifier.weight(1f)
					)
					if (severity.isNotBlank()) {
						WebButton("Filtreleri temizle", tone = WebTone.Ghost, onClick = { severity = "" })
					}
				}
			}

			val items = vm.alerts.items
			if (items.isEmpty() && vm.alertsLoading) {
				item { WebPanel { LoadingBox() } }
			} else if (items.isEmpty()) {
				item {
					WebPanel {
						WebEmpty(
							if (severity.isNotBlank()) "Bu filtrelere uyan açık uyarı yok."
							else if (effectiveTab == "active") "Açık uyarı yok. Tüm tahtalar kurallara uygun çalışıyor."
							else "Son 7 günde çözülen uyarı yok."
						)
						if (effectiveTab == "history") WebNotice("Koşul ortadan kalkınca uyarılar kendiliğinden çözülür; burada son 7 gün gösterilir.")
					}
				}
			} else {
				item {
					WebPanel {
						items.forEachIndexed { index, alert ->
							AlertListRow(
								alert = alert,
								history = effectiveTab == "history",
								canAck = vm.me?.can("command") == true,
								canDelete = canManage,
								onOpen = { onDevice(alert.deviceId) },
								onAck = { vm.acknowledge(listOf(alert.id)) {} },
								onDelete = { confirmDelete = alert }
							)
							if (index < items.lastIndex) HorizontalDivider(color = palette.base300)
						}
					}
				}
				if (effectiveTab == "history") {
					item { WebNotice("Koşul ortadan kalkınca uyarılar kendiliğinden çözülür; burada son 7 gün gösterilir.") }
				}
			}
		}

		if (effectiveTab == "rules") {
			item {
				WebSection(
					"Uyarı kuralları",
					trailing = {
						if (canManage) WebButton("Yeni kural", Icons.Filled.Add, tone = WebTone.Primary) { newRule = true }
					}
				) {
					WebNotice("Kurallar her dakika tüm tahtalarda değerlendirilir. Koşul sağlanınca uyarı açılır ve seçili kanallara bildirim gider; koşul geçince uyarı kendiliğinden çözülür.")
					HorizontalDivider(color = palette.base300)
					if (rules.isEmpty()) {
						WebEmpty("Henüz uyarı kuralı yok. Çevrimdışı tahtalar için bir kuralla başlayın.")
					} else {
						rules.forEachIndexed { index, rule ->
							RuleListRow(
								rule = rule,
								channelNames = channels.associate { it.id to it.name },
								onToggle = { vm.toggleRule(rule.id, it) },
								onEdit = { editRule = rule },
								onDelete = { deleteRule = rule }
							)
							if (index < rules.lastIndex) HorizontalDivider(color = palette.base300)
						}
					}
				}
			}
		}

		if (effectiveTab == "channels") {
			item {
				WebSection(
					"Bildirim kanalları",
					trailing = {
						if (canManage) WebButton("Yeni kanal", Icons.Filled.Add, tone = WebTone.Primary) { newChannel = true }
					}
				) {
					WebNotice("Kurallar açılan ve çözülen uyarıları bu kanallara gönderir. Bir kanalı kaydettikten sonra test bildirimi göndererek doğrulayın.")
					HorizontalDivider(color = palette.base300)
					if (channels.isEmpty()) {
						WebEmpty("Henüz bildirim kanalı yok. BT ekibinin e-posta grubunu ekleyerek başlayın.")
					} else {
						channels.forEachIndexed { index, channel ->
							ChannelListRow(
								channel = channel,
								configText = channelConfigText(channel),
								onEdit = { editChannel = channel },
								onDelete = { deleteChannel = channel }
							)
							if (index < channels.lastIndex) HorizontalDivider(color = palette.base300)
						}
					}
				}
			}
		}
	}

	if (confirmDelete != null) {
		val alert = confirmDelete!!
		AlertDialog(
			onDismissRequest = { confirmDelete = null },
			title = { Text("Uyarıyı sil") },
			text = { Text("Bu uyarı kalıcı olarak silinir. Silme işlemi denetim kaydına yazılır.") },
			confirmButton = {
				TextButton(onClick = {
					vm.deleteAlerts(listOf(alert.id)) {}
					confirmDelete = null
				}) { Text("Sil", color = palette.error) }
			},
			dismissButton = { TextButton(onClick = { confirmDelete = null }) { Text("Vazgeç") } }
		)
	}
	if (newRule) RuleDialog(vm, null, { newRule = false })
	editRule?.let { RuleDialog(vm, it, { editRule = null }) }
	deleteRule?.let { rule ->
		AlertDialog(
			onDismissRequest = { deleteRule = null },
			title = { Text("“${rule.name}” kuralını sil") },
			text = { Text("Kural ve ona bağlı tüm açık ve geçmiş uyarılar silinir. Bu işlem geri alınamaz.") },
			confirmButton = {
				TextButton(onClick = {
					vm.deleteRule(rule.id)
					deleteRule = null
				}) { Text("Sil", color = palette.error) }
			},
			dismissButton = { TextButton(onClick = { deleteRule = null }) { Text("Vazgeç") } }
		)
	}
	if (newChannel) ChannelDialog(vm, null, { newChannel = false })
	editChannel?.let { ChannelDialog(vm, it, { editChannel = null }) }
	deleteChannel?.let { channel ->
		AlertDialog(
			onDismissRequest = { deleteChannel = null },
			title = { Text("“${channel.name}” kanalını sil") },
			text = { Text("Kanal silinir. Bu işlem geri alınamaz.") },
			confirmButton = {
				TextButton(onClick = {
					vm.deleteChannel(channel.id)
					deleteChannel = null
				}) { Text("Sil", color = palette.error) }
			},
			dismissButton = { TextButton(onClick = { deleteChannel = null }) { Text("Vazgeç") } }
		)
	}
}

@Composable
private fun AlertListRow(
	alert: AlertRow,
	history: Boolean,
	canAck: Boolean,
	canDelete: Boolean,
	onOpen: () -> Unit,
	onAck: () -> Unit,
	onDelete: () -> Unit
) {
	val palette = tebesirColors()
	Column(Modifier.fillMaxWidth().clickable(onClick = onOpen).padding(horizontal = 12.dp, vertical = 8.dp)) {
		Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
			SeverityBadge(alert.severity)
			Text(alert.ruleName, fontSize = 11.sp, color = palette.baseContent.copy(alpha = 0.6f), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
			Text(
				relativeTime(if (history) alert.resolvedAt else alert.openedAt),
				fontSize = 11.sp,
				fontFamily = FontFamily.Monospace,
				color = palette.baseContent.copy(alpha = 0.5f)
			)
		}
		Text(alert.message, fontSize = 13.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent, maxLines = 2, overflow = TextOverflow.Ellipsis)
		Text(
			listOfNotNull(alert.roomName, alert.schoolName).joinToString(" · ").ifBlank { alert.schoolName },
			fontSize = 11.sp,
			color = palette.baseContent.copy(alpha = 0.65f)
		)
		Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
			Text(alert.deviceName, fontSize = 12.sp, fontWeight = FontWeight.Medium, color = palette.baseContent)
			if (history) {
				WebBadge("Çözüldü", tone = palette.success)
			} else if (alert.status == "acknowledged") {
				WebBadge("Onaylandı", tone = palette.secondary)
			} else {
				WebBadge("Açık", tone = palette.error)
			}
			Spacer(Modifier.weight(1f))
			if (!history && canAck && alert.status == "open") {
				WebButton("Onayla", Icons.Filled.Check, tone = WebTone.Ghost, onClick = onAck)
			}
			if (canDelete) {
				WebButton("Sil", Icons.Filled.Delete, tone = WebTone.Danger, onClick = onDelete)
			}
		}
	}
}

@Composable
private fun RuleListRow(
	rule: AlertRuleRow,
	channelNames: Map<String, String>,
	onToggle: (Boolean) -> Unit,
	onEdit: () -> Unit,
	onDelete: () -> Unit
) {
	val palette = tebesirColors()
	Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp)) {
		Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
			if (rule.manageable) {
				WebToggle(checked = rule.enabled, onChange = onToggle)
			} else {
				Text(if (rule.enabled) "Açık" else "Kapalı", fontSize = 11.sp, color = palette.baseContent.copy(alpha = 0.7f))
			}
			Column(Modifier.weight(1f)) {
				Text(rule.name, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.baseContent)
				Text(
					buildString {
						append(ruleKindLabel(rule.kind))
						append(" · ")
						append(severityLabel(rule.severity))
						if (rule.threshold > 0) append(" · Eşik ${rule.threshold.toInt()}")
						if (rule.durationMin > 0) append(" · ${rule.durationMin} dk")
					},
					fontSize = 11.sp,
					color = palette.baseContent.copy(alpha = 0.6f),
					maxLines = 1,
					overflow = TextOverflow.Ellipsis
				)
				Text(
					rule.schoolName ?: "Tüm okullar",
					fontSize = 11.sp,
					fontFamily = FontFamily.Monospace,
					color = palette.baseContent.copy(alpha = 0.55f)
				)
				Text(
					if (rule.channelIds.isEmpty()) "Yalnızca konsol"
					else rule.channelIds.joinToString(", ") { channelNames[it] ?: "—" },
					fontSize = 11.sp,
					color = palette.baseContent.copy(alpha = 0.6f),
					maxLines = 1,
					overflow = TextOverflow.Ellipsis
				)
			}
			if (rule.openCount > 0) {
				WebBadge(rule.openCount.toString(), tone = palette.warning, mono = true)
			}
		}
		if (rule.manageable) {
			Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
				WebButton("Düzenle", Icons.Filled.Edit, tone = WebTone.Ghost, onClick = onEdit)
				WebButton("Sil", Icons.Filled.Delete, tone = WebTone.Danger, onClick = onDelete)
			}
		}
	}
}

@Composable
private fun ChannelListRow(channel: ChannelRow, configText: String, onEdit: () -> Unit, onDelete: () -> Unit) {
	val palette = tebesirColors()
	Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp)) {
		Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
			Column(Modifier.weight(1f)) {
				Text(channel.name, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.baseContent)
				Text(channelKindLabel(channel.kind), fontSize = 11.sp, color = palette.baseContent.copy(alpha = 0.6f))
			}
			WebBadge(if (channel.enabled) "Açık" else "Kapalı", tone = if (channel.enabled) palette.success else palette.baseContent.copy(alpha = 0.6f))
		}
		if (configText.isNotBlank()) {
			Text(configText, fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent.copy(alpha = 0.6f), maxLines = 2, overflow = TextOverflow.Ellipsis)
		}
		Text(
			if (channel.usedBy.isEmpty()) "Kullanılmıyor" else "Kullanan kurallar: ${channel.usedBy.joinToString(", ")}",
			fontSize = 11.sp,
			color = palette.baseContent.copy(alpha = 0.55f),
			maxLines = 2,
			overflow = TextOverflow.Ellipsis
		)
		if (channel.manageable) {
			Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
				WebButton("Düzenle", Icons.Filled.Edit, tone = WebTone.Ghost, onClick = onEdit)
				WebButton("Sil", Icons.Filled.Delete, tone = WebTone.Danger, onClick = onDelete)
			}
		}
	}
}

@Composable
private fun RuleDialog(vm: AppViewModel, rule: AlertRuleRow?, onDismiss: () -> Unit) {
	val meta = vm.alertMeta
	var name by remember { mutableStateOf(rule?.name ?: "") }
	var kind by remember { mutableStateOf(rule?.kind ?: "offline") }
	var severity by remember { mutableStateOf(rule?.severity ?: "warning") }
	var threshold by remember { mutableStateOf((rule?.threshold ?: 90.0).toInt().toString()) }
	var duration by remember { mutableStateOf((rule?.durationMin ?: 10).toString()) }
	var schoolId by remember { mutableStateOf(rule?.schoolId ?: "") }
	var channels by remember { mutableStateOf(rule?.channelIds ?: emptyList()) }
	var enabled by remember { mutableStateOf(rule?.enabled ?: true) }
	val channelOptions = meta?.channels ?: emptyList()
	val schoolOptions = meta?.schools ?: emptyList()

	FormDialog(
		title = if (rule == null) "Yeni uyarı kuralı" else "Uyarı kuralını düzenle",
		onDismiss = onDismiss,
		saving = vm.busy,
		onSave = {
			vm.saveRule(
				rule?.id,
				buildJsonObject {
					put("name", name)
					put("kind", kind)
					put("severity", severity)
					put("threshold", threshold.toDoubleOrNull() ?: 0.0)
					put("durationMin", duration.toIntOrNull() ?: 10)
					put("schoolId", schoolId.ifBlank { null as String? })
					put("channelIds", buildJsonArray { channels.forEach { add(it) } })
					put("enabled", enabled)
				}.toString()
			) { onDismiss() }
		},
		content = {
			FormText("Kural adı", name, { name = it }, placeholder = "ör. Tahta 30 dk çevrimdışı")
			FormChoice("Ne izlensin?", (meta?.kinds ?: listOf("offline", "disk_usage", "cpu_usage", "temp_high")).map { it to ruleKindLabel(it) }, kind) { kind = it }
			FormChoice("Önem düzeyi", listOf("critical" to "Kritik", "warning" to "Uyarı", "info" to "Bilgi"), severity) { severity = it }
			if (!listOf("offline", "agent_version", "etap_version").contains(kind)) {
				FormNumber("Eşik", threshold, { threshold = it })
			}
			FormNumber("Ortalama süresi", duration, { duration = it })
			FormChoice("Kapsam", listOf("" to "Tüm okullar") + schoolOptions.map { it.id to it.name }, schoolId) { schoolId = it }
			FormMultiChoice(
				"Bildirim kanalları",
				channelOptions.filter { it.manageable }.map { it.id to "${it.name} (${it.kind})" },
				channels
			) { id -> channels = if (channels.contains(id)) channels - id else channels + id }
			FormSwitch("Kural etkin", enabled, { enabled = it })
		}
	)
}

@Composable
private fun ChannelDialog(vm: AppViewModel, channel: ChannelRow?, onDismiss: () -> Unit) {
	var name by remember { mutableStateOf(channel?.name ?: "") }
	var kind by remember { mutableStateOf(channel?.kind ?: "email") }
	var enabled by remember { mutableStateOf(channel?.enabled ?: true) }
	var to by remember { mutableStateOf(channel?.config?.let { configString(it, "to") } ?: "") }
	var chatId by remember { mutableStateOf(channel?.config?.let { configString(it, "chatId") } ?: "") }
	var url by remember { mutableStateOf(channel?.config?.let { configString(it, "url") } ?: "") }

	FormDialog(
		title = if (channel == null) "Yeni bildirim kanalı" else "Bildirim kanalını düzenle",
		onDismiss = onDismiss,
		saving = vm.busy,
		onSave = {
			vm.saveChannel(
				channel?.id,
				buildJsonObject {
					put("name", name)
					put("kind", kind)
					put("enabled", enabled)
					if (kind == "email") put("to", to)
					if (kind == "telegram") put("chatId", chatId)
					if (kind == "webhook") put("url", url)
				}.toString()
			) { onDismiss() }
		},
		content = {
			FormText("Kanal adı", name, { name = it }, placeholder = "ör. BT e-posta grubu")
			FormChoice("Tür", listOf("email" to "E-posta", "telegram" to "Telegram", "webhook" to "Webhook"), kind) { kind = it }
			when (kind) {
				"email" -> FormText("Alıcılar", to, { to = it }, placeholder = "virgülle ayırın", singleLine = false, lines = 2)
				"telegram" -> FormText("Sohbet kimliği (chat id)", chatId, { chatId = it })
				"webhook" -> FormText("Adres (URL)", url, { url = it }, placeholder = "https://…", monospace = true)
			}
			FormSwitch("Kanal etkin", enabled, { enabled = it })
		}
	)
}

private fun channelConfigText(channel: ChannelRow): String {
	val config = channel.config ?: return ""
	return when (channel.kind) {
		"email" -> configString(config, "to").let { if (it.isBlank()) "" else "Alıcılar: $it" }
		"telegram" -> configString(config, "chatId").let { if (it.isBlank()) "" else "Chat: $it" }
		"webhook" -> configString(config, "url")
		else -> ""
	}
}

private fun configString(element: JsonElement, key: String): String = runCatching {
	val obj = element.jsonObject
	val value = obj[key] ?: return ""
	if (value is JsonArray) value.joinToString(", ") { it.jsonPrimitive.content }
	else value.jsonPrimitive.content
}.getOrDefault("")

private fun channelKindLabel(kind: String): String = when (kind) {
	"email" -> "E-posta"
	"telegram" -> "Telegram"
	"webhook" -> "Webhook"
	else -> kind
}

private fun ruleKindLabel(kind: String): String = when (kind) {
	"offline" -> "Tahta çevrimdışı"
	"disk_high", "disk_usage" -> "Disk doluluğu"
	"cpu_high", "cpu_usage" -> "Yüksek işlemci kullanımı"
	"temp_high" -> "Yüksek sıcaklık"
	"mem_high", "mem_usage" -> "Yüksek bellek kullanımı"
	"agent_version" -> "Ajan sürümü"
	"etap_version" -> "ETAP sürümü"
	"updates_pending" -> "Bekleyen güncellemeler"
	"forbidden_package" -> "Yasaklı paket kurulu"
	else -> kind
}
