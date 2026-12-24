package tr.edu.tebesir.mobile.ui

import android.content.Context
import android.graphics.BitmapFactory
import android.net.Uri
import android.provider.OpenableColumns
import android.text.format.Formatter
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AttachFile
import androidx.compose.material.icons.filled.Error
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.key.key
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.roundToInt
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import tr.edu.tebesir.mobile.AppViewModel
import tr.edu.tebesir.mobile.data.ApiException
import tr.edu.tebesir.mobile.data.CommandOptions
import tr.edu.tebesir.mobile.data.CommandRow
import tr.edu.tebesir.mobile.data.PickedFile

/** What the dialog opens with, like `dialog.open(kind, presets)` on the web. */
data class CommandDraft(val kind: String = "message", val percent: Double? = null)

private val RISKY = setOf("reboot", "shutdown", "lock_screen", "apt_remove", "agent_update")

fun words(value: String): List<String> = value.split(Regex("[\\s,]+")).filter { it.isNotBlank() }

private fun String.within(range: IntRange): Boolean = toIntOrNull()?.let { it in range } ?: false

private fun pickedFile(context: Context, uri: Uri): PickedFile {
	var name = uri.lastPathSegment ?: "dosya"
	var size = -1L
	runCatching {
		context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use {
			if (it.moveToFirst()) {
				it.getString(0)?.let { value -> name = value }
				if (!it.isNull(1)) size = it.getLong(1)
			}
		}
	}
	return PickedFile(uri, name, size)
}

/** Port of `CommandDialog.svelte`: one catalog command for one board or a selection. */
@Composable
fun CommandDialog(
	vm: AppViewModel,
	deviceIds: List<String>,
	draft: CommandDraft = CommandDraft(),
	onDismiss: () -> Unit,
	onSent: () -> Unit = {}
) {
	val p = tebesirColors()
	val context = LocalContext.current
	var kind by remember { mutableStateOf(draft.kind) }
	var delay by remember { mutableStateOf("0") }
	var title by remember { mutableStateOf("") }
	var text by remember { mutableStateOf("") }
	var style by remember { mutableStateOf("toast") }
	var duration by remember { mutableStateOf("15") }
	var percent by remember { mutableFloatStateOf((draft.percent ?: 50.0).toFloat()) }
	var packages by remember { mutableStateOf("") }
	var pickedScript by remember { mutableStateOf("") }
	var hours by remember { mutableStateOf("24") }
	var macs by remember { mutableStateOf("") }
	var pickedVersion by remember { mutableStateOf("") }
	var file by remember { mutableStateOf<PickedFile?>(null) }
	var openAfter by remember { mutableStateOf(false) }
	var videoUrl by remember { mutableStateOf("") }
	var loop by remember { mutableStateOf(false) }
	var volume by remember { mutableFloatStateOf(80f) }
	var confirmed by remember { mutableStateOf(false) }
	val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
		if (uri != null) file = pickedFile(context, uri)
	}

	LaunchedEffect(Unit) { vm.loadCommandOptions() }
	val options = vm.commandOptions
	val kinds = options?.kinds.orEmpty().let { if (kind in it) it else listOf(kind) + it }
	val scriptId = pickedScript.ifEmpty { options?.scripts?.firstOrNull()?.id.orEmpty() }
	val version = pickedVersion.ifEmpty { options?.releases?.firstOrNull()?.version.orEmpty() }
	val tooLarge = (file?.size ?: 0) > (options?.maxFileBytes ?: CommandOptions().maxFileBytes)
	val needsConfirm = deviceIds.size > 1 && kind in RISKY

	// The server checks everything again.
	val valid = when (kind) {
		"reboot", "shutdown" -> delay.within(0..3600)
		"message" -> title.isNotBlank() && text.isNotBlank() && title.length <= 120 && text.length <= 2000 && duration.within(1..3600)
		"apt_install", "apt_remove" -> words(packages).isNotEmpty()
		"run_script" -> scriptId.isNotEmpty()
		"collect_logs" -> hours.within(1..168)
		"wake_neighbor" -> words(macs).isNotEmpty()
		"agent_update" -> version.isNotEmpty()
		"play_video_url" -> Regex("^https?://.+", RegexOption.IGNORE_CASE).matches(videoUrl.trim())
		"push_file" -> file != null && !tooLarge
		else -> true
	}

	fun send() {
		val args: Map<String, Any?> = when (kind) {
			"reboot", "shutdown" -> mapOf("delaySec" to delay.toInt())
			"message" -> mapOf("title" to title.trim(), "body" to text.trim(), "style" to style, "durationSec" to duration.toInt())
			"set_volume", "set_brightness" -> mapOf("pct" to percent.roundToInt())
			"apt_install", "apt_remove", "apt_upgrade" -> mapOf("packages" to words(packages))
			"run_script" -> mapOf("scriptId" to scriptId)
			"collect_logs" -> mapOf("sinceHours" to hours.toInt())
			"wake_neighbor" -> mapOf("macs" to words(macs))
			"agent_update" -> mapOf("version" to version)
			"play_video_url" -> mapOf("url" to videoUrl.trim(), "loop" to loop, "volume" to volume.roundToInt())
			"push_file" -> mapOf("open" to openAfter)
			else -> emptyMap()
		}
		vm.sendCommand(deviceIds, kind, args, file.takeIf { kind == "push_file" }) {
			onSent()
			onDismiss()
		}
	}

	FormDialog(
		title = "Komut gönder",
		subtitle = "${deviceIds.size} tahta seçili",
		saveLabel = "Gönder",
		saveEnabled = valid && (!needsConfirm || confirmed),
		onDismiss = onDismiss,
		onSave = ::send
	) {
		WebLabeledSelect("Komut", kinds.map { it to commandLabel(it) }, kind, {
			kind = it
			confirmed = false
		})
		when (kind) {
			"reboot", "shutdown" -> FormNumber("Gecikme (saniye)", delay, { delay = it })
			"message" -> {
				FormText("Başlık", title, { title = it })
				FormText("Mesaj", text, { text = it }, lines = 3)
				MessageLook(style, { style = it }, duration) { duration = it }
			}
			"set_volume", "set_brightness" -> FormSlider("Yüzde", percent) { percent = it }
			"apt_install", "apt_remove", "apt_upgrade" -> {
				FormText("Paketler (boşlukla ayırın)", packages, { packages = it }, placeholder = "firefox-esr libreoffice-calc", mono = true, lines = 2)
				if (kind == "apt_upgrade") WebNotice("Boş bırakılırsa tüm paketler güncellenir.")
			}
			"run_script" -> WebLabeledSelect(
				"Betik",
				options?.scripts.orEmpty().map { it.id to "${it.name} (v${it.version})" },
				scriptId,
				{ pickedScript = it }
			)
			"collect_logs" -> FormNumber("Son kaç saat", hours, { hours = it })
			"wake_neighbor" -> FormText("MAC adresleri", macs, { macs = it }, placeholder = "00:1a:2b:3c:4d:5e", mono = true, lines = 2)
			"agent_update" -> WebLabeledSelect(
				"Sürüm",
				options?.releases.orEmpty().map { it.version to if (it.channel == "ci") "${it.version} (CI)" else it.version },
				version,
				{ pickedVersion = it }
			)
			"play_video_url" -> {
				FormText("Video bağlantısı", videoUrl, { videoUrl = it }, placeholder = "https://…/video.mp4", keyboard = KeyboardType.Uri)
				WebNotice("Doğrudan video bağlantısı (mp4, m3u8…) tam ekran oynatılır; diğer bağlantılar tarayıcıda açılır.")
				WebToggle("Sürekli döngüde oynat", loop) { loop = it }
				FormSlider("Ses düzeyi", volume) { volume = it }
			}
			"push_file" -> {
				WebField("Dosya") {
					Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
						WebButton("Dosya seç", Icons.Filled.AttachFile, enabled = !vm.busy) { picker.launch(arrayOf("*/*")) }
						WebMuted(
							file?.let { listOfNotNull(it.name, it.size.takeIf { size -> size >= 0 }?.let { size -> Formatter.formatShortFileSize(context, size) }).joinToString(" · ") }
								?: "Dosya seçilmedi"
						)
					}
				}
				if (tooLarge) WebAlert("Dosya en fazla 95 MB olabilir.", p.error, Icons.Filled.Error)
				WebNotice("En fazla 95 MB. Dosya tahtanın masaüstüne kaydedilir.")
				WebToggle("Gönderdikten sonra aç", openAfter) { openAfter = it }
			}
		}
		WebNotice("Çevrimdışı tahtalar komutu yeniden bağlandıklarında alır (süre dolmadıysa).")
		if (needsConfirm) {
			WebAlert("Bu işlem derste olan tahtaları etkiler. Emin misiniz?", p.warning, Icons.Filled.Warning)
			WebToggle("Evet, gönder", confirmed) { confirmed = it }
		}
	}
}

/** How a message appears on the board, and for how long. */
@Composable
fun MessageLook(style: String, onStyle: (String) -> Unit, duration: String, onDuration: (String) -> Unit) {
	Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Bottom) {
		WebLabeledSelect(
			"Görünüm",
			listOf("toast" to "Bildirim balonu", "fullscreen" to "Tam ekran"),
			style,
			onStyle,
			Modifier.weight(1f)
		)
		FormNumber("Süre (saniye)", duration, onDuration, Modifier.weight(1f))
	}
}

fun JsonElement?.child(key: String): JsonElement? = (this as? JsonObject)?.get(key)
fun JsonElement?.text(): String? = (this as? JsonPrimitive)?.contentOrNull

fun commandError(command: CommandRow?): String? = command?.result.child("error").text()?.ifBlank { null }

/** Screenshot results carry `data.pngBase64`. */
suspend fun commandImage(command: CommandRow): ImageBitmap? = withContext(Dispatchers.Default) {
	val encoded = command.result.child("data").child("pngBase64").text() ?: return@withContext null
	runCatching {
		val bytes = Base64.decode(encoded, Base64.DEFAULT)
		BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
	}.getOrNull()
}

/** Result of one command, like the expandable row on the web's commands tab. */
@Composable
fun CommandResultDialog(vm: AppViewModel, deviceId: String, command: CommandRow, onDismiss: () -> Unit) {
	val p = tebesirColors()
	var detail by remember { mutableStateOf<CommandRow?>(null) }
	var image by remember { mutableStateOf<ImageBitmap?>(null) }
	var failed by remember { mutableStateOf(false) }
	LaunchedEffect(command.id) {
		try {
			val row = vm.commandDetail(deviceId, command.id)
			detail = row
			image = commandImage(row)
		} catch (e: ApiException) {
			failed = true
		}
	}

	val row = detail ?: command
	val output = detail?.result.child("output").text().orEmpty()
	FormDialog(title = commandLabel(row.kind), subtitle = commandStatusLabel(row.status), cancelLabel = "Kapat", onDismiss = onDismiss) {
		WebPanel {
			WebKVRows(
				listOfNotNull(
					Triple("Oluşturulma", dateTime(row.createdAt), true),
					Triple("Bitiş", dateTime(row.finishedAt), true),
					row.progressMessage?.takeIf { it.isNotBlank() }?.let { Triple("İlerleme", it, false) },
					detail?.result.child("exitCode").text()?.let { Triple("Çıkış kodu", it, true) }
				)
			)
		}
		commandError(detail)?.let { WebAlert(it, p.error, Icons.Filled.Error) }
		image?.let { Image(it, contentDescription = "Ekran görüntüsü", modifier = Modifier.fillMaxWidth(), contentScale = ContentScale.FillWidth) }
		when {
			output.isNotBlank() -> SelectionContainer(
				Modifier.fillMaxWidth().clip(RoundedCornerShape(6.dp)).background(p.base200).horizontalScroll(rememberScrollState()).padding(8.dp)
			) {
				Text(output, fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = p.baseContent, softWrap = false)
			}
			failed -> WebNotice("Sonuç yüklenemedi.")
			detail == null -> LoadingBox()
			image == null -> WebNotice(if (detail?.result == null) "Henüz sonuç yok." else "Çıktı yok.")
		}
	}
}
