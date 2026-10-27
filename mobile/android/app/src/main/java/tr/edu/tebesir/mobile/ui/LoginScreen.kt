package tr.edu.tebesir.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Checkbox
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import tr.edu.tebesir.mobile.AppViewModel
import tr.edu.tebesir.mobile.data.ApiConfig

@Composable
fun LoginScreen(vm: AppViewModel) {
	val palette = tebesirColors()
	var email by remember { mutableStateOf("") }
	var password by remember { mutableStateOf("") }
	var visible by remember { mutableStateOf(false) }
	var showServer by remember { mutableStateOf(false) }
	var server by remember { mutableStateOf(ApiConfig.baseUrl) }
	val context = LocalContext.current

	Column(
		Modifier
			.fillMaxSize()
			.background(palette.base200)
			.imePadding()
			.verticalScroll(rememberScrollState())
			.padding(20.dp),
		verticalArrangement = Arrangement.Center
	) {
		WebPanel {
			Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
				Row(verticalAlignment = Alignment.CenterVertically) {
					Column(
						Modifier
							.size(44.dp)
							.clip(RoundedCornerShape(6.dp))
							.background(palette.primary),
						verticalArrangement = Arrangement.Center,
						horizontalAlignment = Alignment.CenterHorizontally
					) {
						Text("T", color = palette.primaryContent, fontSize = 24.sp, fontWeight = FontWeight.Bold)
					}
					Spacer(Modifier.size(10.dp))
					Column {
						Text("Tebeşir", fontSize = 22.sp, fontWeight = FontWeight.SemiBold, color = palette.baseContent)
						WebNotice("Akıllı tahta filo yönetimi")
					}
				}

				Spacer(Modifier.height(8.dp))
				Text("Oturum aç", fontSize = 20.sp, fontWeight = FontWeight.SemiBold, color = palette.baseContent)
				WebNotice("Okul BT ekibi konsolu. Hesaplar yöneticiniz tarafından açılır.")

				if (vm.error != null) {
					WebAlert(
						vm.error ?: "E-posta veya parola hatalı.",
						palette.error,
						Icons.Filled.Warning
					)
				}

				Spacer(Modifier.height(2.dp))
				OutlinedTextField(
					value = email,
					onValueChange = { email = it },
					label = { Text("Kurum e-postası") },
					placeholder = { Text("bt@ornekokul.k12.tr") },
					singleLine = true,
					modifier = Modifier.fillMaxWidth(),
					keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Next)
				)
				OutlinedTextField(
					value = password,
					onValueChange = { password = it },
					label = { Text("Parola") },
					singleLine = true,
					modifier = Modifier.fillMaxWidth(),
					visualTransformation = if (visible) VisualTransformation.None else PasswordVisualTransformation(),
					keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Done),
					keyboardActions = KeyboardActions(onDone = { vm.login(email, password) })
				)

				Row(verticalAlignment = Alignment.CenterVertically) {
					Checkbox(checked = visible, onCheckedChange = { visible = it }, modifier = Modifier.size(28.dp))
					Text("Parolayı göster", fontSize = 13.sp, color = palette.baseContent)
				}

				WebButton(
					label = if (vm.busy) "Oturum açılıyor" else "Oturum aç",
					tone = WebTone.Primary,
					enabled = !vm.busy && email.isNotBlank() && password.isNotBlank(),
					modifier = Modifier.fillMaxWidth(),
					contentCentered = true,
					onClick = {
						ApiConfig.save(context, server)
						vm.login(email, password)
					}
				)

				TextButton(onClick = { showServer = !showServer }) {
					Text(if (showServer) "Sunucuyu gizle" else "Sunucu: ${ApiConfig.baseUrl}", fontSize = 12.sp)
				}
				if (showServer) {
					OutlinedTextField(
						value = server,
						onValueChange = { server = it },
						label = { Text("Mobil API adresi") },
						placeholder = { Text("https://mobile-api.example.com") },
						singleLine = true,
						modifier = Modifier.fillMaxWidth(),
						keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Done)
					)
					WebNotice("Sunucudaki mobil API adresi (https://…). Varsayılan: ${ApiConfig.DEFAULT_BASE_URL}")
				}

				Spacer(Modifier.height(4.dp))
				WebNotice("Parolanızı unuttuysanız yöneticiniz sıfırlayabilir.")
				WebNotice("Hesabınız yok mu? İl/ilçe BT yöneticinizden hesap isteyin.")
				WebNotice("Oturum 7 gün boyunca açık kalır. Ortak kullanılan bilgisayarlarda işiniz bitince çıkış yapın.")
			}
		}

		Spacer(Modifier.height(16.dp))
		Text(
			"Deneysel mobil istemci · 0.1.0",
			fontSize = 11.sp,
			color = palette.baseContent.copy(alpha = 0.5f),
			modifier = Modifier.align(Alignment.CenterHorizontally)
		)
	}
}
