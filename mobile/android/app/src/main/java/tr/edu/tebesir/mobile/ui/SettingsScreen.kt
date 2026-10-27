package tr.edu.tebesir.mobile.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Password
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.People
import androidx.compose.material.icons.filled.Settings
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
import tr.edu.tebesir.mobile.data.AdminUserRow
import tr.edu.tebesir.mobile.data.School

@Composable
fun SettingsScreen(vm: AppViewModel) {
	val palette = tebesirColors()
	val settings = vm.settings
	var tab by remember { mutableStateOf("profile") }
	var userDialog by remember { mutableStateOf<AdminUserRow?>(null) }
	var newUserOpen by remember { mutableStateOf(false) }
	var resetUser by remember { mutableStateOf<AdminUserRow?>(null) }
	var confirmDelete by remember { mutableStateOf<AdminUserRow?>(null) }
	var userQuery by remember { mutableStateOf("") }

	var profileName by remember { mutableStateOf("") }
	var profileLocale by remember { mutableStateOf("tr") }
	var profileLoaded by remember { mutableStateOf(false) }

	var heartbeat by remember { mutableStateOf("30") }
	var telemetry by remember { mutableStateOf("60") }
	var inventory by remember { mutableStateOf("21600") }
	var consent by remember { mutableStateOf(false) }
	var agentLoaded by remember { mutableStateOf(false) }

	LaunchedEffect(Unit) {
		if (vm.settings == null) vm.loadSettings()
	}
	LaunchedEffect(settings?.profile?.id) {
		val profile = settings?.profile
		if (!profileLoaded && profile != null) {
			profileName = profile.name
			profileLocale = profile.locale
			profileLoaded = true
		}
	}
	LaunchedEffect(settings?.agent) {
		val agent = settings?.agent
		if (!agentLoaded && agent != null) {
			heartbeat = agent.heartbeatSec.toString()
			telemetry = agent.telemetrySec.toString()
			inventory = agent.inventorySec.toString()
			consent = agent.remoteConsentRequired
			agentLoaded = true
		}
	}

	val admin = settings?.admin == true
	val tabs = buildList {
		add(WebTabItem("profile", "Profil", Icons.Filled.Person))
		if (admin) {
			add(WebTabItem("users", "Kullanıcılar", Icons.Filled.People))
			add(WebTabItem("agent", "Ajan ayarları", Icons.Filled.Settings))
			add(WebTabItem("releases", "Ajan sürümleri", Icons.Filled.SystemUpdate))
		}
	}
	val effectiveTab = if (tabs.any { it.id == tab }) tab else "profile"
	val users = (settings?.users ?: emptyList()).filter { user ->
		userQuery.isBlank() || listOfNotNull(user.name, user.email).any { it.contains(userQuery, ignoreCase = true) } ||
			user.schools.any { it.name.contains(userQuery, ignoreCase = true) }
	}

	LazyColumn(
		contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
		verticalArrangement = Arrangement.spacedBy(12.dp)
	) {
		item {
			WebPageHeader(
				title = "Ayarlar",
				subtitle = if (admin) "Hesabınız, kullanıcılar ve rolleri, tüm tahtalardaki ajan ayarları ve ajan sürümleri."
				else "Hesabınız, diliniz ve şifreniz."
			)
		}

		if (settings == null) {
			item { if (vm.moreLoading) LoadingBox() else EmptyBox("Ayarlar yüklenemedi.") }
			return@LazyColumn
		}

		item { WebTabBar(tabs, effectiveTab) { tab = it } }

		if (effectiveTab == "profile") {
			item {
				WebSection("Hesap bilgileri") {
					Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
						FormText("Ad soyad", profileName, { profileName = it })
						WebKVRow("E-posta", settings.profile.email, mono = true)
						WebNotice("E-posta adresinizi yalnızca sistem yöneticisi değiştirebilir.")
						WebLabeledSelect(
							label = "Arayüz dili",
							options = listOf("tr" to "Türkçe", "en" to "English"),
							value = profileLocale,
							onSelect = { profileLocale = it },
							modifier = Modifier.fillMaxWidth()
						)
						WebKVRow("Rol", roleLabel(settings.profile.role))
						val profileSchools = vm.me?.schools ?: emptyList()
						WebKVRow(
							"Okullar",
							if (vm.me?.canManageGlobal == true) "Tüm okullar"
							else if (profileSchools.isEmpty()) "Okul atanmamış"
							else profileSchools.joinToString(", ") { it.name }
						)
						WebNotice("Rolünüz ve okullarınız sistem yöneticisi tarafından belirlenir.")
						WebButton(
							label = if (vm.busy) "Kaydediliyor" else "Kaydet",
							tone = WebTone.Primary,
							enabled = !vm.busy && profileName.isNotBlank(),
							onClick = {
								vm.updateProfile(buildJsonObject { put("name", profileName); put("locale", profileLocale) }.toString()) {}
							}
						)
					}
				}
			}
			item {
				WebSection("Şifre değiştir") {
					var current by remember { mutableStateOf("") }
					var next by remember { mutableStateOf("") }
					var confirm by remember { mutableStateOf("") }
					Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
						FormText("Mevcut şifre", current, { current = it }, password = true)
						FormText("Yeni şifre", next, { next = it }, password = true)
						FormText("Yeni şifre (tekrar)", confirm, { confirm = it }, password = true)
						WebNotice("En az 8 karakter. Değiştirdiğinizde diğer cihazlardaki oturumlarınız kapatılır.")
						WebButton(
							label = "Şifreyi değiştir",
							enabled = !vm.busy && current.isNotBlank() && next.isNotBlank() && next == confirm,
							onClick = {
								vm.changePassword(
									buildJsonObject {
										put("currentPassword", current)
										put("newPassword", next)
										put("confirmPassword", confirm)
									}.toString()
								) {
									current = ""
									next = ""
									confirm = ""
								}
							}
						)
					}
				}
			}
		}

		if (effectiveTab == "users") {
			item {
				WebStatusStrip(
					listOf(
						WebStatusCell("Kullanıcı", (settings.users?.size ?: 0).toString(), large = true),
						WebStatusCell("Oturumu açık", (settings.users ?: emptyList()).count { it.activeSessions > 0 }.toString(), large = true, tint = palette.success),
						WebStatusCell("Okulu olmayan", (settings.users ?: emptyList()).count { it.schools.isEmpty() }.toString(), large = true, detail = "Bu kullanıcılar hiçbir tahtayı göremez")
					)
				)
			}
			item {
				Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
					WebSearchField(
						value = userQuery,
						placeholder = "Ad, e-posta veya okul ara",
						onValueChange = { userQuery = it },
						modifier = Modifier.weight(1f)
					)
					WebButton("Kullanıcı ekle", Icons.Filled.Add, tone = WebTone.Primary) { newUserOpen = true }
				}
			}
			item {
				WebSection("Kullanıcılar", trailing = { WebBadge(users.size.toString(), mono = true) }) {
					if (users.isEmpty()) {
						WebEmpty("Aramanıza uyan kullanıcı yok.")
					} else {
						users.forEachIndexed { index, user ->
							UserAdminRow(
								user = user,
								isSelf = user.id == settings.profile.id,
								onEdit = { userDialog = user },
								onReset = { resetUser = user },
								onLock = { vm.userAction(user.id, "lock") },
								onDelete = { confirmDelete = user }
							)
							if (index < users.lastIndex) HorizontalDivider(color = palette.base300)
						}
					}
				}
			}
		}

		if (effectiveTab == "agent") {
			item {
				WebSection("Ajan raporlama aralıkları") {
					Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
						WebNotice("Tüm okullardaki tüm tahtalara uygulanır; bağlı tahtalara hemen iletilir.")
						FormNumber("Nabız (sn)", heartbeat, { heartbeat = it }, placeholder = "10–300")
						FormNumber("Ölçüm (sn)", telemetry, { telemetry = it }, placeholder = "15–3600")
						FormNumber("Envanter (sn)", inventory, { inventory = it }, placeholder = "600–86400")
						WebNotice("Kısa aralıklar durumu daha canlı gösterir ama okul ağına ve sunucuya daha fazla yük bindirir. Yüzlerce tahta için nabız 30 sn, ölçüm 60 sn uygundur.")
						HorizontalDivider(color = palette.base300)
						Text("Uzak masaüstü", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = palette.baseContent)
						WebToggle("Bağlanmadan önce öğretmenden onay iste", consent, onChange = { consent = it })
						WebNotice(
							if (consent) "Açık: tahtada oturum açmış öğretmen bağlantıyı onaylamadan ekran paylaşılmaz."
							else "Kapalı: yetkili kullanıcılar tahtaya doğrudan bağlanır; tahtada yalnızca bağlantı bildirimi görünür."
						)
						val dirty = heartbeat != (settings.agent?.heartbeatSec ?: 30).toString() ||
							telemetry != (settings.agent?.telemetrySec ?: 60).toString() ||
							inventory != (settings.agent?.inventorySec ?: 21600).toString() ||
							consent != (settings.agent?.remoteConsentRequired == true)
						Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
							WebButton(
								label = if (vm.busy) "Kaydediliyor" else "Kaydet ve tahtalara gönder",
								tone = WebTone.Primary,
								enabled = !vm.busy && dirty,
								onClick = {
									vm.saveAgentSettings(
										buildJsonObject {
											put("heartbeatSec", heartbeat.toIntOrNull() ?: 30)
											put("telemetrySec", telemetry.toIntOrNull() ?: 60)
											put("inventorySec", inventory.toIntOrNull() ?: 21600)
											put("remoteConsentRequired", consent)
										}.toString()
									)
								}
							)
							if (dirty) WebNotice("Kaydedilmemiş değişiklik var")
						}
					}
				}
			}
			item {
				WebSection("Bağlantı bilgileri") {
					Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
						WebKVRow("Ağ geçidi adresi", vm.me?.gateway ?: "—", mono = true)
						WebNotice("Tahtalar bu adrese bağlanır. Okul güvenlik duvarında giden bağlantıya izin verilmeli.")
					}
				}
			}
		}

		if (effectiveTab == "releases") {
			val releases = settings.releases ?: emptyList()
			val latest = releases.firstOrNull { it.channel == "stable" }?.version ?: releases.firstOrNull()?.version
			item {
				WebStatusStrip(
					listOf(
						WebStatusCell("En yeni sürüm", latest ?: "—", large = true, mono = true),
						WebStatusCell("Yüklü sürüm", releases.size.toString(), large = true)
					)
				)
			}
			item {
				WebSection("Ajan sürümleri") {
					if (releases.isEmpty()) {
						WebEmpty("Henüz sürüm yok. Tahta kurulumu için önce bir .deb paketi yükleyin veya otomatik derlemeyi açın.")
					} else {
						releases.forEachIndexed { index, release ->
							Row(
								Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
								verticalAlignment = Alignment.CenterVertically
							) {
								Column(Modifier.weight(1f)) {
									Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
										Text(release.version, fontSize = 13.sp, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Medium, color = palette.baseContent)
										WebBadge(
											if (release.channel == "ci") "CI derlemesi" else "kararlı",
											tone = if (release.channel == "ci") palette.info else palette.success
										)
									}
									release.notes?.let {
										Text(it, fontSize = 11.sp, color = palette.baseContent.copy(alpha = 0.6f), maxLines = 2, overflow = TextOverflow.Ellipsis)
									}
									Text(dateTime(release.uploadedAt), fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent.copy(alpha = 0.55f))
								}
							}
							if (index < releases.lastIndex) HorizontalDivider(color = palette.base300)
						}
					}
				}
			}
			item {
				WebNotice("Sürüm yükleme işlemi dosya seçimi gerektirir; deneysel mobil istemcide listeleme ve güncelleme komutu web konsolundan yapılır.")
			}
		}
	}

	if (newUserOpen) {
		UserDialog(vm = vm, user = null, schools = settings?.schools ?: emptyList(), onDismiss = { newUserOpen = false })
	}
	userDialog?.let { user ->
		UserDialog(vm = vm, user = user, schools = settings?.schools ?: emptyList(), onDismiss = { userDialog = null })
	}
	resetUser?.let { user -> ResetPasswordDialog(vm, user, onDismiss = { resetUser = null }) }
	confirmDelete?.let { user ->
		androidx.compose.material3.AlertDialog(
			onDismissRequest = { confirmDelete = null },
			title = { Text("Kullanıcı kalıcı olarak silinsin mi?") },
			text = { Text("Hesap, oturumlar ve okul atamaları silinir. Denetim kayıtlarında e-posta adresi kalır. Bu işlem geri alınamaz; geçici erişim kesmek için kilitlemeyi tercih edin.") },
			confirmButton = {
				TextButton(onClick = {
					vm.userAction(user.id, "delete")
					confirmDelete = null
				}) { Text("Sil", color = palette.error) }
			},
			dismissButton = { TextButton(onClick = { confirmDelete = null }) { Text("Vazgeç") } }
		)
	}
}

@Composable
private fun UserAdminRow(
	user: AdminUserRow,
	isSelf: Boolean,
	onEdit: () -> Unit,
	onReset: () -> Unit,
	onLock: () -> Unit,
	onDelete: () -> Unit
) {
	val palette = tebesirColors()
	Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp)) {
		Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
			Column(Modifier.weight(1f)) {
				Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
					Text(user.name.ifBlank { "—" }, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.baseContent)
					if (isSelf) WebBadge("siz", tone = palette.primary)
				}
				Text(user.email, fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent.copy(alpha = 0.6f))
				Text(
					roleLabel(user.role) + if (user.schools.isEmpty()) "" else " · ${user.schools.joinToString(", ") { it.name }}",
					fontSize = 11.sp,
					color = palette.primary,
					maxLines = 1,
					overflow = TextOverflow.Ellipsis
				)
				Text(
					"${user.activeSessions} oturum · son görülme ${relativeTime(user.lastSeenAt)}",
					fontSize = 11.sp,
					color = palette.baseContent.copy(alpha = 0.5f)
				)
			}
		}
		Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
			WebButton("Düzenle", Icons.Filled.Edit, tone = WebTone.Ghost, onClick = onEdit)
			WebButton("Şifre sıfırla", Icons.Filled.Password, tone = WebTone.Ghost, onClick = onReset)
		}
		if (!isSelf) {
			Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
				WebButton("Hesabı kilitle", tone = WebTone.Ghost, onClick = onLock)
				WebButton("Sil", Icons.Filled.Delete, tone = WebTone.Danger, onClick = onDelete)
			}
		}
	}
}

@Composable
private fun UserDialog(
	vm: AppViewModel,
	user: AdminUserRow?,
	schools: List<School>,
	onDismiss: () -> Unit
) {
	var name by remember { mutableStateOf(user?.name ?: "") }
	var email by remember { mutableStateOf(user?.email ?: "") }
	var role by remember { mutableStateOf(user?.role ?: "viewer") }
	var password by remember { mutableStateOf("") }
	var selectedSchools by remember { mutableStateOf<List<String>>(user?.schools?.map { it.id } ?: emptyList()) }

	FormDialog(
		title = if (user == null) "Yeni kullanıcı" else "${user.name} – rol ve okullar",
		onDismiss = onDismiss,
		saving = vm.busy,
		onSave = {
			val body = buildJsonObject {
				if (user == null) {
					put("name", name)
					put("email", email)
					put("password", password)
				}
				put("role", role)
				put("schoolIds", buildJsonArray { selectedSchools.forEach { add(it) } })
			}.toString()
			if (user == null) vm.createUser(body) { onDismiss() }
			else vm.updateUser(user.id, body) { onDismiss() }
		},
		content = {
			if (user == null) {
				FormText("Ad soyad", name, { name = it })
				FormText("E-posta", email, { email = it })
				FormText("İlk şifre", password, { password = it }, password = true)
				WebNotice("Kullanıcı ilk girişten sonra Profil sayfasından şifresini değiştirmeli. Şifre sunucuda yalnızca özet olarak saklanır.")
			} else {
				Text(user.email, fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = tebesirColors().baseContent.copy(alpha = 0.6f))
			}
			FormChoice(
				"Rol",
				listOf(
					"viewer" to "İzleyici",
					"technician" to "Teknisyen",
					"school_admin" to "Okul yöneticisi",
					"superadmin" to "Süper yönetici"
				),
				role
			) { role = it }
			if (role != "superadmin") {
				FormMultiChoice(
					"Okullar",
					schools.map { it.id to it.name },
					selectedSchools
				) { id ->
					selectedSchools = if (selectedSchools.contains(id)) selectedSchools - id else selectedSchools + id
				}
				WebNotice("Kullanıcı yalnızca seçilen okullardaki tahtaları görür ve yönetir.")
			}
		}
	)
}

@Composable
private fun ResetPasswordDialog(vm: AppViewModel, user: AdminUserRow, onDismiss: () -> Unit) {
	var password by remember { mutableStateOf("") }
	FormDialog(
		title = "Şifre sıfırla",
		onDismiss = onDismiss,
		saving = vm.busy,
		onSave = {
			vm.userAction(user.id, "reset-password", buildJsonObject { put("password", password) }.toString()) {
				onDismiss()
			}
		},
		content = {
			Text(user.email, fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = tebesirColors().baseContent.copy(alpha = 0.6f))
			WebNotice("Yeni şifre belirlenir ve kullanıcının açık tüm oturumları kapatılır.")
			FormText("Yeni şifre", password, { password = it }, password = true)
			WebNotice("Yeni şifre yalnızca şimdi gösteriliyor. Kullanıcıya güvenli bir yoldan iletin.")
		}
	)
}
