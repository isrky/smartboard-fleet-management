package tr.edu.tebesir.mobile.ui

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Save
import androidx.compose.material.icons.filled.VerifiedUser
import androidx.compose.material.icons.filled.Warning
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
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.flow.first
import tr.edu.tebesir.mobile.AppViewModel
import tr.edu.tebesir.mobile.data.ScriptDetail
import tr.edu.tebesir.mobile.data.jsonOf

private fun short(hash: String?): String = hash?.let { "${it.take(12)}…" } ?: "—"

@Composable
fun ScriptsAdminScreen(vm: AppViewModel, onOpen: (String) -> Unit, onNew: () -> Unit) {
	val p = tebesirColors()
	val canManage = vm.can("manage_scripts")
	LaunchedEffect(Unit) { vm.loadScripts() }
	val scripts = vm.scripts
	WebPage(onRefresh = { vm.loadScripts() }) {
		WebPageHeader(
			"Betikler",
			"İmzalı bakım betikleri; ajan yalnızca sunucu anahtarıyla imzalanmış betiği çalıştırır",
			actions = if (canManage) ({ WebButton("Yeni betik", Icons.Filled.Add, tone = WebTone.Primary, onClick = onNew) }) else null
		)
		if (scripts == null) {
			LoadingOrError(vm.loading, "Betikler yüklenemedi.") { vm.loadScripts() }
			return@WebPage
		}
		val signed = scripts.count { it.signed }
		WebStatusStrip(
			listOf(
				WebStatusCell("Betik", "${scripts.size}", large = true),
				WebStatusCell("Geçerli imza", "$signed/${scripts.size}", large = true, tint = if (signed == scripts.size) p.success else p.error),
				WebStatusCell("İmza anahtarı", short(vm.me?.scriptKey), mono = true)
			)
		)
		if (scripts.isEmpty()) {
			WebEmptyPanel(
				"Betik kitaplığı boş",
				"Betikler tahtalarda ajan tarafından root olarak çalışır. Başlamak için hazır örnekleri ekleyebilir ya da kendi betiğinizi yazabilirsiniz."
			) {
				if (canManage) {
					WebNotice("• Tüm kullanıcılar için tarayıcı önbelleğini temizle\n• Oturum yöneticisini (LightDM) yeniden başlat\n• /home disk kullanım raporu")
					WebButton("Örnek betikleri ekle", Icons.Filled.Add, enabled = !vm.busy) { vm.seedScripts() }
				} else {
					WebNotice("Betik eklemek için betik yönetimi yetkisi gerekir.")
				}
			}
			return@WebPage
		}
		WebPanel {
			scripts.forEach { script ->
				WebTableRow({ onOpen(script.id) }) {
					Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
						Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
							WebRowText(script.name, script.description)
							SignatureBadge(script.signed)
						}
						WebActions {
							WebBadge(script.interpreter, mono = true)
							WebBadge(script.schoolName ?: "Tüm okullar")
						}
						WebMuted("v${script.version} · ${script.lines} satır · ${script.timeoutSec} sn · SHA-256 ${short(script.sha256)}", mono = true)
						WebMuted(listOfNotNull(relativeTime(script.updatedAt), script.updatedBy).joinToString(" · "))
					}
				}
			}
		}
		WebNotice("Ajan, gövdenin SHA-256 özetini ve Ed25519 imzasını doğrulamadan betiği çalıştırmaz.")
	}
}

@Composable
private fun SignatureBadge(signed: Boolean) {
	val p = tebesirColors()
	if (signed) WebBadge("İmzalı", tone = p.success, icon = Icons.Filled.VerifiedUser)
	else WebBadge("İmza geçersiz", tone = p.error, icon = Icons.Filled.Warning)
}

@Composable
fun ScriptEditorScreen(vm: AppViewModel, scriptId: String?, onClose: () -> Unit) {
	if (scriptId == null) {
		Column(Modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 8.dp)) {
			ScriptForm(vm, null, onClose)
		}
		return
	}
	LaunchedEffect(scriptId) { vm.loadScript(scriptId) }
	val detail = vm.scriptDetail?.takeIf { it.id == scriptId }
	WebPage(onRefresh = { vm.loadScript(scriptId) }) {
		// Never offer to save a script that has not arrived: the empty form would replace it.
		if (detail == null) LoadingOrError(vm.loading, "Betik yüklenemedi.") { vm.loadScript(scriptId) }
		else ScriptForm(vm, detail, onClose)
	}
}

@Composable
private fun ScriptForm(vm: AppViewModel, script: ScriptDetail?, onClose: () -> Unit) {
	val p = tebesirColors()
	val me = vm.me
	val schools = (if (me?.canManageGlobal == true) listOf("" to "Tüm okullar") else emptyList()) + me?.schools.orEmpty().map { it.id to it.name }
	val canEdit = script?.canEdit ?: vm.can("manage_scripts")
	var name by rememberSaveable { mutableStateOf(script?.name.orEmpty()) }
	var description by rememberSaveable { mutableStateOf(script?.description.orEmpty()) }
	var interpreter by rememberSaveable { mutableStateOf(script?.interpreter ?: "bash") }
	var timeout by rememberSaveable { mutableStateOf("${script?.timeoutSec ?: 300}") }
	var body by rememberSaveable { mutableStateOf(script?.body ?: "#!/bin/bash\n\n") }
	var school by rememberSaveable { mutableStateOf(if (script != null) script.schoolId.orEmpty() else schools.firstOrNull()?.first.orEmpty()) }
	var deleting by remember { mutableStateOf<ScriptDetail?>(null) }

	Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
		WebPageHeader(
			script?.name ?: "Yeni betik",
			if (script == null) "Kaydettiğinizde betik özetlenir ve sunucu anahtarıyla imzalanır." else "Kaydettiğinizde yeni sürüm imzalanır."
		)
		WebColumns(listOf(2f, 1f), minWidth = 760.dp) {
			if (!canEdit) {
				WebNotice("Bu betik başka bir okula ait; yalnızca görüntüleyebilirsiniz.")
				WebPanel {
					SelectionContainer(Modifier.horizontalScroll(rememberScrollState()).padding(12.dp)) {
						Text(body, fontSize = 12.sp, fontFamily = FontFamily.Monospace, color = p.baseContent, softWrap = false)
					}
				}
			} else {
				WebSection("Ayrıntılar", Modifier.webColumn(1)) {
					Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
						if (script == null) WebLabeledSelect("Okul", schools, school, { school = it })
						FormText("Ad", name, { name = it }, placeholder = "ör. Yazıcı kuyruğunu temizle")
						FormText("Açıklama", description, { description = it }, placeholder = "Ne yapar, ders sırasında çalıştırmak güvenli mi?", lines = 2)
						Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Bottom) {
							WebLabeledSelect("Yorumlayıcı", listOf("bash" to "bash", "python3" to "python3"), interpreter, { interpreter = it }, Modifier.weight(1f))
							FormNumber("Zaman aşımı (sn)", timeout, { timeout = it }, Modifier.weight(1f))
						}
					}
				}
				WebPanel {
					Column(Modifier.padding(12.dp)) { FormText("Betik", body, { body = it }, lines = 14, mono = true) }
				}
			}
			if (script != null) {
				WebSection("İmza", Modifier.webColumn(1)) {
					WebKVRows(
						listOf(
							Triple("Sürüm", "v${script.version}", true),
							Triple("Son güncelleme", relativeTime(script.updatedAt), false),
							Triple("Güncelleyen", script.updatedByName ?: "—", false),
							Triple("Okul", script.schoolName ?: "Tüm okullar", false),
							Triple("SHA-256", script.sha256 ?: "—", true),
							Triple("İmza anahtarı", me?.scriptKey ?: "—", true),
							Triple("İmza", if (script.signed) "Geçerli" else "Geçersiz", false)
						)
					)
				}
				if (!script.signed) {
					InColumn(1) {
						WebAlert(
							"İmza anahtarı değişmiş olabilir. Betiği yeniden kaydederek yeni anahtarla imzalayın; o zamana kadar tahtalar bu betiği reddeder.",
							p.error,
							Icons.Filled.Warning
						)
					}
				}
			}
		}
		if (canEdit) {
			WebActions {
				WebButton(
					if (script == null) "Oluştur ve imzala" else "v${script.version + 1} olarak kaydet",
					Icons.Filled.Save,
					tone = WebTone.Primary,
					enabled = !vm.busy && name.isNotBlank() && body.isNotBlank() && timeout.toIntOrNull()?.let { it in 10..3600 } == true
				) {
					vm.saveScript(
						script?.id,
						jsonOf(
							"schoolId" to school, "name" to name, "description" to description,
							"interpreter" to interpreter, "timeoutSec" to timeout.toInt(), "body" to body
						)
					) { if (script == null) onClose() }
				}
				script?.let { WebButton("Sil", Icons.Filled.Delete, tone = WebTone.Danger, enabled = !vm.busy) { deleting = it } }
			}
		}
	}
	ConfirmDialog(
		deleting,
		title = { "Betik silinsin mi?" },
		message = { "“${it.name}” kitaplıktan silinecek. Daha önce gönderilmiş komutlar etkilenmez." },
		onDismiss = { deleting = null }
	) { vm.deleteScript(it.id, onClose) }
}
