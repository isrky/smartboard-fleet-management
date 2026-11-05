package tr.edu.tebesir.mobile.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Science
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
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import tr.edu.tebesir.mobile.AppViewModel
import tr.edu.tebesir.mobile.data.ScriptRow

@Composable
fun ScriptsAdminScreen(vm: AppViewModel, onScript: (String) -> Unit, onNew: () -> Unit) {
	val palette = tebesirColors()
	LaunchedEffect(Unit) { if (vm.scripts.isEmpty()) vm.loadMore() }
	val signed = vm.scripts.count { it.signed }
	val bash = vm.scripts.count { it.interpreter == "bash" }
	val canManage = vm.me?.can("manage_scripts") == true

	LazyColumn(
		contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
		verticalArrangement = Arrangement.spacedBy(12.dp)
	) {
		item {
			WebPageHeader(
				title = "Betikler",
				subtitle = "İmzalı bakım betikleri; tahtadaki ajan yalnızca sunucu anahtarıyla imzalanmış betiği çalıştırır",
				actions = {
					if (canManage) WebButton("Yeni betik", Icons.Filled.Add, tone = WebTone.Primary, onClick = onNew)
				}
			)
		}

		item {
			WebStatusStrip(
				listOf(
					WebStatusCell("Betik", vm.scripts.size.toString(), large = true, detail = "bash $bash · python3 ${vm.scripts.size - bash}"),
					WebStatusCell(
						"Geçerli imza",
						"$signed/${vm.scripts.size}",
						large = true,
						tint = if (signed < vm.scripts.size) palette.error else palette.success,
						detail = "gövde özeti ve imza doğrulandı"
					),
					WebStatusCell("İmza anahtarı", "—", large = true, detail = "ajan ayarlarındaki anahtarla aynı olmalı")
				)
			)
		}

		if (vm.scripts.isEmpty()) {
			item {
				WebPanel {
					Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
						Text("Betik kitaplığı boş", fontSize = 15.sp, fontWeight = FontWeight.SemiBold, color = palette.baseContent)
						WebNotice("Betikler tahtalarda ajan tarafından root olarak çalışır. Başlamak için hazır örnekleri ekleyebilir ya da kendi betiğinizi yazabilirsiniz.")
						if (canManage) {
							WebNotice("• Tüm kullanıcılar için tarayıcı önbelleğini temizle")
							WebNotice("• Oturum yöneticisini (LightDM) yeniden başlat")
							WebNotice("• /home disk kullanım raporu")
							WebButton("Örnek betikleri ekle", Icons.Filled.Science, onClick = { vm.seedScripts() })
						} else {
							WebNotice("Betik eklemek için yazılım yönetimi yetkisi gerekir.")
						}
					}
				}
			}
		} else {
			item {
				WebSection(
					"Betikler",
					trailing = { WebBadge(vm.scripts.size.toString(), mono = true) }
				) {
					vm.scripts.forEachIndexed { index, script ->
						ScriptAdminRow(script, onClick = { onScript(script.id) })
						if (index < vm.scripts.lastIndex) HorizontalDivider(color = palette.base300)
					}
				}
			}
			item { WebNotice("Ajan, gövdenin SHA-256 özetini ve Ed25519 imzasını doğrulamadan betiği çalıştırmaz.") }
		}
	}
}

@Composable
private fun ScriptAdminRow(script: ScriptRow, onClick: () -> Unit) {
	val palette = tebesirColors()
	Column(
		Modifier
			.fillMaxWidth()
			.clickable(onClick = onClick)
			.padding(horizontal = 12.dp, vertical = 8.dp)
	) {
		Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
			Column(Modifier.weight(1f)) {
				Text(script.name, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.baseContent)
				script.description?.let {
					Text(it, fontSize = 11.sp, color = palette.baseContent.copy(alpha = 0.6f), maxLines = 2, overflow = TextOverflow.Ellipsis)
				}
			}
			WebBadge(script.interpreter, mono = true)
			WebBadge(script.schoolName ?: "Tüm okullar")
			if (script.signed) WebBadge("İmzalı", tone = palette.success) else WebBadge("İmza geçersiz", tone = palette.error)
		}
		Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
			Text("v${script.version}", fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent)
			Text(
				"${script.lines} satır · ${script.timeoutSec} sn",
				fontSize = 11.sp,
				fontFamily = FontFamily.Monospace,
				color = palette.baseContent.copy(alpha = 0.6f)
			)
			Text(
				listOfNotNull(relativeTime(script.updatedAt), script.updatedBy).joinToString(" · "),
				fontSize = 11.sp,
				color = palette.baseContent.copy(alpha = 0.55f),
				maxLines = 1,
				overflow = TextOverflow.Ellipsis
			)
		}
	}
}

@Composable
fun ScriptEditorScreen(vm: AppViewModel, scriptId: String?, onBack: () -> Unit) {
	val palette = tebesirColors()
	val existing = vm.scriptDetail
	var name by remember(scriptId) { mutableStateOf("") }
	var description by remember(scriptId) { mutableStateOf("") }
	var interpreter by remember(scriptId) { mutableStateOf("bash") }
	var timeout by remember(scriptId) { mutableStateOf("300") }
	var body by remember(scriptId) { mutableStateOf("#!/bin/bash\n\n") }
	var schoolId by remember(scriptId) { mutableStateOf("") }
	var deleteOpen by remember { mutableStateOf(false) }
	var loaded by remember(scriptId) { mutableStateOf(scriptId == null) }

	LaunchedEffect(scriptId) {
		if (scriptId != null) vm.loadScript(scriptId)
	}

	LaunchedEffect(vm.scriptDetail?.id, scriptId) {
		val s = vm.scriptDetail
		if (scriptId != null && s != null && s.id == scriptId && !loaded) {
			name = s.name
			description = s.description ?: ""
			interpreter = s.interpreter
			timeout = s.timeoutSec.toString()
			body = s.body
			schoolId = s.schoolId ?: ""
			loaded = true
		}
	}

	val isGlobal = vm.me?.canManageGlobal == true
	val schoolOptions = buildList {
		if (isGlobal) {
			add("" to "Tüm okullar")
			(vm.schools?.schools ?: emptyList()).forEach { add(it.id to it.name) }
		} else {
			(vm.me?.schools ?: emptyList()).forEach { add(it.id to it.name) }
		}
	}
	val canEdit = scriptId == null || existing?.canEdit != false

	LaunchedEffect(Unit) {
		if (scriptId == null && isGlobal && vm.schools == null) vm.loadSchools()
	}
	LaunchedEffect(vm.schools, vm.me?.schools) {
		if (scriptId == null && schoolId.isEmpty()) {
			schoolId = vm.me?.schools?.firstOrNull()?.id ?: vm.schools?.schools?.firstOrNull()?.id ?: ""
		}
	}

	if (!loaded) {
		LoadingBox()
		return
	}

	LazyColumn(
		contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
		verticalArrangement = Arrangement.spacedBy(12.dp)
	) {
		item {
			WebPageHeader(
				title = if (scriptId == null) "Yeni betik" else (existing?.name ?: "Betik"),
				subtitle = "Kaydettiğinizde betik özetlenir ve sunucu anahtarıyla imzalanır."
			)
		}

		item {
			WebSection("Betik") {
				Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
					if (!canEdit) {
						WebNotice("Bu betik başka bir okula ait; yalnızca görüntüleyebilirsiniz.")
					}
					if (scriptId == null && schoolOptions.isNotEmpty()) {
						FormChoice("Okul", schoolOptions, schoolId) { schoolId = it }
					}
					FormText("Ad", name, { name = it }, placeholder = "ör. Yazıcı kuyruğunu temizle")
					FormText("Açıklama", description, { description = it }, placeholder = "Ne yapar, ders sırasında çalıştırmak güvenli mi?", singleLine = false, lines = 2)
					FormChoice("Yorumlayıcı", listOf("bash" to "bash", "python3" to "python3"), interpreter) { interpreter = it }
					FormNumber("Zaman aşımı (sn)", timeout, { timeout = it })
					FormText("Betik", body, { body = it }, singleLine = false, lines = 16, monospace = true)
					if (canEdit) {
						Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
							WebButton(
								label = if (scriptId == null) "Oluştur ve imzala" else "Kaydet",
								tone = WebTone.Primary,
								enabled = name.isNotBlank() && body.isNotBlank() && !vm.busy,
								onClick = {
									vm.saveScript(
										scriptId,
										buildJsonObject {
											if (scriptId == null) put("schoolId", schoolId)
											put("name", name)
											put("description", description)
											put("interpreter", interpreter)
											put("timeoutSec", timeout.toIntOrNull() ?: 300)
											put("body", body)
										}.toString()
									) { id ->
										if (scriptId == null && id.isNotBlank()) onBack()
									}
								}
							)
							if (scriptId != null) {
								WebButton("Sil", Icons.Filled.Delete, tone = WebTone.Danger, onClick = { deleteOpen = true })
							}
						}
					}
				}
			}
		}

		existing?.takeIf { it.id == scriptId }?.let { s ->
			item {
				WebSection("Ayrıntılar") {
					WebKVRow("Okul", s.schoolName ?: "Tüm okullar")
					WebKVRow("Sürüm", "v${s.version}", mono = true)
					WebKVRow("Son değişiklik", relativeTime(s.updatedAt), mono = true)
					WebKVRow("Güncelleyen", s.updatedByName ?: "—")
					WebKVRow("İmza", if (s.signed) "İmzalı" else "İmza geçersiz")
				}
			}
		}

		item { WebNotice("Satır sonları LF olarak kaydedilir. Gövde 256 KiB sınırını aşamaz.") }
	}

	if (deleteOpen && scriptId != null) {
		androidx.compose.material3.AlertDialog(
			onDismissRequest = { deleteOpen = false },
			title = { Text("Betik silinsin mi?") },
			text = { Text("“${existing?.name ?: name}” kitaplıktan silinecek. Daha önce gönderilmiş komutlar etkilenmez.") },
			confirmButton = {
				TextButton(onClick = {
					vm.deleteScript(scriptId) { onBack() }
					deleteOpen = false
				}) { Text("Sil", color = palette.error) }
			},
			dismissButton = { TextButton(onClick = { deleteOpen = false }) { Text("Vazgeç") } }
		)
	}
}
