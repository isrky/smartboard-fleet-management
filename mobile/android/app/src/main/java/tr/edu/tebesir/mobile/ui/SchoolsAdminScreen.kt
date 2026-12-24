package tr.edu.tebesir.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Error
import androidx.compose.material.icons.filled.SwapHoriz
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.serialization.json.add
import tr.edu.tebesir.mobile.AppViewModel
import tr.edu.tebesir.mobile.data.RoomRow
import tr.edu.tebesir.mobile.data.SchoolDetail
import tr.edu.tebesir.mobile.data.SchoolGroup
import tr.edu.tebesir.mobile.data.SchoolRow
import tr.edu.tebesir.mobile.data.jsonOf

private fun town(school: SchoolRow): String =
	listOfNotNull(school.district, school.city).filter { it.isNotBlank() }.joinToString(" / ")

@Composable
fun SchoolsAdminScreen(vm: AppViewModel, onOpen: (String) -> Unit) {
	val p = tebesirColors()
	var query by rememberSaveable { mutableStateOf("") }
	var editing by remember { mutableStateOf<Editing<SchoolRow>?>(null) }
	LaunchedEffect(Unit) { vm.loadSchools() }

	val data = vm.schools
	val all = data?.schools.orEmpty()
	val needle = query.trim().lowercase(tr)
	val rows = all.filter { school ->
		listOfNotNull(school.name, school.code, school.city, school.district).any { needle in it.lowercase(tr) }
	}
	val boards = all.sumOf { it.devices }
	val online = all.sumOf { it.online }

	WebPage(onRefresh = { vm.loadSchools() }) {
		WebPageHeader(
			"Okullar ve sınıflar",
			"Kapsamınızdaki okullar, sınıfları ve tahtaları",
			actions = if (data?.canCreate == true) ({
				WebButton("Okul ekle", Icons.Filled.Add, tone = WebTone.Primary) { editing = Editing(null) }
			}) else null
		)
		if (data == null) {
			LoadingOrError(vm.loading, "Okullar yüklenemedi.") { vm.loadSchools() }
			return@WebPage
		}
		WebStatusStrip(
			listOf(
				WebStatusCell("Okul", "${all.size}", large = true),
				WebStatusCell("Sınıf", "${all.sumOf { it.rooms.size }}", large = true),
				WebStatusCell("Tahta", "$boards", large = true),
				WebStatusCell("Çevrimiçi", "$online", large = true, tint = p.success),
				WebStatusCell("Çevrimdışı", "${boards - online}", large = true, tint = p.error)
			)
		)
		WebSearchField(query, "Okul adı, MEB kodu, il veya ilçe", { query = it }, Modifier.fillMaxWidth())
		WebMuted(if (needle.isEmpty()) "${all.size} okul" else "${all.size} okuldan ${rows.size} tanesi", mono = true)
		when {
			all.isEmpty() -> WebEmptyPanel(
				"Henüz okul yok",
				if (data.canCreate) "İlk okulu ekleyin; ardından sınıfları tanımlayıp tahtaları kaydedebilirsiniz."
				else "Kapsamınıza atanmış okul bulunmuyor. İl/ilçe BT yöneticinizden okul yetkisi isteyin."
			)
			rows.isEmpty() -> WebEmptyPanel(
				"“${query.trim()}” ile eşleşen okul yok",
				"Okul adının bir kısmını, 6 haneli MEB kurum kodunu ya da il/ilçe adını deneyin."
			) { WebButton("Filtreleri temizle", Icons.Filled.Close) { query = "" } }
			else -> {
				WebPanel {
					rows.forEach { school ->
						WebTableRow({ onOpen(school.id) }) {
							WebRowText(
								school.name,
								listOf(school.code?.let { "MEB $it" } ?: "MEB kodu yok", "${school.rooms.size} sınıf", town(school))
									.filter { it.isNotBlank() }.joinToString(" · "),
								listOfNotNull(school.contactName, school.contactPhone).filter { it.isNotBlank() }.joinToString(" · ")
							)
							if (school.devices > 0) WebBadge("${school.online}/${school.devices}", tone = p.success, mono = true)
							if (vm.can("manage_school")) WebIconButton(Icons.Filled.Edit, "${school.name} bilgilerini düzenle") { editing = Editing(school) }
						}
					}
				}
				WebNotice("Tahta sayıları iptal edilmemiş kayıtları gösterir; çevrimiçi durumu canlı güncellenir.")
			}
		}
	}
	editing?.let { SchoolDialog(vm, it.item) { editing = null } }
}

@Composable
fun SchoolDetailScreen(vm: AppViewModel, schoolId: String, onDevice: (String) -> Unit, onClose: () -> Unit) {
	val p = tebesirColors()
	var editSchool by remember { mutableStateOf(false) }
	var room by remember { mutableStateOf<Editing<RoomRow>?>(null) }
	var group by remember { mutableStateOf<Editing<SchoolGroup>?>(null) }
	var assign by remember { mutableStateOf(false) }
	var deleteRoom by remember { mutableStateOf<RoomRow?>(null) }
	var deleteGroup by remember { mutableStateOf<SchoolGroup?>(null) }
	var deleteSchool by remember { mutableStateOf<SchoolRow?>(null) }
	LaunchedEffect(schoolId) { vm.loadSchool(schoolId) }

	// Another school may still be loaded from the previous page.
	val detail = vm.schoolDetail?.takeIf { it.school.id == schoolId }
	WebPage(onRefresh = { vm.loadSchool(schoolId) }) {
		if (detail == null) {
			LoadingOrError(vm.loading, "Okul yüklenemedi.") { vm.loadSchool(schoolId) }
			return@WebPage
		}
		val school = detail.school
		val manage = detail.canManage
		fun add(label: String, onClick: () -> Unit): (@Composable RowScope.() -> Unit)? =
			if (manage) ({ WebButton(label, Icons.Filled.Add, tone = WebTone.Ghost, onClick = onClick) }) else null

		WebPageHeader(
			school.name,
			town(school),
			actions = if (manage) ({ WebButton("Düzenle", Icons.Filled.Edit) { editSchool = true } }) else null
		)
		WebStatusStrip(
			listOf(
				WebStatusCell("Tahta", "${detail.boards.size}", large = true),
				WebStatusCell("Çevrimiçi", "${detail.boards.count { it.online }}", large = true, tint = p.success),
				WebStatusCell("Sınıf", "${detail.rooms.size}", large = true),
				WebStatusCell("Grup", "${detail.groups.size}", large = true)
			)
		)
		WebColumns(listOf(2f, 1f), minWidth = 760.dp) {
			WebSection("Okul bilgileri", Modifier.webColumn(1)) {
				WebKVRows(
					listOf(
						Triple("Kurum kodu", school.code?.ifBlank { null } ?: "—", true),
						Triple("İlçe / İl", town(school).ifBlank { "—" }, false),
						Triple("Adres", school.address?.ifBlank { null } ?: "—", false),
						Triple("İletişim", listOfNotNull(school.contactName, school.contactPhone).filter { it.isNotBlank() }.joinToString(" · ").ifBlank { "—" }, false)
					)
				)
			}
			WebSection("Sınıflar", trailing = add("Sınıf ekle") { room = Editing(null) }) {
				if (detail.rooms.isEmpty()) WebEmpty("Bu okulda henüz sınıf yok.")
				detail.rooms.forEach { row ->
					WebTableRow {
						WebRowText(
							row.name,
							listOfNotNull(
								row.block?.ifBlank { null },
								row.floor?.let { "$it. kat" },
								"${detail.boards.count { it.roomId == row.id }} tahta"
							).joinToString(" · ")
						)
						if (manage) {
							WebIconButton(Icons.Filled.Edit, "Sınıfı düzenle") { room = Editing(row) }
							WebIconButton(Icons.Filled.Delete, "Sınıfı sil", tone = WebTone.Danger) { deleteRoom = row }
						}
					}
				}
			}
			WebSection("Tahta grupları", Modifier.webColumn(1), trailing = add("Grup") { group = Editing(null) }) {
				if (detail.groups.isEmpty()) {
					WebEmpty("Henüz grup yok. Gruplar; komut, yazılım politikası ve güç takvimi hedefi olarak kullanılır (ör. “Laboratuvarlar”, “Sınav salonları”).")
				}
				detail.groups.forEach { row ->
					WebTableRow {
						Box(Modifier.align(Alignment.CenterVertically).size(10.dp).background(groupColor(row.color, p), CircleShape))
						WebRowText(row.name, "${row.members.size} tahta")
						if (manage) {
							WebIconButton(Icons.Filled.Edit, "Adı ve rengi düzenle") { group = Editing(row) }
							WebIconButton(Icons.Filled.Delete, "Grubu sil", tone = WebTone.Danger) { deleteGroup = row }
						}
					}
				}
			}
			WebSection(
				"Bina görünümü",
				trailing = if (manage && detail.boards.isNotEmpty()) ({
					WebButton("Tahta ata / taşı", Icons.Filled.SwapHoriz, tone = WebTone.Ghost) { assign = true }
				}) else null
			) {
				if (detail.boards.isEmpty()) WebEmpty("Bu okulda kayıtlı tahta yok.")
				detail.boards.forEach { board ->
					WebTableRow({ onDevice(board.id) }) {
						StatusDot(board.online, Modifier.align(Alignment.CenterVertically))
						WebRowText(
							board.name,
							listOfNotNull(board.roomName, board.hostname, board.etapVersion?.let { "ETAP $it" }).filter { it.isNotBlank() }.joinToString(" · ")
						)
					}
				}
			}
			if (detail.canDelete) {
				WebSection("Okulu sil", Modifier.webColumn(1)) {
					Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
						val empty = detail.boards.isEmpty()
						WebNotice(
							if (empty) "Okul; sınıfları, grupları ve kendine ait kurallarıyla birlikte kalıcı olarak silinir."
							else "Kayıtlı tahtası olan okul silinemez. Önce tahtaları başka bir okula taşıyın ya da kayıtlarını silin."
						)
						WebButton("Okulu sil", Icons.Filled.Delete, tone = WebTone.Danger, enabled = empty && !vm.busy) { deleteSchool = school }
					}
				}
			}
		}
	}

	if (detail != null) {
		if (editSchool) SchoolDialog(vm, detail.school) { editSchool = false }
		room?.let { RoomDialog(vm, schoolId, it.item) { room = null } }
		group?.let { GroupDialog(vm, detail, it.item) { group = null } }
		if (assign) AssignDialog(vm, detail) { assign = false }
	}
	ConfirmDialog(
		deleteRoom,
		title = { "${it.name} sınıfını sil" },
		message = { "Sınıftaki tahtalar silinmez, “Sınıfa atanmamış tahtalar” bölümüne taşınır." },
		onDismiss = { deleteRoom = null }
	) { vm.deleteRoom(schoolId, it.id) }
	ConfirmDialog(
		deleteGroup,
		title = { "${it.name} grubunu sil" },
		message = { "Grup ve bu gruba bağlı politika ile güç takvimleri silinir. Tahtalar silinmez; yalnızca gruptan çıkar." },
		onDismiss = { deleteGroup = null }
	) { vm.deleteGroup(schoolId, it.id) }
	ConfirmDialog(
		deleteSchool,
		title = { "${it.name} silinsin mi?" },
		message = { "Okul; sınıfları, grupları ve kendine ait kurallarıyla birlikte kalıcı olarak silinir. Bu işlem geri alınamaz." },
		onDismiss = { deleteSchool = null }
	) { vm.deleteSchool(it.id, onClose) }
}

@Composable
private fun Heading(text: String) {
	Text(text, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = tebesirColors().baseContent)
}

@Composable
private fun SchoolDialog(vm: AppViewModel, school: SchoolRow?, close: () -> Unit) {
	var name by remember { mutableStateOf(school?.name.orEmpty()) }
	var code by remember { mutableStateOf(school?.code.orEmpty()) }
	var city by remember { mutableStateOf(school?.city.orEmpty()) }
	var district by remember { mutableStateOf(school?.district.orEmpty()) }
	var address by remember { mutableStateOf(school?.address.orEmpty()) }
	var contactName by remember { mutableStateOf(school?.contactName.orEmpty()) }
	var contactPhone by remember { mutableStateOf(school?.contactPhone.orEmpty()) }
	FormDialog(
		title = if (school == null) "Yeni okul" else "${school.name} bilgileri",
		subtitle = if (school == null) "Okulu ekledikten sonra sınıfları tanımlayın ve tahta kayıt anahtarı oluşturun." else null,
		saveLabel = if (school == null) "Okulu ekle" else "Kaydet",
		saveEnabled = name.isNotBlank(),
		onDismiss = close,
		onSave = {
			vm.saveSchool(
				school?.id,
				jsonOf(
					"name" to name, "code" to code, "city" to city, "district" to district, "address" to address,
					"contactName" to contactName, "contactPhone" to contactPhone
				),
				close
			)
		}
	) {
		Heading("Kurum")
		FormText("Okul adı", name, { name = it }, placeholder = "Atatürk Anadolu Lisesi")
		FormNumber("MEB kurum kodu", code, { code = it })
		Heading("Konum")
		FormText("İl", city, { city = it })
		FormText("İlçe", district, { district = it })
		FormText("Adres", address, { address = it }, lines = 2)
		Heading("Okuldaki iletişim kişisi")
		FormText("İletişim kişisi", contactName, { contactName = it }, placeholder = "Müdür yardımcısı / BT sorumlusu")
		FormText("Telefon", contactPhone, { contactPhone = it }, keyboard = KeyboardType.Phone)
	}
}

@Composable
private fun RoomDialog(vm: AppViewModel, schoolId: String, room: RoomRow?, close: () -> Unit) {
	val p = tebesirColors()
	var name by remember { mutableStateOf(room?.name.orEmpty()) }
	var block by remember { mutableStateOf(room?.block.orEmpty()) }
	var floor by remember { mutableStateOf(room?.floor?.toString().orEmpty()) }
	val floorValid = floor.isBlank() || floor.trim().toIntOrNull()?.let { it in -99..99 } == true
	FormDialog(
		title = if (room == null) "Yeni sınıf" else "${room.name} sınıfını düzenle",
		subtitle = "Tahtalar konsolda bu sınıf adıyla görünür (ör. 9-A, Fizik Lab).",
		saveLabel = if (room == null) "Sınıfı ekle" else "Kaydet",
		saveEnabled = name.isNotBlank() && floorValid,
		onDismiss = close,
		onSave = {
			vm.saveRoom(schoolId, room?.id, jsonOf("name" to name, "block" to block, "floor" to floor.trim().toIntOrNull()), close)
		}
	) {
		FormText("Sınıf adı", name, { name = it }, placeholder = "9-A")
		FormText("Blok", block, { block = it })
		// Number keyboards of many phones have no minus sign, and basements need one.
		FormText("Kat", floor, { floor = it }, placeholder = "Zemin 0", mono = true)
		if (!floorValid) WebAlert("Kat bir tam sayı olmalı (zemin 0, bodrum −1).", p.error, Icons.Filled.Error)
	}
}

@Composable
private fun GroupDialog(vm: AppViewModel, detail: SchoolDetail, group: SchoolGroup?, close: () -> Unit) {
	val p = tebesirColors()
	var name by remember { mutableStateOf(group?.name.orEmpty()) }
	var color by remember { mutableStateOf(group?.color ?: "primary") }
	var members by remember { mutableStateOf(group?.members.orEmpty()) }
	FormDialog(
		title = if (group == null) "Yeni tahta grubu" else "${group.name} grubunu düzenle",
		subtitle = "Grup yalnızca bu okulun tahtalarını içerir.",
		saveLabel = if (group == null) "Grubu oluştur" else "Kaydet",
		saveEnabled = name.isNotBlank(),
		onDismiss = close,
		onSave = {
			vm.saveGroup(detail.school.id, group?.id, jsonOf("name" to name, "color" to color, "deviceIds" to members), close)
		}
	) {
		FormText("Grup adı", name, { name = it }, placeholder = "Laboratuvarlar")
		WebField("Renk") {
			WebActions {
				groupColors.forEach { (id, label) ->
					Box(
						Modifier
							.size(32.dp)
							.border(2.dp, if (color == id) p.baseContent else Color.Transparent, CircleShape)
							.padding(4.dp)
							.background(groupColor(id, p), CircleShape)
							.selectable(color == id, role = Role.RadioButton) { color = id }
							.semantics { contentDescription = label }
					)
				}
			}
		}
		Heading("Gruba eklenecek tahtalar")
		if (detail.boards.isEmpty()) WebNotice("Bu okulda kayıtlı tahta yok.")
		FormMultiChoice(detail.boards.map { it.id to it.name }, members) { members = members.toggled(it) }
	}
}

@Composable
private fun AssignDialog(vm: AppViewModel, detail: SchoolDetail, close: () -> Unit) {
	var room by remember { mutableStateOf("") }
	var selected by remember { mutableStateOf(listOf<String>()) }
	FormDialog(
		title = "Tahtaları sınıfa ata",
		subtitle = "Seçtiğiniz tahtalar hedef sınıfa taşınır. Tahta adı ve ayarları değişmez.",
		saveLabel = if (selected.isEmpty()) "Ata" else "${selected.size} tahtayı taşı",
		saveEnabled = selected.isNotEmpty(),
		onDismiss = close,
		onSave = { vm.assignBoards(detail.school.id, jsonOf("roomId" to room, "deviceIds" to selected), close) }
	) {
		WebLabeledSelect(
			"Hedef sınıf",
			listOf("" to "— Sınıftan çıkar (atanmamış)") + detail.rooms.map { it.id to it.name },
			room,
			{ room = it }
		)
		Heading("Tahtalar")
		FormMultiChoice(detail.boards.map { it.id to it.name }, selected) { selected = selected.toggled(it) }
	}
}
