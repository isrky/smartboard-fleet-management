package tr.edu.tebesir.mobile.ui

import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Error
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.max
import tr.edu.tebesir.mobile.AppViewModel
import tr.edu.tebesir.mobile.BuildConfig
import tr.edu.tebesir.mobile.data.ApiConfig

@Composable
fun LoginScreen(vm: AppViewModel) {
	val p = tebesirColors()
	val context = LocalContext.current
	var email by rememberSaveable { mutableStateOf("") }
	// Not saveable: a password must not end up in the saved state on disk.
	var password by remember { mutableStateOf("") }
	var visible by remember { mutableStateOf(false) }
	var showServer by rememberSaveable { mutableStateOf(false) }
	var server by rememberSaveable { mutableStateOf(ApiConfig.baseUrl) }
	var serverProblem by remember { mutableStateOf<String?>(null) }

	fun submit() {
		if (vm.busy || email.isBlank() || password.isEmpty()) return
		serverProblem = ApiConfig.problem(server)
		if (serverProblem != null) {
			showServer = true
			return
		}
		ApiConfig.save(context, server)
		server = ApiConfig.baseUrl
		vm.login(email, password)
	}

	Box(Modifier.fillMaxSize().background(p.base100).safeDrawingPadding(), contentAlignment = Alignment.TopCenter) {
		Column(
			Modifier
				.widthIn(max = 420.dp)
				.verticalScroll(rememberScrollState())
				.padding(horizontal = 20.dp, vertical = 32.dp),
			verticalArrangement = Arrangement.spacedBy(12.dp)
		) {
			Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
				Box(
					Modifier.size(44.dp).clip(RoundedCornerShape(6.dp)).background(p.primary),
					contentAlignment = Alignment.Center
				) {
					Text("T", color = p.primaryContent, fontSize = 22.sp, fontWeight = FontWeight.Bold)
				}
				Column {
					Text("Tebeşir", fontSize = 22.sp, fontWeight = FontWeight.SemiBold, color = p.baseContent)
					WebNotice("Akıllı tahta filo yönetimi")
				}
			}

			Column(Modifier.padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
				Text("Oturum aç", fontSize = 20.sp, fontWeight = FontWeight.SemiBold, color = p.baseContent)
				WebNotice("Okul BT ekibi konsolu. Hesaplar yöneticiniz tarafından açılır.")
			}

			(serverProblem ?: vm.error)?.let { WebAlert(it, p.error, Icons.Filled.Error) }

			FormText(
				"Kurum e-postası",
				email,
				{ email = it },
				placeholder = "bt@ornekokul.k12.tr",
				keyboard = KeyboardType.Email,
				imeAction = ImeAction.Next
			)
			FormText(
				"Parola",
				password,
				{ password = it },
				password = !visible,
				keyboard = KeyboardType.Password,
				imeAction = ImeAction.Done,
				onDone = ::submit
			)
			WebToggle("Parolayı göster", visible) { visible = it }

			WebButton(
				label = if (vm.busy) "Oturum açılıyor" else "Oturum aç",
				tone = WebTone.Primary,
				enabled = !vm.busy && email.isNotBlank() && password.isNotEmpty(),
				modifier = Modifier.fillMaxWidth(),
				contentCentered = true,
				onClick = ::submit
			)

			Text(
				if (showServer) "Sunucuyu gizle" else "Sunucu: ${ApiConfig.baseUrl}",
				fontSize = 12.sp,
				color = p.baseContent.copy(alpha = 0.65f),
				modifier = Modifier.clickable(role = Role.Button) { showServer = !showServer }.padding(vertical = 6.dp)
			)
			if (showServer) {
				FormText(
					"Mobil API adresi",
					server,
					{
						server = it
						serverProblem = null
					},
					placeholder = ApiConfig.DEFAULT_BASE_URL,
					keyboard = KeyboardType.Uri,
					imeAction = ImeAction.Done
				)
				WebNotice("Sunucudaki mobil API adresi (https://…). Varsayılan: ${ApiConfig.DEFAULT_BASE_URL}")
			}

			HorizontalDivider(color = p.base300)
			WebNotice("Parolanızı unuttuysanız yöneticiniz sıfırlayabilir.")
			WebNotice("Hesabınız yok mu? İl/ilçe BT yöneticinizden hesap isteyin.")
			WebNotice("Oturum 7 gün boyunca açık kalır. Ortak kullanılan cihazlarda işiniz bitince çıkış yapın.")
			WebMuted("Sürüm ${BuildConfig.VERSION_NAME}")
		}
	}
}
