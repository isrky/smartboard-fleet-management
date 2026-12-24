package tr.edu.tebesir.mobile.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AccountCircle
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Error
import androidx.compose.material.icons.filled.Group
import androidx.compose.material.icons.filled.Inventory2
import androidx.compose.material.icons.filled.Key
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Memory
import androidx.compose.material.icons.filled.PersonAdd
import androidx.compose.material.icons.filled.Save
import androidx.compose.material3.HorizontalDivider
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
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import tr.edu.tebesir.mobile.AppViewModel
import tr.edu.tebesir.mobile.data.AdminUserRow
import tr.edu.tebesir.mobile.data.AgentSettings
import tr.edu.tebesir.mobile.data.School
import tr.edu.tebesir.mobile.data.SettingsResponse
import tr.edu.tebesir.mobile.data.jsonOf

@Composable
fun SettingsScreen(vm: AppViewModel) {
	var tab by rememberSaveable { mutableStateOf("profile") }
	LaunchedEffect(Unit) { vm.loadSettings() }
	val settings = vm.settings
	val admin = vm.can("manage_users")
	WebPage(onRefresh = { vm.loadSettings() }) {
		WebPageHeader(
			"Ayarlar",
			if (admin) "Hesabınız, kullanıcılar ve rolleri, tüm tahtalardaki ajan ayarları ve ajan sürümleri." else "Hesabınız, diliniz ve şifreniz."
		)
		if (admin) {
			WebTabBar(
				listOf(
					WebTabItem("profile", "Profil", Icons.Filled.AccountCircle),
					WebTabItem("users", "Kullanıcılar", Icons.Filled.Group),
					WebTabItem("agent", "Ajan ayarları", Icons.Filled.Memory),
					WebTabItem("releases", "Ajan sürümleri", Icons.Filled.Inventory2)
				),
				tab
			) { tab = it }
		}
		when {
			settings == null -> LoadingOrError(vm.loading, "Ayarlar yüklenemedi.") { vm.loadSettings() }
			admin && tab == "users" -> UsersTab(vm, settings)
			admin && tab == "agent" -> AgentTab(vm, settings)
			admin && tab == "releases" -> ReleasesTab(settings)
			else -> ProfileTab(vm, settings)
		}
	}
}

@Composable
private fun ProfileTab(vm: AppViewModel, settings: SettingsResponse) {
	val p = tebesirColors()
	val profile = settings.profile
	var name by rememberSaveable { mutableStateOf(profile.name) }
	var locale by rememberSaveable { mutableStateOf(profile.locale) }
	// Not saveable: passwords must not end up in the saved state on disk.
	var current by remember { mutableStateOf("") }
	var password by remember { mutableStateOf("") }
	var repeat by remember { mutableStateOf("") }
	val schools = vm.me?.schools.orEmpty()

	WebColumns {
		WebSection("Hesap bilgileri") {
			Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
				FormText("Ad soyad", name, { name = it })
				WebField("E-posta") { Text(profile.email, fontSize = 13.sp, fontFamily = FontFamily.Monospace, color = p.baseContent) }
				WebNotice("E-posta adresinizi yalnızca sistem yöneticisi değiştirebilir.")
				WebLabeledSelect("Arayüz dili", listOf("tr" to "Türkçe", "en" to "English"), locale, { locale = it })
				WebKVRows(
					listOf(
						Triple("Rol", roleLabel(profile.role), false),
						Triple(
							"Okullar",
							if (vm.me?.canManageGlobal == true) "Tüm okullar" else schools.joinToString(", ") { it.name }.ifEmpty { "Okul atanmamış" },
							false
						)
					)
				)
				WebNotice("Rolünüz ve okullarınız sistem yöneticisi tarafından belirlenir.")
				WebButton("Kaydet", Icons.Filled.Save, tone = WebTone.Primary, enabled = !vm.busy && name.isNotBlank()) {
					vm.updateProfile(jsonOf("name" to name, "locale" to locale))
				}
			}
		}
		WebSection("Şifre değiştir", Modifier.webColumn(1)) {
			Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
				FormText("Mevcut şifre", current, { current = it }, password = true)
				FormText("Yeni şifre", password, { password = it }, password = true)
				FormText("Yeni şifre (tekrar)", repeat, { repeat = it }, password = true)
				if (repeat.isNotEmpty() && repeat != password) WebAlert("Yeni şifreler birbiriyle aynı değil.", p.error, Icons.Filled.Error)
				WebNotice("En az 8 karakter. Değiştirdiğinizde diğer cihazlardaki oturumlarınız kapatılır.")
				WebButton(
					"Şifreyi değiştir",
					Icons.Filled.Key,
					enabled = !vm.busy && current.isNotEmpty() && password.length >= 8 && password == repeat
				) {
					vm.changePassword(jsonOf("currentPassword" to current, "newPassword" to password, "confirmPassword" to repeat)) {
						current = ""
						password = ""
						repeat = ""
					}
				}
			}
		}
	}
}

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

private val ROLES = listOf(
	"viewer" to "Görüntüleyici",
	"technician" to "Teknisyen",
	"school_admin" to "Okul yöneticisi",
	"superadmin" to "Sistem yöneticisi"
)

private fun schoolText(user: AdminUserRow): String = when {
	user.role == "superadmin" -> "Tüm okullar"
	user.schools.isEmpty() -> "Okul atanmamış"
	else -> user.schools.take(3).joinToString(", ") { it.name } + if (user.schools.size > 3) " +${user.schools.size - 3}" else ""
}

@Composable
private fun UsersTab(vm: AppViewModel, settings: SettingsResponse) {
	val p = tebesirColors()
	val users = settings.users.orEmpty()
	var query by rememberSaveable { mutableStateOf("") }
	var role by rememberSaveable { mutableStateOf("") }
	var editing by remember { mutableStateOf<Editing<AdminUserRow>?>(null) }
	var resetting by remember { mutableStateOf<AdminUserRow?>(null) }
	var locking by remember { mutableStateOf<AdminUserRow?>(null) }
	var deleting by remember { mutableStateOf<AdminUserRow?>(null) }
	val needle = query.trim().lowercase(tr)
	val rows = users.filter { user ->
		(role.isEmpty() || user.role == role) &&
			(listOf(user.name, user.email) + user.schools.map { it.name }).any { needle in it.lowercase(tr) }
	}
	val homeless = users.count { it.role != "superadmin" && it.schools.isEmpty() }

	WebStatusStrip(
		listOf(
			WebStatusCell("Kullanıcı", "${users.size}", large = true),
			WebStatusCell("Sistem yöneticisi", "${users.count { it.role == "superadmin" }}", large = true),
			WebStatusCell("Oturumu açık", "${users.count { it.activeSessions > 0 }}", large = true, tint = p.success),
			WebStatusCell("Okulu olmayan", "$homeless", large = true, tint = p.warning.takeIf { homeless > 0 })
		)
	)
	WebSection("Kullanıcılar", trailing = {
		WebButton("Kullanıcı ekle", Icons.Filled.PersonAdd, tone = WebTone.Primary) { editing = Editing(null) }
	}) {
		Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
			WebSearchField(query, "Ad, e-posta veya okul ara", { query = it }, Modifier.fillMaxWidth())
			WebFilters(
				onClear = if (needle.isEmpty() && role.isEmpty()) null else ({
					query = ""
					role = ""
				})
			) { WebLabeledSelect("Rol", listOf("" to "Tümü") + ROLES.reversed(), role, { role = it }, Modifier.width(170.dp)) }
		}
		HorizontalDivider(color = p.base300)
		if (rows.isEmpty()) WebEmpty("Aramanıza uyan kullanıcı yok.")
		rows.forEach { user ->
			val self = user.id == settings.profile.id
			WebTableRow {
				Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
					Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
						WebRowText(
							user.name.ifBlank { "—" } + if (self) " (siz)" else "",
							user.email,
							schoolText(user),
							if (user.activeSessions > 0) "${user.activeSessions} oturum · ${relativeTime(user.lastSeenAt)}" else "Oturum yok"
						)
						WebBadge(ROLES.toMap()[user.role] ?: user.role, tone = p.primary)
					}
					Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
						WebIconButton(Icons.Filled.Edit, "Rol ve okulları düzenle") { editing = Editing(user) }
						WebIconButton(Icons.Filled.Key, "Şifre sıfırla") { resetting = user }
						if (!self) {
							WebIconButton(Icons.Filled.Lock, "Hesabı kilitle") { locking = user }
							WebIconButton(Icons.Filled.Delete, "Kullanıcıyı sil", tone = WebTone.Danger) { deleting = user }
						}
					}
				}
			}
		}
	}

	editing?.let { UserDialog(vm, settings.schools, it.item) { editing = null } }
	resetting?.let { ResetPasswordDialog(vm, it) { resetting = null } }
	ConfirmDialog(
		locking,
		title = { "Hesap kilitlensin mi?" },
		message = { "${it.email}: tüm oturumlar hemen kapatılır ve şifre bilinmeyen rastgele bir değerle değiştirilir. Kullanıcı, siz yeniden şifre belirleyene kadar giriş yapamaz. Denetim kayıtları korunur." },
		confirmLabel = "Kilitle",
		onDismiss = { locking = null }
	) { vm.lockUser(it.id) }
	ConfirmDialog(
		deleting,
		title = { "Kullanıcı kalıcı olarak silinsin mi?" },
		message = { "${it.email}: hesap, oturumlar ve okul atamaları silinir. Denetim kayıtlarında e-posta adresi kalır. Bu işlem geri alınamaz; geçici erişim kesmek için kilitlemeyi tercih edin." },
		onDismiss = { deleting = null }
	) { vm.deleteUser(it.id) }
}

@Composable
private fun UserDialog(vm: AppViewModel, allSchools: List<School>, user: AdminUserRow?, close: () -> Unit) {
	var name by remember { mutableStateOf("") }
	var email by remember { mutableStateOf("") }
	var password by remember { mutableStateOf("") }
	var role by remember { mutableStateOf(user?.role ?: "viewer") }
	var schools by remember { mutableStateOf(user?.schools.orEmpty().map { it.id }) }
	val identity = user != null || (name.isNotBlank() && email.isNotBlank() && password.length >= 8)
	FormDialog(
		title = if (user == null) "Yeni kullanıcı" else "${user.name} – rol ve okullar",
		subtitle = user?.email,
		saveEnabled = identity && (role == "superadmin" || schools.isNotEmpty()),
		onDismiss = close,
		onSave = {
			if (user != null) vm.updateUser(user.id, jsonOf("role" to role, "schoolIds" to schools), close)
			else vm.createUser(jsonOf("name" to name, "email" to email.trim(), "password" to password, "role" to role, "schoolIds" to schools), close)
		}
	) {
		if (user == null) {
			FormText("Ad soyad", name, { name = it })
			FormText("E-posta", email, { email = it }, keyboard = KeyboardType.Email)
			FormText("İlk şifre", password, { password = it }, password = true)
			WebNotice("En az 8 karakter.")
		}
		WebLabeledSelect("Rol", ROLES, role, { role = it })
		if (role == "superadmin") {
			WebNotice("Süper yönetici tüm okulları görür; okul ataması gerekmez.")
		} else {
			WebField("Okullar") {
				Column { FormMultiChoice(allSchools.map { it.id to it.name }, schools) { schools = schools.toggled(it) } }
			}
			WebNotice("Kullanıcı yalnızca seçilen okullardaki tahtaları görür ve yönetir.")
		}
	}
}

@Composable
private fun ResetPasswordDialog(vm: AppViewModel, user: AdminUserRow, close: () -> Unit) {
	var password by remember { mutableStateOf("") }
	FormDialog(
		title = "Şifre sıfırla",
		subtitle = user.email,
		saveLabel = "Sıfırla",
		saveEnabled = password.length >= 8,
		onDismiss = close,
		onSave = { vm.resetUserPassword(user.id, password, close) }
	) {
		FormText("Yeni şifre", password, { password = it }, password = true)
		WebNotice("En az 8 karakter. Yeni şifre belirlenir ve kullanıcının açık tüm oturumları kapatılır.")
	}
}

// ---------------------------------------------------------------------------
// Agent settings and releases
// ---------------------------------------------------------------------------

@Composable
private fun AgentTab(vm: AppViewModel, settings: SettingsResponse) {
	val p = tebesirColors()
	val agent = settings.agent ?: AgentSettings()
	var heartbeat by rememberSaveable { mutableStateOf("${agent.heartbeatSec}") }
	var telemetry by rememberSaveable { mutableStateOf("${agent.telemetrySec}") }
	var inventory by rememberSaveable { mutableStateOf("${agent.inventorySec}") }
	var consent by rememberSaveable { mutableStateOf(agent.remoteConsentRequired) }
	fun within(value: String, range: IntRange) = value.toIntOrNull()?.let { it in range } ?: false
	val valid = within(heartbeat, 10..300) && within(telemetry, 15..3600) && within(inventory, 600..86400)

	WebColumns(listOf(3f, 2f)) {
		WebSection("Ajan raporlama aralıkları") {
			Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
				WebNotice("Tüm okullardaki tüm tahtalara uygulanır; bağlı tahtalara hemen iletilir.")
				Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
					FormNumber("Nabız (sn)", heartbeat, { heartbeat = it }, Modifier.weight(1f))
					FormNumber("Ölçüm (sn)", telemetry, { telemetry = it }, Modifier.weight(1f))
					FormNumber("Envanter (sn)", inventory, { inventory = it }, Modifier.weight(1f))
				}
				if (!valid) WebAlert("Nabız 10–300, ölçüm 15–3600, envanter 600–86400 saniye arasında olmalı.", p.error, Icons.Filled.Error)
				WebNotice("Kısa aralıklar durumu daha canlı gösterir ama okul ağına ve sunucuya daha fazla yük bindirir. Yüzlerce tahta için nabız 30 sn, ölçüm 60 sn uygundur.")
				Text("Uzak masaüstü", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = p.baseContent)
				WebToggle("Bağlanmadan önce öğretmenden onay iste", consent) { consent = it }
				WebNotice(
					if (consent) "Açık: tahtada oturum açmış öğretmen bağlantıyı onaylamadan ekran paylaşılmaz."
					else "Kapalı: yetkili kullanıcılar tahtaya doğrudan bağlanır; tahtada yalnızca bağlantı bildirimi görünür."
				)
				WebButton("Kaydet ve tahtalara gönder", Icons.Filled.Save, tone = WebTone.Primary, enabled = valid && !vm.busy) {
					vm.saveAgentSettings(
						jsonOf(
							"heartbeatSec" to heartbeat.toInt(),
							"telemetrySec" to telemetry.toInt(),
							"inventorySec" to inventory.toInt(),
							"remoteConsentRequired" to consent
						)
					)
				}
			}
		}
		WebSection("Bağlantı bilgileri", Modifier.webColumn(1)) {
			Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
				WebField("Ağ geçidi adresi") { WebCopyField(vm.me?.gateway?.ifBlank { null } ?: "—", "Ağ geçidi adresi") }
				WebNotice("Tahtalar bu adrese bağlanır. Okul güvenlik duvarında giden bağlantıya izin verilmeli.")
				WebField("İmza anahtarı parmak izi") {
					SelectionContainer { WebMuted(settings.signingFingerprint ?: "—", mono = true) }
				}
			}
		}
	}
}

@Composable
private fun ReleasesTab(settings: SettingsResponse) {
	val p = tebesirColors()
	val releases = settings.releases.orEmpty()
	val newest = releases.firstOrNull { it.channel == "stable" } ?: releases.firstOrNull()
	WebStatusStrip(
		listOf(
			WebStatusCell("En yeni sürüm", newest?.version ?: "—", mono = true),
			WebStatusCell("En yeni sürümdeki tahta", "${newest?.boards ?: "—"}", large = true),
			WebStatusCell("Yüklü sürüm", "${releases.size}", large = true)
		)
	)
	WebSection("Ajan sürümleri") {
		if (releases.isEmpty()) WebEmpty("Henüz sürüm yok. Tahta kurulumu için önce bir .deb paketi yükleyin veya otomatik derlemeyi açın.")
		releases.forEach { release ->
			WebTableRow {
				Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
					WebActions {
						Text(release.version, fontSize = 12.sp, fontWeight = FontWeight.Medium, fontFamily = FontFamily.Monospace, color = p.baseContent)
						if (release.channel == "ci") WebBadge("CI derlemesi", tone = p.info) else WebBadge("kararlı", tone = p.success)
						if (release === newest) WebBadge("en yeni")
					}
					release.notes?.takeIf { it.isNotBlank() }?.let { WebMuted(it) }
				}
				Column(horizontalAlignment = Alignment.End) {
					WebMuted("${release.boards} tahta", mono = true)
					WebMuted(dateTime(release.uploadedAt), mono = true)
				}
			}
		}
	}
	WebNotice("Yeni sürüm yükleme web konsolundan yapılır.")
}
