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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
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
import tr.edu.tebesir.mobile.data.RoomRow
import tr.edu.tebesir.mobile.data.SchoolBoard
import tr.edu.tebesir.mobile.data.SchoolGroup
import tr.edu.tebesir.mobile.data.SchoolRow

@Composable
fun SchoolsAdminScreen(vm: AppViewModel, onSchool: (String) -> Unit) {
	val palette = tebesirColors()
	var newSchool by remember { mutableStateOf(false) }
	var editSchool by remember { mutableStateOf<SchoolRow?>(null) }
	var query by remember { mutableStateOf("") }
	LaunchedEffect(Unit) { vm.loadMore() }

	val all = vm.schools.schools
	val schools = if (query.isBlank()) all else all.filter { school ->
		listOfNotNull(school.name, school.code, school.city, school.district)
			.any { it.contains(query, ignoreCase = true) }
	}
	val totalRooms = schools.sumOf { it.rooms.size }
	val totalBoards = schools.sumOf { it.devices }
	val totalOnline = schools.sumOf { it.online }
	val totalGroups = schools.sumOf { it.groups.size }

	LazyColumn(
		contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
		verticalArrangement = Arrangement.spacedBy(12.dp)
	) {
		item {
			WebPageHeader(
				title = "Okullar ve sınıflar",
				subtitle = "Kapsamınızdaki okullar, sınıfları ve tahtaları",
				actions = {
					if (vm.me?.can("manage_users") == true) {
						WebButton("Okul ekle", Icons.Filled.Add, tone = WebTone.Primary) { newSchool = true }
					}
				}
			)
		}

		item {
			WebStatusStrip(
				listOf(
					WebStatusCell("Okul", schools.size.toString(), large = true),
					WebStatusCell("Sınıf", totalRooms.toString(), large = true),
					WebStatusCell("Tahta", totalBoards.toString(), large = true),
					WebStatusCell("Çevrimiçi", totalOnline.toString(), large = true, tint = palette.success, dot = true),
					WebStatusCell("Çevrimdışı", (totalBoards - totalOnline).toString(), large = true, tint = palette.error, dot = true),
					WebStatusCell("Grup", totalGroups.toString(), large = true)
				)
			)
		}

		item {
			Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
				Text("Okullar", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = palette.baseContent)
				Text(
					if (query.isBlank()) "${schools.size} okul" else "${all.size} okuldan ${schools.size} tanesi",
					fontSize = 11.sp,
					fontFamily = FontFamily.Monospace,
					color = palette.baseContent.copy(alpha = 0.6f)
				)
				Spacer(Modifier.weight(1f))
			}
			Spacer(Modifier.height(4.dp))
			WebSearchField(
				value = query,
				placeholder = "Okul adı, MEB kodu, il veya ilçe",
				onValueChange = { query = it },
				modifier = Modifier.fillMaxWidth()
			)
		}

		if (schools.isEmpty()) {
			item {
				WebPanel {
					WebEmpty(if (query.isNotBlank()) "“$query” ile eşleşen okul yok" else "Henüz okul yok")
					if (vm.moreLoading) LoadingBox()
				}
			}
		} else {
			item {
				WebPanel {
					schools.forEachIndexed { index, school ->
						SchoolListRow(
							school = school,
							canEdit = vm.me?.can("manage_school") == true || vm.me?.canManageGlobal == true,
							onOpen = { onSchool(school.id) },
							onEdit = { editSchool = school }
						)
						if (index < schools.lastIndex) HorizontalDivider(color = palette.base300)
					}
				}
			}
			item { WebNotice("Tahta sayıları iptal edilmemiş kayıtları gösterir; çevrimiçi durumu canlı güncellenir.") }
		}
	}

	if (newSchool) SchoolDialog(vm, null, { newSchool = false })
	editSchool?.let { SchoolDialog(vm, it, { editSchool = null }) }
}

@Composable
private fun SchoolListRow(school: SchoolRow, canEdit: Boolean, onOpen: () -> Unit, onEdit: () -> Unit) {
	val palette = tebesirColors()
	Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp)) {
		Row(verticalAlignment = Alignment.CenterVertically) {
			Column(Modifier.weight(1f)) {
				Text(school.name, fontSize = 14.sp, fontWeight = FontWeight.Medium, color = palette.baseContent, maxLines = 1, overflow = TextOverflow.Ellipsis)
				Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
					Text(
						school.code?.let { "MEB $it" } ?: "MEB kodu yok",
						fontSize = 11.sp,
						fontFamily = FontFamily.Monospace,
						color = palette.baseContent.copy(alpha = 0.6f)
					)
					Text(
						"${school.rooms.size} sınıf",
						fontSize = 11.sp,
						fontFamily = FontFamily.Monospace,
						color = palette.baseContent.copy(alpha = 0.6f)
					)
				}
			}
			WebBadge("${school.online}/${school.devices}", tone = if (school.online > 0) palette.success else null, mono = true)
		}
		Text(
			listOfNotNull(school.district, school.city).joinToString(" / ").ifBlank { "—" },
			fontSize = 12.sp,
			color = palette.baseContent.copy(alpha = 0.7f)
		)
		if (school.groups.isNotEmpty()) {
			Text(
				school.groups.joinToString(" · ") { it.name },
				fontSize = 11.sp,
				color = palette.baseContent.copy(alpha = 0.55f),
				maxLines = 2,
				overflow = TextOverflow.Ellipsis
			)
		}
		Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
			WebButton("Binayı aç", tone = WebTone.Ghost, onClick = onOpen)
			if (canEdit) WebButton("Düzenle", Icons.Filled.Edit, tone = WebTone.Ghost, onClick = onEdit)
		}
	}
}

@Composable
fun SchoolDetailScreen(vm: AppViewModel, schoolId: String) {
	val palette = tebesirColors()
	val detail = vm.schoolDetail?.takeIf { it.school.id == schoolId }
	var editSchool by remember { mutableStateOf(false) }
	var roomDialog by remember { mutableStateOf<RoomRow?>(null) }
	var newRoom by remember { mutableStateOf(false) }
	var groupDialog by remember { mutableStateOf<SchoolGroup?>(null) }
	var newGroup by remember { mutableStateOf(false) }
	var deleteRoom by remember { mutableStateOf<RoomRow?>(null) }
	var deleteGroup by remember { mutableStateOf<SchoolGroup?>(null) }
	var assignOpen by remember { mutableStateOf(false) }

	LaunchedEffect(schoolId) { vm.loadSchool(schoolId) }

	LazyColumn(
		contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
		verticalArrangement = Arrangement.spacedBy(12.dp)
	) {
		if (detail == null) {
			item { LoadingBox() }
		} else {
			item {
				WebPageHeader(
					title = detail.school.name,
					subtitle = listOfNotNull(
						detail.school.code?.let { "MEB $it" },
						listOfNotNull(detail.school.district, detail.school.city).joinToString(" / ")
					).joinToString(" · "),
					actions = {
						if (detail.canManage) {
							WebButton("Okulu düzenle", Icons.Filled.Edit, onClick = { editSchool = true })
						}
					}
				)
			}

			item {
				WebStatusStrip(
					listOf(
						WebStatusCell("Tahta", detail.boards.size.toString(), large = true),
						WebStatusCell("Çevrimiçi", detail.boards.count { it.online }.toString(), large = true, tint = palette.success, dot = true),
						WebStatusCell("Çevrimdışı", detail.boards.count { !it.online }.toString(), large = true, tint = palette.error, dot = true),
						WebStatusCell("Sınıf", detail.rooms.size.toString(), large = true),
						WebStatusCell("Grup", detail.groups.size.toString(), large = true)
					)
				)
			}

			if (!detail.school.address.isNullOrBlank() || !detail.school.contactName.isNullOrBlank()) {
				item {
					WebPanel {
						if (!detail.school.address.isNullOrBlank()) WebKVRow("Adres", detail.school.address ?: "")
						if (!detail.school.contactName.isNullOrBlank()) {
							WebKVRow("İletişim kişisi", detail.school.contactName ?: "")
							WebKVRow("Telefon", detail.school.contactPhone ?: "—", mono = true)
						}
					}
				}
			}

			item {
				WebSection(
					"Sınıflar",
					trailing = {
						if (detail.canManage) WebButton("Sınıf ekle", Icons.Filled.Add, tone = WebTone.Ghost) { newRoom = true }
					}
				) {
					if (detail.rooms.isEmpty()) {
						WebEmpty("Bu okulda henüz sınıf yok")
					} else {
						detail.rooms.forEachIndexed { index, room ->
							Row(
								Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
								verticalAlignment = Alignment.CenterVertically
							) {
								Column(Modifier.weight(1f)) {
									Text(room.name, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.baseContent)
									Text(
										listOfNotNull(room.block, room.floor?.let { "$it. kat" }).joinToString(" · ").ifBlank { "Blok belirtilmemiş" },
										fontSize = 11.sp,
										color = palette.baseContent.copy(alpha = 0.6f)
									)
									Text(
										"${detail.boards.count { it.roomId == room.id }} tahta",
										fontSize = 11.sp,
										fontFamily = FontFamily.Monospace,
										color = palette.baseContent.copy(alpha = 0.5f)
									)
								}
								if (detail.canManage) {
									WebButton("Düzenle", Icons.Filled.Edit, tone = WebTone.Ghost) { roomDialog = room }
									WebButton("Sil", Icons.Filled.Delete, tone = WebTone.Danger) { deleteRoom = room }
								}
							}
							if (index < detail.rooms.lastIndex) HorizontalDivider(color = palette.base300)
						}
					}
				}
			}

			item {
				WebSection(
					"Tahta grupları",
					trailing = {
						if (detail.canManage) WebButton("Grup", Icons.Filled.Add, tone = WebTone.Ghost) { newGroup = true }
					}
				) {
					if (detail.groups.isEmpty()) {
						WebEmpty("Henüz grup yok. Gruplar; komut, yazılım politikası ve güç takvimi hedefi olarak kullanılır.")
					} else {
						detail.groups.forEachIndexed { index, group ->
							Row(
								Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
								verticalAlignment = Alignment.CenterVertically
							) {
								Column(Modifier.weight(1f)) {
									Text(group.name, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.baseContent)
									Text("${group.members.size} tahta", fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent.copy(alpha = 0.6f))
								}
								if (detail.canManage) {
									WebButton("Düzenle", Icons.Filled.Edit, tone = WebTone.Ghost) { groupDialog = group }
									WebButton("Sil", Icons.Filled.Delete, tone = WebTone.Danger) { deleteGroup = group }
								}
							}
							if (index < detail.groups.lastIndex) HorizontalDivider(color = palette.base300)
						}
					}
				}
			}

			item {
				WebSection(
					"Tahtalar",
					trailing = {
						if (detail.canManage) WebButton("Sınıfa ata", tone = WebTone.Ghost) { assignOpen = true }
					}
				) {
					if (detail.boards.isEmpty()) {
						WebEmpty("Bu okulda kayıtlı tahta yok.")
					} else {
						detail.boards.forEachIndexed { index, board ->
							Row(
								Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
								verticalAlignment = Alignment.CenterVertically,
								horizontalArrangement = Arrangement.spacedBy(8.dp)
							) {
								Box(
									Modifier
										.size(8.dp)
										.clip(CircleShape)
										.background(if (board.online) palette.success else palette.error)
								)
								Column(Modifier.weight(1f)) {
									Text(board.name.ifBlank { "—" }, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.baseContent, maxLines = 1, overflow = TextOverflow.Ellipsis)
									Text(
										listOfNotNull(board.roomName ?: "Atanmamış", board.hostname, board.etapVersion?.let { "ETAP $it" }).joinToString(" · "),
										fontSize = 11.sp,
										color = palette.baseContent.copy(alpha = 0.6f),
										maxLines = 1,
										overflow = TextOverflow.Ellipsis
									)
								}
							}
							if (index < detail.boards.lastIndex) HorizontalDivider(color = palette.base300)
						}
					}
				}
			}
		}
	}

	if (editSchool && detail != null) SchoolDialog(vm, detail.school, { editSchool = false })
	if (newRoom && detail != null) RoomDialog(vm, schoolId, null, { newRoom = false })
	roomDialog?.let { RoomDialog(vm, schoolId, it, { roomDialog = null }) }
	if (newGroup && detail != null) GroupDialog(vm, schoolId, null, detail, { newGroup = false })
	groupDialog?.let { group -> detail?.let { d -> GroupDialog(vm, schoolId, group, d, { groupDialog = null }) } }
	if (assignOpen && detail != null) AssignDialog(vm, schoolId, detail.rooms, detail.boards, { assignOpen = false })
	deleteRoom?.let { room ->
		androidx.compose.material3.AlertDialog(
			onDismissRequest = { deleteRoom = null },
			title = { Text("“${room.name}” sınıfı silinsin mi?") },
			text = { Text("Sınıftaki ${detail?.boards?.count { it.roomId == room.id } ?: 0} tahta silinmez, “Sınıfa atanmamış tahtalar” bölümüne taşınır.") },
			confirmButton = {
				TextButton(onClick = {
					vm.deleteRoom(schoolId, room.id)
					deleteRoom = null
				}) { Text("Sil", color = palette.error) }
			},
			dismissButton = { TextButton(onClick = { deleteRoom = null }) { Text("Vazgeç") } }
		)
	}
	deleteGroup?.let { group ->
		androidx.compose.material3.AlertDialog(
			onDismissRequest = { deleteGroup = null },
			title = { Text("“${group.name}” grubu silinsin mi?") },
			text = { Text("Grup ve bu gruba bağlı politika ile güç takvimleri silinir. ${group.members.size} tahta silinmez; yalnızca gruptan çıkar.") },
			confirmButton = {
				TextButton(onClick = {
					vm.deleteGroup(schoolId, group.id)
					deleteGroup = null
				}) { Text("Sil", color = palette.error) }
			},
			dismissButton = { TextButton(onClick = { deleteGroup = null }) { Text("Vazgeç") } }
		)
	}
}

@Composable
private fun SchoolDialog(vm: AppViewModel, school: SchoolRow?, onDismiss: () -> Unit) {
	var name by remember { mutableStateOf(school?.name ?: "") }
	var code by remember { mutableStateOf(school?.code ?: "") }
	var city by remember { mutableStateOf(school?.city ?: "") }
	var district by remember { mutableStateOf(school?.district ?: "") }
	var address by remember { mutableStateOf(school?.address ?: "") }
	var contactName by remember { mutableStateOf(school?.contactName ?: "") }
	var contactPhone by remember { mutableStateOf(school?.contactPhone ?: "") }

	FormDialog(
		title = if (school == null) "Yeni okul" else "${school.name} bilgileri",
		onDismiss = onDismiss,
		saving = vm.busy,
		onSave = {
			vm.saveSchool(
				school?.id,
				buildJsonObject {
					put("name", name)
					put("code", code)
					put("city", city)
					put("district", district)
					put("address", address)
					put("contactName", contactName)
					put("contactPhone", contactPhone)
				}.toString()
			) { onDismiss() }
		},
		content = {
			FormText("Okul adı", name, { name = it }, placeholder = "Atatürk Anadolu Lisesi")
			FormText("MEB kurum kodu", code, { code = it }, placeholder = "6–8 hane", monospace = true)
			FormText("İl", city, { city = it })
			FormText("İlçe", district, { district = it })
			FormText("Adres", address, { address = it }, singleLine = false, lines = 2)
			FormText("İletişim kişisi", contactName, { contactName = it }, placeholder = "Müdür yardımcısı / BT sorumlusu")
			FormText("Telefon", contactPhone, { contactPhone = it })
		}
	)
}

@Composable
private fun RoomDialog(vm: AppViewModel, schoolId: String, room: RoomRow?, onDismiss: () -> Unit) {
	var name by remember { mutableStateOf(room?.name ?: "") }
	var block by remember { mutableStateOf(room?.block ?: "") }
	var floor by remember { mutableStateOf(room?.floor?.toString() ?: "") }
	FormDialog(
		title = if (room == null) "Yeni sınıf" else "${room.name} sınıfını düzenle",
		onDismiss = onDismiss,
		saving = vm.busy,
		onSave = {
			vm.saveRoom(
				schoolId,
				room?.id,
				buildJsonObject {
					put("name", name)
					put("block", block)
					put("floor", floor.toIntOrNull())
				}.toString()
			) { onDismiss() }
		},
		content = {
			FormText("Sınıf adı", name, { name = it }, placeholder = "9-A")
			FormText("Blok", block, { block = it })
			FormNumber("Kat", floor, { floor = it }, placeholder = "Zemin 0")
		}
	)
}

@Composable
private fun GroupDialog(
	vm: AppViewModel,
	schoolId: String,
	group: SchoolGroup?,
	detail: tr.edu.tebesir.mobile.data.SchoolDetail,
	onDismiss: () -> Unit
) {
	var name by remember { mutableStateOf(group?.name ?: "") }
	var color by remember { mutableStateOf(group?.color ?: "") }
	var members by remember { mutableStateOf(group?.members ?: emptyList()) }
	FormDialog(
		title = if (group == null) "Yeni tahta grubu" else "${group.name} grubunu düzenle",
		onDismiss = onDismiss,
		saving = vm.busy,
		onSave = {
			vm.saveGroup(
				schoolId,
				group?.id,
				buildJsonObject {
					put("name", name)
					put("color", color)
					put("deviceIds", buildJsonArray { members.forEach { add(it) } })
				}.toString()
			) { onDismiss() }
		},
		content = {
			FormText("Grup adı", name, { name = it }, placeholder = "Laboratuvarlar")
			FormText("Renk", color, { color = it }, placeholder = "#19604E", monospace = true)
			FormMultiChoice(
				"Gruba eklenecek tahtalar",
				detail.boards.map { it.id to (it.name.ifBlank { "—" }) },
				members
			) { id -> members = if (members.contains(id)) members - id else members + id }
		}
	)
}

@Composable
private fun AssignDialog(
	vm: AppViewModel,
	schoolId: String,
	rooms: List<RoomRow>,
	boards: List<SchoolBoard>,
	onDismiss: () -> Unit
) {
	var roomId by remember { mutableStateOf("") }
	var selected by remember { mutableStateOf(emptyList<String>()) }
	FormDialog(
		title = "Tahtaları sınıfa ata",
		onDismiss = onDismiss,
		saving = vm.busy,
		saveLabel = "Taşı",
		onSave = {
			vm.assignBoards(
				schoolId,
				buildJsonObject {
					put("roomId", roomId.ifBlank { null as String? })
					put("deviceIds", buildJsonArray { selected.forEach { add(it) } })
				}.toString()
			) { onDismiss() }
		},
		content = {
			FormChoice(
				"Hedef sınıf",
				listOf("" to "— Sınıftan çıkar (atanmamış)") + rooms.map { it.id to it.name },
				roomId
			) { roomId = it }
			FormMultiChoice("Seç", boards.map { it.id to (it.name.ifBlank { "—" }) }, selected) { id ->
				selected = if (selected.contains(id)) selected - id else selected + id
			}
		}
	)
}
