package tr.edu.tebesir.mobile.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.filled.AddCircleOutline
import androidx.compose.material.icons.filled.Business
import androidx.compose.material.icons.filled.Code
import androidx.compose.material.icons.filled.Dashboard
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Inventory
import androidx.compose.material.icons.filled.Monitor
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Repeat
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import tr.edu.tebesir.mobile.AppViewModel
import tr.edu.tebesir.mobile.LiveScreen
import tr.edu.tebesir.mobile.R
import tr.edu.tebesir.mobile.data.Overview

/** The web console's navigation, in its order. [permission] is what the page needs. */
enum class AppSection(val route: String, val label: String, val shortLabel: String, val icon: ImageVector, val permission: String? = null) {
	Overview("overview", "Genel bakış", "Özet", Icons.Filled.Dashboard),
	Boards("boards", "Tahtalar", "Tahtalar", Icons.Filled.Monitor),
	Schools("schools", "Okullar ve sınıflar", "Okullar", Icons.Filled.Business),
	Jobs("jobs", "Toplu işler", "İşler", Icons.AutoMirrored.Filled.List),
	Automation("automation", "Otomasyonlar", "Otomasyon", Icons.Filled.Repeat),
	Software("software", "Yazılım", "Yazılım", Icons.Filled.Inventory),
	Scripts("scripts", "Betikler", "Betikler", Icons.Filled.Code, "command"),
	Alerts("alerts", "Uyarılar", "Uyarılar", Icons.Filled.Notifications),
	Enrollment("enrollment", "Tahta ekle", "Ekle", Icons.Filled.AddCircleOutline, "enroll"),
	Audit("audit", "Denetim kaydı", "Denetim", Icons.Filled.History, "audit"),
	Settings("settings", "Ayarlar", "Ayarlar", Icons.Filled.Settings);

	companion object {
		fun of(route: String?): AppSection? = entries.firstOrNull { it.route == route }

		/** Section a start route such as "device/<id>" belongs to. */
		fun containing(route: String): AppSection = when (val name = route.substringBefore("/").substringBefore("-")) {
			"device" -> Boards
			"school" -> Schools
			"script" -> Scripts
			"job" -> Jobs
			else -> of(name) ?: Overview
		}
	}
}

private val groups = listOf(
	"Filo" to listOf(AppSection.Overview, AppSection.Boards, AppSection.Schools),
	"Operasyon" to listOf(AppSection.Jobs, AppSection.Automation, AppSection.Software, AppSection.Scripts, AppSection.Alerts),
	"Yönetim" to listOf(AppSection.Enrollment, AppSection.Audit, AppSection.Settings)
)

/** `aside` of the web layout; icons with a short label when the window is not [wide] enough. */
@Composable
fun Sidebar(vm: AppViewModel, wide: Boolean, section: AppSection, onSelect: (AppSection) -> Unit) {
	val p = tebesirColors()
	var signingOut by remember { mutableStateOf<String?>(null) }
	// Keeps the alert count current on every page.
	LiveEffect(vm, LiveScreen.Overview)
	val alerts = vm.overview?.counts?.openAlerts ?: 0

	Row(
		Modifier
			.fillMaxHeight()
			.background(p.base200)
			.windowInsetsPadding(WindowInsets.systemBars.union(WindowInsets.displayCutout).only(WindowInsetsSides.Start + WindowInsetsSides.Vertical))
	) {
		Column(Modifier.width(if (wide) 236.dp else 80.dp), horizontalAlignment = Alignment.CenterHorizontally) {
			Row(
				Modifier.then(if (wide) Modifier.fillMaxWidth() else Modifier).padding(start = if (wide) 16.dp else 0.dp, top = 16.dp, bottom = 8.dp),
				verticalAlignment = Alignment.CenterVertically,
				horizontalArrangement = Arrangement.spacedBy(8.dp)
			) {
				Image(painterResource(R.drawable.ic_logo), contentDescription = if (wide) null else "Tebeşir", modifier = Modifier.size(32.dp, 28.dp))
				if (wide) Text("Tebeşir", fontSize = 18.sp, fontWeight = FontWeight.SemiBold, color = p.baseContent)
			}
			Column(
				Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = 8.dp).padding(bottom = 12.dp).selectableGroup(),
				verticalArrangement = Arrangement.spacedBy(if (wide) 0.dp else 4.dp),
				horizontalAlignment = Alignment.CenterHorizontally
			) {
				groups.forEachIndexed { index, (title, items) ->
					if (wide) {
						Text(
							title,
							fontSize = 13.sp,
							fontWeight = FontWeight.SemiBold,
							color = p.baseContent.copy(alpha = 0.5f),
							modifier = Modifier.fillMaxWidth().padding(start = 12.dp, top = 8.dp, bottom = 2.dp).semantics { heading() }
						)
					} else if (index > 0) {
						HorizontalDivider(Modifier.width(36.dp).padding(vertical = 6.dp), color = p.base300)
					}
					items.filter { it.permission == null || vm.can(it.permission) }.forEach {
						SidebarItem(it, it == section, wide, if (it == AppSection.Alerts) alerts else 0) { onSelect(it) }
					}
				}
			}
			HorizontalDivider(color = p.base300)
			Account(vm, wide) { signingOut = "" }
		}
		VerticalDivider(color = p.base300)
	}
	ConfirmDialog(
		signingOut,
		title = { "Oturum kapatılsın mı?" },
		message = { "Yeniden girmek için e-posta ve şifreniz gerekir." },
		confirmLabel = "Çıkış yap",
		onDismiss = { signingOut = null }
	) { vm.signOut() }
}

@Composable
private fun SidebarItem(item: AppSection, active: Boolean, wide: Boolean, alerts: Int, onClick: () -> Unit) {
	val p = tebesirColors()
	val color = if (active) p.primaryContent else p.baseContent
	val base = Modifier
		.clip(RoundedCornerShape(8.dp))
		.background(if (active) p.primary else Color.Transparent)
		.selectable(active, role = Role.Tab, onClick = onClick)
		.semantics { if (alerts > 0) stateDescription = "$alerts açık uyarı" }
	if (wide) {
		Row(
			base.fillMaxWidth().height(42.dp).padding(horizontal = 12.dp),
			verticalAlignment = Alignment.CenterVertically,
			horizontalArrangement = Arrangement.spacedBy(12.dp)
		) {
			Icon(item.icon, contentDescription = null, tint = color, modifier = Modifier.size(20.dp))
			Text(item.label, fontSize = 14.sp, color = color, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
			if (alerts > 0) AlertCount(alerts)
		}
	} else {
		Box(base.size(64.dp, 52.dp)) {
			Column(Modifier.align(Alignment.Center), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp)) {
				Icon(item.icon, contentDescription = null, tint = color, modifier = Modifier.size(22.dp))
				Text(item.shortLabel, fontSize = 10.sp, lineHeight = 12.sp, fontWeight = FontWeight.Medium, color = color, maxLines = 1, softWrap = false)
			}
			if (alerts > 0) Box(Modifier.align(Alignment.TopEnd).padding(3.dp)) { AlertCount(alerts) }
		}
	}
}

@Composable
private fun AlertCount(count: Int) {
	val p = tebesirColors()
	Text(
		if (count > 99) "99+" else "$count",
		fontSize = 10.sp,
		lineHeight = 12.sp,
		fontWeight = FontWeight.SemiBold,
		fontFamily = FontFamily.Monospace,
		color = p.base100,
		modifier = Modifier.background(p.error, CircleShape).padding(horizontal = 5.dp, vertical = 2.dp)
	)
}

@Composable
private fun Account(vm: AppViewModel, wide: Boolean, onSignOut: () -> Unit) {
	val p = tebesirColors()
	val user = vm.me?.user
	if (!wide) {
		IconButton(onClick = onSignOut) {
			Icon(Icons.AutoMirrored.Filled.Logout, contentDescription = "Çıkış yap", tint = p.baseContent.copy(alpha = 0.7f))
		}
		return
	}
	Column(Modifier.padding(start = 12.dp, end = 4.dp, top = 8.dp)) {
		Text(user?.name.orEmpty().ifBlank { "—" }, fontSize = 14.sp, fontWeight = FontWeight.Medium, color = p.baseContent, maxLines = 1, overflow = TextOverflow.Ellipsis)
		Text(user?.email.orEmpty(), fontSize = 12.sp, color = p.baseContent.copy(alpha = 0.7f), maxLines = 1, overflow = TextOverflow.Ellipsis)
		Row(verticalAlignment = Alignment.CenterVertically) {
			WebBadge(roleLabel(user?.role ?: "viewer"))
			Spacer(Modifier.weight(1f))
			TextButton(onClick = onSignOut) {
				Icon(Icons.AutoMirrored.Filled.Logout, contentDescription = null, tint = p.baseContent, modifier = Modifier.size(16.dp))
				Text("Çıkış yap", fontSize = 12.sp, color = p.baseContent, modifier = Modifier.padding(start = 6.dp))
			}
		}
	}
}
