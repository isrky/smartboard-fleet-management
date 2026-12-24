package tr.edu.tebesir.mobile.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Block
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Error
import androidx.compose.material.icons.filled.Fingerprint
import androidx.compose.material.icons.filled.Key
import androidx.compose.material.icons.filled.MeetingRoom
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.RestartAlt
import androidx.compose.material.icons.filled.VerifiedUser
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Icon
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
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import java.time.Duration
import java.time.Instant
import kotlinx.coroutines.delay
import tr.edu.tebesir.mobile.AppViewModel
import tr.edu.tebesir.mobile.data.CreatedEnrollment
import tr.edu.tebesir.mobile.data.EnrollmentResponse
import tr.edu.tebesir.mobile.data.EnrollmentTokenRow
import tr.edu.tebesir.mobile.data.TokenBoard
import tr.edu.tebesir.mobile.data.jsonOf

@Composable
fun EnrollmentScreen(vm: AppViewModel, onDevice: (String) -> Unit) {
	val p = tebesirColors()
	// Not saveable: the key is shown once and must not be written to disk.
	var created by remember { mutableStateOf<CreatedEnrollment?>(null) }
	var revoking by remember { mutableStateOf<EnrollmentTokenRow?>(null) }
	val owner = LocalLifecycleOwner.current
	LaunchedEffect(Unit) { vm.loadEnrollment() }
	LaunchedEffect(created?.id) {
		if (created == null) return@LaunchedEffect
		owner.repeatOnLifecycle(Lifecycle.State.STARTED) {
			while (true) {
				delay(5_000)
				vm.loadEnrollment(quiet = true).join()
			}
		}
	}

	val data = vm.enrollment
	WebPage(onRefresh = { vm.loadEnrollment() }) {
		WebPageHeader("Tahta ekle", "Tahtanın başındayken: okulu seçin, kayıt anahtarı oluşturun, komutu tahtanın terminaline yapıştırın.")
		if (data == null) {
			LoadingOrError(vm.loading, "Kayıt anahtarları yüklenemedi.") { vm.loadEnrollment() }
			return@WebPage
		}
		WebStatusStrip(
			listOf(
				WebStatusCell("Geçerli anahtar", "${data.tokens.size}", large = true),
				WebStatusCell("Kalan kullanım hakkı", "${data.tokens.sumOf { (it.maxUses - it.uses).coerceAtLeast(0) }}", large = true),
				WebStatusCell("Son 7 günde eklenen tahta", "${data.enrolledWeek}", large = true),
				WebStatusCell("Kurulacak ajan sürümü", data.latestRelease ?: "—", mono = true, tint = p.warning.takeIf { data.latestRelease == null })
			)
		)
		WebColumns(listOf(7f, 5f), minWidth = 760.dp) {
			WebSection("Okula tahta ekle") {
				Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
					val ready = created
					if (ready == null) CreateForm(vm, data) { created = it }
					else CreatedView(ready, data, onDevice) { created = null }
				}
			}
			WebSection("Kayıt sırasında ne olur?", Modifier.webColumn(1)) {
				Explain(Icons.Filled.Fingerprint, "Ajan kendi anahtar çiftini tahtada üretir; gizli anahtar tahtadan hiç çıkmaz, sunucuya yalnızca açık anahtar gönderilir.")
				Explain(Icons.Filled.VerifiedUser, "Tahtaya şifre veya kalıcı parola yazılmaz. Kayıt anahtarının kullanım sayısı ve süresi sınırlıdır.")
				Explain(Icons.Filled.RestartAlt, "Yeniden kurulan (imajı basılan) tahta aynı okulda aynı seri numarasıyla kaydolursa kimliğini, sınıfını ve geçmişini korur.")
				Explain(Icons.Filled.MeetingRoom, "Sınıf seçilmediyse tahta \"atanmamış\" olarak gelir; sonradan Okullar ve sınıflar sayfasından yerleştirebilirsiniz.")
			}
			WebSection("Geçerli kayıt anahtarları", trailing = { WebBadge("${data.tokens.size}", mono = true) }) {
				if (data.tokens.isEmpty()) WebEmpty("Geçerli anahtar yok. Yukarıdan yeni bir anahtar oluşturun.")
				data.tokens.forEach { token -> TokenItem(token, data.boards.filter { it.tokenId == token.id }, !vm.busy) { revoking = token } }
			}
			WebSection("Son eklenen tahtalar", Modifier.webColumn(1)) {
				if (data.recent.isEmpty()) WebEmpty("Henüz kayıtlı tahta yok. Komutu bir tahtada çalıştırdığınızda burada görünür.")
				data.recent.forEach { board ->
					WebTableRow({ onDevice(board.id) }) {
						StatusDot(board.status == "online", Modifier.align(Alignment.CenterVertically))
						WebRowText(board.name, "${board.roomName ?: "Atanmamış"} · ${board.schoolName}", board.hostname)
						Column(horizontalAlignment = Alignment.End) {
							WebMuted("Ajan ${board.agentVersion ?: "—"}", mono = true)
							WebMuted(relativeTime(board.enrolledAt), mono = true)
						}
					}
				}
			}
		}
	}
	ConfirmDialog(
		revoking,
		title = { "Kayıt anahtarı iptal edilsin mi?" },
		message = { "“${it.label}” anahtarıyla artık yeni tahta eklenemez. Bu anahtarla daha önce eklenmiş tahtalar etkilenmez." },
		confirmLabel = "İptal et",
		onDismiss = { revoking = null }
	) { vm.revokeEnrollment(it.id) }
}

@Composable
private fun Explain(icon: ImageVector, text: String) {
	val p = tebesirColors()
	WebTableRow {
		Icon(icon, contentDescription = null, tint = p.baseContent.copy(alpha = 0.6f), modifier = Modifier.size(18.dp))
		Text(text, fontSize = 13.sp, color = p.baseContent, modifier = Modifier.weight(1f))
	}
}

@Composable
private fun TokenItem(token: EnrollmentTokenRow, boards: List<TokenBoard>, enabled: Boolean, onRevoke: () -> Unit) {
	val p = tebesirColors()
	val expires = parseTime(token.expiresAt)
	WebTableRow {
		Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
			Row { WebRowText(token.label, "${token.schoolName} · ${token.roomName ?: "Tüm okul"}", titleLines = 2) }
			Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
				WebMuted("${token.uses} / ${token.maxUses}", mono = true)
				WebBar(token.uses.toFloat() / token.maxUses.coerceAtLeast(1), p.primary, Modifier.width(52.dp))
			}
			WebMuted("Oluşturan: ${token.createdBy ?: "—"} · ${relativeTime(token.createdAt)}")
			if (boards.isNotEmpty()) WebMuted(boards.joinToString(", ") { it.name.ifBlank { it.hostname ?: "—" } })
		}
		Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(3.dp)) {
			WebMuted(dateTime(token.expiresAt), mono = true)
			if (expires != null && Duration.between(Instant.now(), expires).toHours() < 24) {
				WebBadge("24 saatten az", tone = p.warning, icon = Icons.Filled.Warning)
			}
			WebButton("İptal et", Icons.Filled.Block, tone = WebTone.Danger, enabled = enabled, onClick = onRevoke)
		}
	}
}

@Composable
private fun CreateForm(vm: AppViewModel, data: EnrollmentResponse, onCreated: (CreatedEnrollment) -> Unit) {
	val p = tebesirColors()
	var school by rememberSaveable { mutableStateOf(data.schools.singleOrNull()?.id.orEmpty()) }
	var room by rememberSaveable { mutableStateOf("") }
	var label by rememberSaveable { mutableStateOf("") }
	var uses by rememberSaveable { mutableStateOf("1") }
	var expiry by rememberSaveable { mutableStateOf("1d") }

	if (data.schools.isEmpty()) {
		WebAlert("Yetkili olduğunuz okul yok. Yöneticinizden okul ataması isteyin.", p.error, Icons.Filled.Error)
		return
	}
	WebLabeledSelect("Okul", listOf("" to "Okul seçin") + data.schools.map { it.id to it.name }, school, {
		school = it
		room = ""
	})
	WebLabeledSelect(
		"Sınıf (isteğe bağlı)",
		listOf("" to "Sınıf sonra atanacak") + data.rooms.filter { it.schoolId == school }.map { it.id to roomPlace(it.block, it.floor, it.name) },
		room,
		{ room = it }
	)
	WebNotice("Tek bir tahta için sınıfı seçerseniz tahta doğrudan o sınıfa yerleşir.")
	FormText("Etiket", label, { label = it }, placeholder = "Örn. A Blok kurulumu – Eylül")
	WebNotice("Denetim kaydında ve anahtar listesinde görünür.")
	FormNumber("Kaç tahtada kullanılacak", uses, { uses = it })
	WebNotice("Tek tahta için 1 bırakın. Bir koridordaki tüm tahtalar için sayıyı artırın (en fazla 500).")
	WebField("Geçerlilik süresi") {
		Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
			listOf("1d" to "1 gün", "7d" to "7 gün", "30d" to "30 gün").forEach { (id, text) ->
				WebButton(text, tone = if (expiry == id) WebTone.Primary else WebTone.Normal) { expiry = id }
			}
		}
	}
	WebNotice("Süre dolan veya hakkı biten anahtar kendiliğinden geçersiz olur.")
	WebButton(
		if (vm.busy) "Oluşturuluyor…" else "Anahtar oluştur",
		Icons.Filled.Key,
		tone = WebTone.Primary,
		enabled = !vm.busy && school.isNotEmpty() && label.isNotBlank() && uses.toIntOrNull()?.let { it in 1..500 } == true
	) {
		vm.createEnrollment(
			jsonOf("schoolId" to school, "roomId" to room, "label" to label, "maxUses" to uses.toInt(), "expiry" to expiry),
			onCreated
		)
	}
}

@Composable
private fun CreatedView(created: CreatedEnrollment, data: EnrollmentResponse, onDevice: (String) -> Unit, onNew: () -> Unit) {
	val p = tebesirColors()
	val clipboard = LocalClipboardManager.current
	val enrolled = data.boards.filter { it.tokenId == created.id }
	WebAlert(
		"“${created.label}” anahtarı hazır. Anahtar yalnızca şimdi gösterilir; sunucuda yalnızca özeti saklanır. Sayfadan ayrılmadan kopyalayın.",
		p.warning,
		Icons.Filled.Warning
	)
	if (data.latestRelease == null) {
		WebAlert("Henüz yüklenmiş ajan paketi yok; komuttaki indirme adımı başarısız olur.", p.error, Icons.Filled.Error)
	}
	WebField("Her tahtada Uçbirim'e yazın") { WebCopyField(created.command, "Komut") }
	WebNotice("Komut kısa ve elle yazılabilir; kod büyük/küçük harf ve tire farkı gözetmez. ETAP yönetici şifresini girin; ajan indirilir, kurulur, tahta bu okula kaydolur ve sonunda ✔ işareti görünür.")
	WebField("Kayıt anahtarı") { WebCopyField(created.token, "Kayıt anahtarı") }
	WebNotice("${created.maxUses} tahtada kullanılabilir · son geçerlilik ${dateTime(created.expiresAt)}")
	WebSection("Bu kodla kaydolan tahtalar", trailing = { WebMuted("${enrolled.size} / ${created.maxUses} tahta", mono = true) }) {
		if (enrolled.isEmpty()) WebEmpty("Henüz kaydolan tahta yok.")
		enrolled.forEach { board ->
			WebTableRow({ onDevice(board.id) }) {
				StatusDot(board.status == "online", Modifier.align(Alignment.CenterVertically))
				WebRowText(board.name.ifBlank { board.hostname ?: "—" }, board.roomName ?: "Atanmamış")
				WebMuted(relativeTime(board.enrolledAt))
			}
		}
		WebNotice("Liste birkaç saniyede bir yenilenir; kurulum yaptıkça tahtalar burada belirir.", Modifier.padding(12.dp))
	}
	WebSection("İnternet yavaşsa: USB ile kurulum") {
		Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
			WebNotice("İki dosyayı bir USB belleğe kopyalayın. Her tahtada belleği takıp yalnızca şunu yazın:")
			Text("sudo sh /media/*/*/kur.sh", fontSize = 12.sp, fontFamily = FontFamily.Monospace, color = p.baseContent)
			WebButton("kur.sh kopyala", Icons.Filled.ContentCopy) { clipboard.setText(AnnotatedString(created.script)) }
		}
	}
	WebButton("Yeni anahtar oluştur", Icons.Filled.Refresh, onClick = onNew)
}
