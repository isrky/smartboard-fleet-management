package tr.edu.tebesir.mobile.ui

import androidx.compose.foundation.background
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Inventory2
import androidx.compose.material.icons.filled.Layers
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material.icons.filled.SystemUpdate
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import tr.edu.tebesir.mobile.AppViewModel
import tr.edu.tebesir.mobile.data.SoftwarePolicy

@Composable
fun SoftwareAdminScreen(vm: AppViewModel) {
	val palette = tebesirColors()
	var tab by remember { mutableStateOf("updates") }
	var query by remember { mutableStateOf("") }
	var editPolicy by remember { mutableStateOf<SoftwarePolicy?>(null) }
	var newPolicy by remember { mutableStateOf(false) }
	var deletePolicy by remember { mutableStateOf<SoftwarePolicy?>(null) }
	val data = vm.softwareDetail

	LaunchedEffect(tab, query) {
		if (tab != "inventory") vm.loadSoftware(tab)
		else {
			kotlinx.coroutines.delay(300)
			vm.loadSoftware(tab, query)
		}
	}

	val strip = data?.strip
	val tabs = listOf(
		WebTabItem("updates", "Güncellemeler", Icons.Filled.SystemUpdate),
		WebTabItem("versions", "Sürümler", Icons.Filled.Layers),
		WebTabItem("inventory", "Paket envanteri", Icons.Filled.Inventory2),
		WebTabItem("policies", "Politikalar", Icons.Filled.Shield)
	)

	LazyColumn(
		contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
		verticalArrangement = Arrangement.spacedBy(12.dp)
	) {
		item {
			WebPageHeader(
				title = "Yazılım",
				subtitle = "Tahtalardaki güncellemeler, ETAP sürümleri, kurulu paketler ve paket politikaları"
			)
		}

		item {
			WebStatusStrip(
				listOf(
					WebStatusCell("Tahta", (strip?.total ?: 0).toString(), large = true, detail = "kayıtlı ve etkin"),
					WebStatusCell("Güncelleme bekleyen", (strip?.pending ?: 0).toString(), large = true, detail = "${strip?.upgradablePackages ?: 0} farklı paket"),
					WebStatusCell("Hedef ETAP altında", (strip?.belowTarget ?: 0).toString(), large = true, tint = if ((strip?.belowTarget ?: 0) > 0) palette.warning else palette.baseContent),
					WebStatusCell("Politikaya uymayan", (strip?.nonCompliant ?: 0).toString(), large = true, tint = if ((strip?.nonCompliant ?: 0) > 0) palette.error else palette.baseContent, detail = "${strip?.policies ?: 0} etkin politikaya göre")
				)
			)
		}

		item { WebTabBar(tabs, tab) { tab = it } }

		if (tab == "updates") {
			val rows = data?.updates ?: emptyList()
			item {
				WebSection(
					"Güncelleme bekleyen tahtalar",
					trailing = { WebBadge("${rows.size} tahta · ${rows.sumOf { it.pending }} güncelleme", mono = true) }
				) {
					if (rows.isEmpty()) {
						WebEmpty("Tüm tahtalar güncel")
						WebNotice("Ajanlar bekleyen apt güncellemesi bildirmedi. Liste, tahtalar envanter gönderdikçe yenilenir.")
					} else {
						rows.forEachIndexed { index, board ->
							Row(
								Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
								verticalAlignment = Alignment.CenterVertically,
								horizontalArrangement = Arrangement.spacedBy(8.dp)
							) {
								Box(
									Modifier
										.size(8.dp)
										.clip(CircleShape)
										.background(if (board.status == "online") palette.success else palette.error)
								)
								Column(Modifier.weight(1f)) {
									Text(board.name, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.baseContent, maxLines = 1, overflow = TextOverflow.Ellipsis)
									Text(
										listOfNotNull(board.schoolName, board.roomName).joinToString(" · "),
										fontSize = 11.sp,
										color = palette.baseContent.copy(alpha = 0.6f)
									)
								}
								WebBadge("${board.pending} paket", tone = palette.info, mono = true)
							}
							if (index < rows.lastIndex) HorizontalDivider(color = palette.base300)
						}
					}
				}
			}
		}

		if (tab == "versions") {
			val rows = data?.versions ?: emptyList()
			item {
				WebSection(
					"Okullara göre ETAP sürümleri",
					trailing = { WebBadge(rows.size.toString(), mono = true) }
				) {
					if (rows.isEmpty()) {
						WebEmpty("Bu kapsamda tahta yok.")
					} else {
						rows.forEachIndexed { index, row ->
							Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
								Column(Modifier.weight(1f)) {
									Text(row.schoolName, fontSize = 13.sp, color = palette.baseContent, maxLines = 1, overflow = TextOverflow.Ellipsis)
									Text("ETAP ${row.version ?: "Bildirilmedi"}", fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent.copy(alpha = 0.6f))
								}
								Text("${row.boards} tahta", fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent.copy(alpha = 0.6f))
							}
							if (index < rows.lastIndex) HorizontalDivider(color = palette.base300)
						}
					}
				}
			}
			item {
				WebSection(
					"Okullara göre ajan sürümleri",
					trailing = { WebBadge(rows.size.toString(), mono = true) }
				) {
					if (rows.isEmpty()) {
						WebEmpty("Bu kapsamda tahta yok.")
					} else {
						rows.forEachIndexed { index, row ->
							Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
								Column(Modifier.weight(1f)) {
									Text(row.schoolName, fontSize = 13.sp, color = palette.baseContent, maxLines = 1, overflow = TextOverflow.Ellipsis)
									Text("Ajan ${row.agentVersion ?: "Bildirilmedi"}", fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent.copy(alpha = 0.6f))
								}
								Text("${row.boards} tahta", fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent.copy(alpha = 0.6f))
							}
							if (index < rows.lastIndex) HorizontalDivider(color = palette.base300)
						}
					}
				}
			}
		}

		if (tab == "inventory") {
			item {
				WebSearchField(
					value = query,
					placeholder = "Paket adı",
					onValueChange = { query = it },
					modifier = Modifier.fillMaxWidth()
				)
			}
			val rows = data?.inventory ?: emptyList()
			item {
				WebSection(
					if (query.isBlank()) "En yaygın paketler" else "“$query” için paketler",
					trailing = { WebBadge(rows.size.toString(), mono = true) }
				) {
					if (rows.isEmpty()) {
						WebEmpty(
							if (query.isNotBlank()) "“$query” içeren bir paket hiçbir tahtada kurulu değil."
							else "Henüz paket envanteri yok. Tahtalar bağlandığında ajan kurulu paketleri bildirir."
						)
					} else {
						rows.forEachIndexed { index, pkg ->
							Row(
								Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
								verticalAlignment = Alignment.CenterVertically
							) {
								Column(Modifier.weight(1f)) {
									Text(pkg.name, fontSize = 12.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent, maxLines = 1, overflow = TextOverflow.Ellipsis)
									Text("${pkg.versions} sürüm", fontSize = 11.sp, color = palette.baseContent.copy(alpha = 0.55f))
								}
								Text("${pkg.boards} tahta", fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.primary)
							}
							if (index < rows.lastIndex) HorizontalDivider(color = palette.base300)
						}
					}
				}
			}
		}

		if (tab == "policies") {
			val rows = data?.policies ?: emptyList()
			item {
				WebSection(
					"Paket politikaları",
					trailing = {
						if (data?.canManage == true) WebButton("Yeni politika", Icons.Filled.Add, tone = WebTone.Primary) { newPolicy = true }
					}
				) {
					WebNotice("Politika; tahtalarda bulunması gereken paketleri (ör. eta-register), yasak paketleri ve hedef ETAP sürümünü tanımlar. Uymayan tahtalar burada listelenir ve tek tıkla düzeltilir.")
					HorizontalDivider(color = palette.base300)
					if (rows.isEmpty()) {
						WebEmpty("Henüz paket politikası yok")
					} else {
						rows.forEachIndexed { index, policy ->
							PolicyListRow(
								policy = policy,
								onToggle = { vm.togglePolicy(policy.id, it) },
								onEdit = { editPolicy = policy },
								onDelete = { deletePolicy = policy }
							)
							if (index < rows.lastIndex) HorizontalDivider(color = palette.base300)
						}
					}
				}
			}
		}
	}

	if (newPolicy) PolicyDialog(vm, null, onDismiss = { newPolicy = false })
	editPolicy?.let { policy -> PolicyDialog(vm, policy, onDismiss = { editPolicy = null }) }
	deletePolicy?.let { policy ->
		androidx.compose.material3.AlertDialog(
			onDismissRequest = { deletePolicy = null },
			title = { Text("Politika silinsin mi?") },
			text = { Text("“${policy.name}” silinecek. Tahtalardaki paketler değişmez; yalnızca uyum denetimi durur.") },
			confirmButton = {
				TextButton(onClick = {
					vm.deletePolicy(policy.id)
					deletePolicy = null
				}) { Text("Sil", color = palette.error) }
			},
			dismissButton = { TextButton(onClick = { deletePolicy = null }) { Text("Vazgeç") } }
		)
	}
}

@Composable
private fun PolicyListRow(
	policy: SoftwarePolicy,
	onToggle: (Boolean) -> Unit,
	onEdit: () -> Unit,
	onDelete: () -> Unit
) {
	val palette = tebesirColors()
	Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp)) {
		Row(verticalAlignment = Alignment.CenterVertically) {
			Column(Modifier.weight(1f)) {
				Text(policy.name, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.baseContent)
				Text(
					policy.schoolName ?: policy.groupName ?: "Tüm okullar",
					fontSize = 11.sp,
					color = palette.baseContent.copy(alpha = 0.6f)
				)
			}
			if (policy.manageable) {
				WebToggle(checked = policy.enabled, onChange = onToggle)
			} else {
				WebBadge(if (policy.enabled) "Etkin" else "Devre dışı", tone = if (policy.enabled) palette.success else null)
			}
		}
		if (policy.required.isNotEmpty()) {
			Text("Zorunlu: ${policy.required.joinToString(", ")}", fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.success, maxLines = 2, overflow = TextOverflow.Ellipsis)
		}
		if (policy.forbidden.isNotEmpty()) {
			Text("Yasaklı: ${policy.forbidden.joinToString(", ")}", fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.error, maxLines = 2)
		}
		policy.targetEtapVersion?.let {
			Text("Hedef ETAP: $it", fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent)
		}
		if (policy.manageable) {
			Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
				WebButton("Düzenle", Icons.Filled.Edit, tone = WebTone.Ghost, onClick = onEdit)
				WebButton("Sil", Icons.Filled.Delete, tone = WebTone.Danger, onClick = onDelete)
			}
		}
	}
}

@Composable
private fun PolicyDialog(vm: AppViewModel, policy: SoftwarePolicy?, onDismiss: () -> Unit) {
	val data = vm.softwareDetail
	var name by remember { mutableStateOf(policy?.name ?: "") }
	var scope by remember {
		mutableStateOf(if (policy?.groupId != null) "group" else if (policy?.schoolId != null) "school" else "global")
	}
	var schoolId by remember { mutableStateOf(policy?.schoolId ?: "") }
	var groupId by remember { mutableStateOf(policy?.groupId ?: "") }
	var required by remember { mutableStateOf(policy?.required?.joinToString("\\n") ?: "") }
	var forbidden by remember { mutableStateOf(policy?.forbidden?.joinToString("\\n") ?: "") }
	var target by remember { mutableStateOf(policy?.targetEtapVersion ?: "") }
	var enabled by remember { mutableStateOf(policy?.enabled ?: true) }
	val groups = data?.groups ?: emptyList()
	val schools = data?.schools ?: emptyList()

	FormDialog(
		title = if (policy == null) "Yeni paket politikası" else "Politikayı düzenle",
		onDismiss = onDismiss,
		saving = vm.busy,
		onSave = {
			val body = buildJsonObject {
				put("name", name)
				put("scope", scope)
				if (scope == "school") put("schoolId", schoolId)
				if (scope == "group") put("groupId", groupId)
				put("required", buildJsonArray { required.split("\\n", ",").map { it.trim() }.filter { it.isNotBlank() }.forEach { add(it) } })
				put("forbidden", buildJsonArray { forbidden.split("\\n", ",").map { it.trim() }.filter { it.isNotBlank() }.forEach { add(it) } })
				put("targetEtapVersion", target.ifBlank { null as String? })
				put("enabled", enabled)
			}.toString()
			vm.savePolicy(policy?.id, body) { onDismiss() }
		},
		content = {
			FormText("Politika adı", name, { name = it }, placeholder = "ör. MEB temel paketler")
			FormChoice(
				"Kapsam",
				listOfNotNull(
					"global".takeIf { data?.canCreateGlobal == true }?.let { it to "Tüm okullar" },
					"school" to "Okul",
					"group".takeIf { groups.isNotEmpty() }?.let { it to "Grup" }
				),
				scope
			) { scope = it }
			if (scope == "school") {
				FormChoice("Okul", schools.map { it.id to it.name }, schoolId) { schoolId = it }
			}
			if (scope == "group") {
				FormChoice(
					"Tahta grubu",
					groups.map { it.id to "${it.name}${it.schoolName?.let { s -> " · $s" } ?: ""}" },
					groupId
				) { groupId = it }
			}
			FormText("Zorunlu paketler", required, { required = it }, placeholder = "Her satıra bir paket", singleLine = false, monospace = true)
			FormText("Yasak paketler", forbidden, { forbidden = it }, placeholder = "Her satıra bir paket", singleLine = false, monospace = true)
			FormText("Hedef ETAP sürümü", target, { target = it }, placeholder = "Örn. 23.4", monospace = true)
			FormSwitch("Etkin", enabled, { enabled = it })
		}
	)
}
