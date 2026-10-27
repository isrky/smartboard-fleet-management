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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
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
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import tr.edu.tebesir.mobile.AppViewModel
import tr.edu.tebesir.mobile.data.CreatedEnrollment

@Composable
fun EnrollmentScreen(vm: AppViewModel) {
	val palette = tebesirColors()
	val data = vm.enrollment
	var created by remember { mutableStateOf<CreatedEnrollment?>(null) }
	var revokeId by remember { mutableStateOf<String?>(null) }
	var schoolId by remember { mutableStateOf("") }
	var roomId by remember { mutableStateOf("") }
	var label by remember { mutableStateOf("") }
	var maxUses by remember { mutableStateOf("1") }
	var expiry by remember { mutableStateOf("7d") }

	LaunchedEffect(Unit) { vm.loadEnrollment() }
	LaunchedEffect(data?.schools?.map { it.id }) {
		if (schoolId.isBlank()) schoolId = data?.schools?.firstOrNull()?.id ?: ""
	}

	val schools = data?.schools ?: emptyList()
	val rooms = data?.rooms?.filter { it.schoolId == schoolId } ?: emptyList()
	val remainingUses = data?.tokens?.sumOf { (it.maxUses - it.uses).coerceAtLeast(0) } ?: 0

	LazyColumn(
		contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
		verticalArrangement = Arrangement.spacedBy(12.dp)
	) {
		item {
			WebPageHeader(
				title = "Tahta ekle",
				subtitle = "Tahtanın başındayken: okulu seçin, kayıt anahtarı oluşturun, komutu tahtanın terminaline yapıştırın."
			)
		}

		item {
			WebStatusStrip(
				listOf(
					WebStatusCell("Geçerli anahtar", (data?.tokens?.size ?: 0).toString(), large = true),
					WebStatusCell("Kalan kullanım hakkı", remainingUses.toString(), large = true),
					WebStatusCell("Son 7 günde eklenen tahta", (data?.enrolledWeek ?: 0).toString(), large = true, tint = palette.success),
					WebStatusCell("Kurulacak ajan sürümü", data?.latestRelease ?: "—", large = true, mono = true, detail = if (data?.latestRelease == null) "Henüz ajan paketi yüklenmedi" else null)
				)
			)
		}

		item {
			WebSection("Okula tahta ekle") {
				Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
					Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
						WebBadge("Okul ve sınıf")
						Text("›", color = palette.baseContent.copy(alpha = 0.5f))
						WebBadge("Anahtar")
						Text("›", color = palette.baseContent.copy(alpha = 0.5f))
						WebBadge("Tahtada çalıştır")
					}
					HorizontalDivider(color = palette.base300)

					val token = created
					if (token != null) {
						val clipboard = LocalClipboardManager.current
						WebAlert(
							"\"${token.label}\" anahtarı hazır. Anahtar yalnızca şimdi gösterilir; sunucuda yalnızca özeti saklanır. Sayfadan ayrılmadan kopyalayın.",
							palette.warning,
							Icons.Filled.Warning
						)
						Text("Her tahtada Uçbirim'e yazın", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = palette.baseContent)
						Column(
							Modifier
								.fillMaxWidth()
								.clip(RoundedCornerShape(6.dp))
								.background(palette.base100)
								.padding(10.dp),
							verticalArrangement = Arrangement.spacedBy(6.dp)
						) {
							Text(token.command, fontSize = 12.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent)
							Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
								WebButton("Kopyala", Icons.Filled.ContentCopy, tone = WebTone.Ghost) {
									clipboard.setText(AnnotatedString(token.command))
								}
								WebButton("kur.sh kopyala", tone = WebTone.Ghost) {
									clipboard.setText(AnnotatedString(token.script))
								}
							}
						}
						WebNotice("Komut kısa ve elle yazılabilir; kod büyük/küçük harf ve tire farkı gözetmez. ETAP yönetici şifresini girin; ajan indirilir, kurulur, tahta bu okula kaydolur ve sonunda ✔ işareti görünür.")

						Text("Kayıt anahtarı", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = palette.baseContent)
						Row(
							Modifier
								.fillMaxWidth()
								.clip(RoundedCornerShape(6.dp))
								.background(palette.primary.copy(alpha = 0.1f))
								.padding(10.dp),
							verticalAlignment = Alignment.CenterVertically
						) {
							Text(token.token, fontSize = 14.sp, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Medium, color = palette.baseContent, modifier = Modifier.weight(1f))
							WebButton("Kopyala", Icons.Filled.ContentCopy, tone = WebTone.Ghost) {
								clipboard.setText(AnnotatedString(token.token))
							}
						}
						WebNotice("${token.maxUses} tahtada kullanılabilir · son geçerlilik ${dateTime(token.expiresAt)}")
						WebButton("Yeni anahtar oluştur", Icons.Filled.Add, tone = WebTone.Primary) { created = null }
					} else {
						WebLabeledSelect(
							label = "Okul",
							options = listOf("" to "Okul seçin") + schools.map { it.id to it.name },
							value = schoolId,
							onSelect = {
								schoolId = it
								roomId = ""
							},
							modifier = Modifier.fillMaxWidth()
						)
						if (schools.isEmpty()) WebNotice("Yetkili olduğunuz okul yok. Yöneticinizden okul ataması isteyin.")
						WebLabeledSelect(
							label = "Sınıf (isteğe bağlı)",
							options = listOf("" to "Sınıf sonra atanacak") + rooms.map { it.id to listOfNotNull(it.block, it.name).joinToString(" · ") },
							value = roomId,
							onSelect = { roomId = it },
							modifier = Modifier.fillMaxWidth()
						)
						WebNotice("Tek bir tahta için sınıfı seçerseniz tahta doğrudan o sınıfa yerleşir.")
						FormText("Etiket", label, { label = it }, placeholder = "Örn. A Blok kurulumu – Eylül")
						WebNotice("Denetim kaydında ve anahtar listesinde görünür.")
						FormNumber("Kaç tahtada kullanılacak", maxUses, { maxUses = it })
						WebNotice("Tek tahta için 1 bırakın. Bir koridordaki tüm tahtalar için sayıyı artırın (en fazla 500).")
						WebLabeledSelect(
							label = "Geçerlilik süresi",
							options = listOf("1d" to "1 gün", "7d" to "7 gün", "30d" to "30 gün"),
							value = expiry,
							onSelect = { expiry = it },
							modifier = Modifier.fillMaxWidth()
						)
						WebNotice("Süre dolan veya hakkı biten anahtar kendiliğinden geçersiz olur.")
						WebButton(
							label = if (vm.busy) "Oluşturuluyor" else "Anahtar oluştur",
							tone = WebTone.Primary,
							enabled = schoolId.isNotBlank() && !vm.busy,
							onClick = {
								val body = buildJsonObject {
									put("schoolId", schoolId)
									if (roomId.isNotBlank()) put("roomId", roomId)
									put("label", label.ifBlank { "Mobil kayıt" })
									put("maxUses", maxUses.toIntOrNull() ?: 1)
									put("expiry", expiry)
								}.toString()
								vm.createEnrollment(body) { created = it }
							}
						)
					}
				}
			}
		}

		item {
			WebSection("Kayıt sırasında ne olur?") {
				Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
					WebNotice("• Ajan kendi anahtar çiftini tahtada üretir; gizli anahtar tahtadan hiç çıkmaz, sunucuya yalnızca açık anahtar gönderilir.")
					WebNotice("• Tahtaya şifre veya kalıcı parola yazılmaz. Kayıt anahtarının kullanım sayısı ve süresi sınırlıdır.")
					WebNotice("• Yeniden kurulan (imajı basılan) tahta aynı okulda aynı seri numarasıyla kaydolursa kimliğini, sınıfını ve geçmişini korur.")
					WebNotice("• Sınıf seçilmediyse tahta \"atanmamış\" olarak gelir; sonradan Okullar ve sınıflar sayfasından yerleştirebilirsiniz.")
				}
			}
		}

		item {
			WebSection(
				"Geçerli kayıt anahtarları",
				trailing = { WebBadge((data?.tokens?.size ?: 0).toString(), mono = true) }
			) {
				if (data?.tokens.isNullOrEmpty()) {
					WebEmpty("Geçerli anahtar yok. Yukarıdan yeni bir anahtar oluşturun.")
				} else {
					data!!.tokens.forEachIndexed { index, token ->
						Row(
							Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
							verticalAlignment = Alignment.CenterVertically
						) {
							Column(Modifier.weight(1f)) {
								Text(token.label, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.baseContent)
								Text(
									"${token.schoolName} · ${token.roomName ?: "Tüm okul"}",
									fontSize = 11.sp,
									color = palette.baseContent.copy(alpha = 0.6f)
								)
								Text(
									"${token.uses} / ${token.maxUses} kullanım",
									fontSize = 11.sp,
									fontFamily = FontFamily.Monospace,
									color = palette.baseContent.copy(alpha = 0.55f)
								)
							}
							Column(horizontalAlignment = Alignment.End) {
								Text(dateTime(token.expiresAt), fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent.copy(alpha = 0.7f))
								if (expiresSoon(token.expiresAt)) {
									WebBadge("24 saatten az", tone = palette.warning)
								}
							}
							WebButton("İptal et", Icons.Filled.Delete, tone = WebTone.Danger) { revokeId = token.id }
						}
						if (index < data!!.tokens.lastIndex) HorizontalDivider(color = palette.base300)
					}
				}
			}
		}

		item {
			WebSection("Son eklenen tahtalar") {
				if (data?.recent.isNullOrEmpty()) {
					WebEmpty("Henüz kayıtlı tahta yok. Komutu bir tahtada çalıştırdığınızda burada görünür.")
				} else {
					data!!.recent.forEachIndexed { index, board ->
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
								Text(board.name, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = palette.baseContent)
								Text(board.hostname ?: "", fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent.copy(alpha = 0.55f))
								Text(
									listOfNotNull(board.roomName ?: "Atanmamış", board.schoolName).joinToString(" · "),
									fontSize = 11.sp,
									color = palette.baseContent.copy(alpha = 0.6f)
								)
								Text(
									listOfNotNull(board.serial, board.agentVersion?.let { "Ajan $it" }).joinToString(" · "),
									fontSize = 11.sp,
									fontFamily = FontFamily.Monospace,
									color = palette.baseContent.copy(alpha = 0.55f)
								)
							}
							Text(dateTime(board.enrolledAt), fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = palette.baseContent.copy(alpha = 0.55f))
						}
						if (index < data!!.recent.lastIndex) HorizontalDivider(color = palette.base300)
					}
				}
			}
		}
	}

	revokeId?.let { id ->
		androidx.compose.material3.AlertDialog(
			onDismissRequest = { revokeId = null },
			title = { Text("Kayıt anahtarı iptal edilsin mi?") },
			text = { Text("Bu anahtarla artık yeni tahta eklenemez. Bu anahtarla daha önce eklenmiş tahtalar etkilenmez.") },
			confirmButton = {
				TextButton(onClick = {
					vm.revokeEnrollment(id)
					revokeId = null
				}) { Text("İptal et", color = palette.error) }
			},
			dismissButton = { TextButton(onClick = { revokeId = null }) { Text("Vazgeç") } }
		)
	}
}

private fun expiresSoon(iso: String?): Boolean {
	val instant = runCatching { java.time.Instant.parse(iso ?: return false) }.getOrNull() ?: return false
	return instant.isBefore(java.time.Instant.now().plusSeconds(86_400))
}
