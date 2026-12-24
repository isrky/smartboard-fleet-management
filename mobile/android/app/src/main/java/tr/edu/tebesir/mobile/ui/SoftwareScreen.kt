package tr.edu.tebesir.mobile.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Inventory2
import androidx.compose.material.icons.filled.Layers
import androidx.compose.material.icons.filled.Update
import androidx.compose.material.icons.filled.VerifiedUser
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.key
import androidx.compose.ui.unit.dp
import java.text.Collator
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import tr.edu.tebesir.mobile.AppViewModel
import tr.edu.tebesir.mobile.SoftwareQuery
import tr.edu.tebesir.mobile.data.PolicySummary
import tr.edu.tebesir.mobile.data.SoftwareDetail
import tr.edu.tebesir.mobile.data.SoftwarePolicy
import tr.edu.tebesir.mobile.data.SoftwareVersionRow
import tr.edu.tebesir.mobile.data.jsonOf

@Composable
fun SoftwareAdminScreen(vm: AppViewModel, onDevice: (String) -> Unit) {
	val p = tebesirColors()
	var tab by rememberSaveable { mutableStateOf("updates") }
	var text by rememberSaveable { mutableStateOf("") }
	val query = SoftwareQuery(tab, if (tab == "inventory") text.trim() else "")
	LaunchedEffect(query) {
		if (query.text.isNotEmpty()) delay(300)
		vm.loadSoftware(query)
	}

	val strip = vm.softwareDetail?.strip
	// Right after switching tabs the old tab's rows are still loaded.
	val data = vm.softwareDetail?.takeIf { it.tab == tab }
	WebPage(onRefresh = { vm.loadSoftware(query) }) {
		WebPageHeader("Yazılım", "Tahtalardaki güncellemeler, ETAP sürümleri, kurulu paketler ve paket politikaları")
		WebStatusStrip(
			listOf(
				WebStatusCell("Tahta", "${strip?.total ?: "—"}", large = true),
				WebStatusCell("Güncelleme bekleyen", "${strip?.pending ?: "—"}", large = true, tint = p.warning.takeIf { (strip?.pending ?: 0) > 0 }),
				WebStatusCell("Hedef ETAP altında", "${strip?.belowTarget ?: "—"}", large = true, tint = p.warning.takeIf { (strip?.belowTarget ?: 0) > 0 }),
				WebStatusCell("Politikaya uymayan", "${strip?.nonCompliant ?: "—"}", large = true, tint = p.error.takeIf { (strip?.nonCompliant ?: 0) > 0 })
			)
		)
		WebTabBar(
			listOf(
				WebTabItem("updates", "Güncellemeler", Icons.Filled.Update),
				WebTabItem("versions", "Sürümler", Icons.Filled.Layers),
				WebTabItem("inventory", "Paket envanteri", Icons.Filled.Inventory2),
				WebTabItem("policies", "Politikalar", Icons.Filled.VerifiedUser)
			),
			tab
		) { tab = it }
		if (tab == "inventory") WebSearchField(text, "libreoffice, firefox-esr, eta-…", { text = it }, Modifier.fillMaxWidth())
		if (data == null) {
			LoadingOrError(vm.loading, "Yazılım bilgileri yüklenemedi.") { vm.loadSoftware(query) }
			return@WebPage
		}
		when (tab) {
			"updates" -> UpdatesTab(data, onDevice)
			"versions" -> {
				WebColumns {
					VersionTable("Okullara göre ETAP sürümleri", data.versions.orEmpty()) { it.version }
					InColumn(1) { VersionTable("Okullara göre ajan sürümleri", data.versions.orEmpty()) { it.agentVersion } }
				}
			}
			"inventory" -> InventoryTab(data, query.text)
			else -> PoliciesTab(vm, data)
		}
	}
}

@Composable
private fun UpdatesTab(data: SoftwareDetail, onDevice: (String) -> Unit) {
	val p = tebesirColors()
	val rows = data.updates.orEmpty()
	if (rows.isEmpty()) {
		WebAlert(
			"Tüm tahtalar güncel. Ajanlar bekleyen apt güncellemesi bildirmedi. Liste, tahtalar envanter gönderdikçe yenilenir.",
			p.success,
			Icons.Filled.CheckCircle
		)
		return
	}
	WebSection("Güncelleme bekleyen tahtalar") {
		WebNotice("${rows.size} tahta · ${rows.sumOf { it.pending }} güncelleme", Modifier.padding(12.dp))
		rows.forEach { board ->
			WebTableRow({ onDevice(board.id) }) {
				StatusDot(board.status == "online", Modifier.align(Alignment.CenterVertically))
				WebRowText(board.name, listOfNotNull(board.schoolName, board.roomName).filter { it.isNotBlank() }.joinToString(" · "))
				WebBadge("${board.pending}", tone = p.info, mono = true)
			}
		}
	}
}

/** Orders versions by their numbers, so 0.10 comes after 0.9. */
private val byVersion = Comparator<String> { a, b ->
	val left = Regex("\\d+").findAll(a).map { it.value.toLongOrNull() ?: 0 }.toList()
	val right = Regex("\\d+").findAll(b).map { it.value.toLongOrNull() ?: 0 }.toList()
	(0 until maxOf(left.size, right.size))
		.firstNotNullOfOrNull { index -> (left.getOrElse(index) { 0 }).compareTo(right.getOrElse(index) { 0 }).takeIf { it != 0 } }
		?: a.compareTo(b)
}

/** The server counts boards per ETAP and agent version together; each table shows one of the two. */
@Composable
private fun VersionTable(title: String, rows: List<SoftwareVersionRow>, version: (SoftwareVersionRow) -> String?) {
	val totals = rows
		.groupBy { it.schoolName to (version(it) ?: "Bilinmiyor") }
		.map { (key, group) -> Triple(key.first, key.second, group.sumOf { it.boards }) }
		.sortedWith(compareBy<Triple<String, String, Int>, String>(Collator.getInstance(tr)::compare) { it.first }.thenComparing({ it.second }, byVersion.reversed()))
	WebSection(title) {
		if (totals.isEmpty()) WebEmpty("Bu kapsamda tahta yok.")
		totals.forEach { (school, name, boards) ->
			WebTableRow {
				WebRowText(school)
				WebMuted(name, mono = true, tint = tebesirColors().baseContent)
				WebMuted("$boards tahta", mono = true)
			}
		}
	}
}

@Composable
private fun InventoryTab(data: SoftwareDetail, query: String) {
	val p = tebesirColors()
	val rows = data.inventory.orEmpty()
	if (rows.isEmpty()) {
		WebEmptyPanel(
			if (query.isEmpty()) "Henüz paket envanteri yok. Tahtalar bağlandığında ajan kurulu paketleri bildirir."
			else "“$query” içeren bir paket hiçbir tahtada kurulu değil."
		)
		return
	}
	WebSection(if (query.isEmpty()) "En yaygın paketler" else "“$query” için paketler", trailing = { WebBadge("${rows.size}", mono = true) }) {
		rows.forEach { pkg ->
			WebTableRow {
				WebRowText(pkg.name, "${pkg.versions} sürüm", mono = true)
				WebBar(pkg.boards.toFloat() / data.strip.total.coerceAtLeast(1), p.primary, Modifier.width(64.dp).align(Alignment.CenterVertically))
				WebMuted("${pkg.boards} tahta", mono = true)
			}
		}
	}
}

@Composable
private fun PoliciesTab(vm: AppViewModel, data: SoftwareDetail) {
	var editing by remember { mutableStateOf<Editing<SoftwarePolicy>?>(null) }
	var deleting by remember { mutableStateOf<SoftwarePolicy?>(null) }
	WebPageHeader(
		"Paket politikaları",
		actions = if (data.canManage) ({
			WebButton("Yeni politika", Icons.Filled.Add, tone = WebTone.Primary) { editing = Editing(null) }
		}) else null
	)
	if (data.policies.isEmpty()) {
		WebEmptyPanel(
			"Henüz paket politikası yok",
			"Politika; tahtalarda bulunması gereken paketleri (ör. eta-register), yasak paketleri ve hedef ETAP sürümünü tanımlar. Uymayan tahtaların sayısı burada görünür."
		)
	} else {
		WebPanel {
			data.policies.forEach { policy ->
				WebTableRow {
					Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
						Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
							WebRowText(policy.name, policy.groupName?.let { "Grup: $it" } ?: policy.schoolName ?: "Tüm okullar", titleLines = 2)
							if (!policy.enabled) WebBadge("Devre dışı")
						}
						WebMuted(
							listOfNotNull(
								"+${policy.required.size}",
								"−${policy.forbidden.size}",
								policy.targetEtapVersion?.ifBlank { null }?.let { "ETAP ≥ $it" }
							).joinToString(" / "),
							mono = true
						)
						policy.summary?.let { Compliance(it) }
						if (policy.manageable) {
							WebActions {
								WebButton(if (policy.enabled) "Devre dışı bırak" else "Etkinleştir", tone = WebTone.Ghost, enabled = !vm.busy) {
									vm.togglePolicy(policy.id, !policy.enabled)
								}
								WebButton("Düzenle", Icons.Filled.Edit, tone = WebTone.Ghost) { editing = Editing(policy) }
								WebButton("Sil", Icons.Filled.Delete, tone = WebTone.Danger) { deleting = policy }
							}
						}
					}
				}
			}
		}
	}
	editing?.let { PolicyDialog(vm, data, it.item) { editing = null } }
	ConfirmDialog(
		deleting,
		title = { "Politika silinsin mi?" },
		message = { "“${it.name}” silinecek. Tahtalardaki paketler değişmez; yalnızca uyum denetimi durur." },
		onDismiss = { deleting = null }
	) { vm.deletePolicy(it.id) }
}

@Composable
private fun Compliance(s: PolicySummary) {
	val p = tebesirColors()
	WebActions {
		WebBadge("Uyumlu ${s.compliant}/${s.boards}", tone = if (s.compliant == s.boards) p.success else p.warning)
		if (s.missingRequired > 0) WebBadge("Eksik paket: ${s.missingRequired}", tone = p.error)
		if (s.forbiddenPresent > 0) WebBadge("Yasak paket: ${s.forbiddenPresent}", tone = p.error)
		if (s.belowTarget > 0) WebBadge("Hedef sürüm altında: ${s.belowTarget}", tone = p.warning)
		if (s.etapUnknown > 0) WebBadge("Sürümü bilinmeyen: ${s.etapUnknown}")
	}
}

@Composable
private fun PolicyDialog(vm: AppViewModel, data: SoftwareDetail, policy: SoftwarePolicy?, close: () -> Unit) {
	var name by remember { mutableStateOf(policy?.name.orEmpty()) }
	var scope by remember {
		mutableStateOf(
			when {
				policy == null -> if (data.canCreateGlobal) "global" else "school"
				policy.groupId != null -> "group"
				policy.schoolId != null -> "school"
				else -> "global"
			}
		)
	}
	var school by remember { mutableStateOf(policy?.schoolId ?: data.schools.singleOrNull()?.id.orEmpty()) }
	var group by remember { mutableStateOf(policy?.groupId.orEmpty()) }
	var required by remember { mutableStateOf(policy?.required.orEmpty().joinToString("\n")) }
	var forbidden by remember { mutableStateOf(policy?.forbidden.orEmpty().joinToString("\n")) }
	var target by remember { mutableStateOf(policy?.targetEtapVersion.orEmpty()) }
	var enabled by remember { mutableStateOf(policy?.enabled ?: true) }
	FormDialog(
		title = if (policy == null) "Yeni paket politikası" else "Politikayı düzenle",
		saveEnabled = name.isNotBlank() && (scope != "school" || school.isNotEmpty()) && (scope != "group" || group.isNotEmpty()),
		onDismiss = close,
		onSave = {
			vm.savePolicy(
				policy?.id,
				jsonOf(
					"name" to name,
					"scope" to scope,
					"schoolId" to if (scope == "school") school else "",
					"groupId" to if (scope == "group") group else "",
					"required" to words(required),
					"forbidden" to words(forbidden),
					"targetEtapVersion" to target,
					"enabled" to enabled
				),
				close
			)
		}
	) {
		FormText("Politika adı", name, { name = it }, placeholder = "ör. MEB temel paketler")
		WebLabeledSelect(
			"Kapsam",
			listOfNotNull(
				("global" to "Tüm okullar").takeIf { data.canCreateGlobal },
				"school" to "Okul",
				("group" to "Grup").takeIf { data.groups.isNotEmpty() }
			),
			scope,
			{ scope = it }
		)
		if (scope == "school") WebLabeledSelect("Okul", listOf("" to "Seçin") + data.schools.map { it.id to it.name }, school, { school = it })
		if (scope == "group") {
			WebLabeledSelect(
				"Tahta grubu",
				listOf("" to "Seçin") + data.groups.map { it.id to listOfNotNull(it.schoolName, it.name).joinToString(" · ") },
				group,
				{ group = it }
			)
		}
		FormText("Zorunlu paketler", required, { required = it }, placeholder = "Her satıra bir paket", lines = 3, mono = true)
		FormText("Yasak paketler", forbidden, { forbidden = it }, placeholder = "Her satıra bir paket", lines = 3, mono = true)
		WebNotice("Paket adlarını boşluk, virgül veya satır ile ayırın.")
		FormText("Hedef ETAP sürümü", target, { target = it }, placeholder = "Boş bırakılırsa sürüm denetlenmez. Ör. 23.4", mono = true)
		WebToggle("Etkin", enabled) { enabled = it }
	}
}
