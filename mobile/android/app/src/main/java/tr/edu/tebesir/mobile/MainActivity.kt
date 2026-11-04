package tr.edu.tebesir.mobile

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.TextButton
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.Dashboard
import androidx.compose.material.icons.filled.Monitor
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Repeat
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import tr.edu.tebesir.mobile.ui.AlertsAdminScreen
import tr.edu.tebesir.mobile.ui.AuditScreen
import tr.edu.tebesir.mobile.ui.AutomationAdminScreen
import tr.edu.tebesir.mobile.ui.BoardsScreen
import tr.edu.tebesir.mobile.ui.DeviceScreen
import tr.edu.tebesir.mobile.ui.EnrollmentScreen
import tr.edu.tebesir.mobile.ui.JobDetailScreen
import tr.edu.tebesir.mobile.ui.JobsScreen
import tr.edu.tebesir.mobile.ui.LoginScreen
import tr.edu.tebesir.mobile.ui.MoreScreen
import tr.edu.tebesir.mobile.ui.OverviewScreen
import tr.edu.tebesir.mobile.ui.SchoolDetailScreen
import tr.edu.tebesir.mobile.ui.SchoolsAdminScreen
import tr.edu.tebesir.mobile.ui.ScriptEditorScreen
import tr.edu.tebesir.mobile.ui.ScriptsAdminScreen
import tr.edu.tebesir.mobile.ui.SettingsScreen
import tr.edu.tebesir.mobile.ui.SoftwareAdminScreen
import tr.edu.tebesir.mobile.ui.TebesirTheme
import tr.edu.tebesir.mobile.ui.tebesirColors
import tr.edu.tebesir.mobile.data.ApiConfig
import tr.edu.tebesir.mobile.data.TokenStore

class MainActivity : ComponentActivity() {
	override fun onCreate(savedInstanceState: Bundle?) {
		super.onCreate(savedInstanceState)
		enableEdgeToEdge()
		ApiConfig.load(applicationContext)
		if (BuildConfig.DEBUG) {
			intent.getStringExtra("tebesir_token")?.takeIf { it.isNotBlank() }?.let { TokenStore(applicationContext).token = it }
		}
		val initialRoute = intent.getStringExtra("tebesir_route") ?: "overview"
		setContent {
			TebesirTheme {
				val vm: AppViewModel = viewModel()
				if (vm.token == null) {
					LoginScreen(vm)
				} else if (vm.me == null) {
					SessionLoadingScreen(vm)
				} else {
					MainScaffold(vm, initialRoute)
				}
			}
		}
	}
}

private data class TopItem(val route: String, val label: String, val icon: ImageVector)

private val topItems = listOf(
	TopItem("overview", "Genel bakış", Icons.Filled.Dashboard),
	TopItem("boards", "Tahtalar", Icons.Filled.Monitor),
	TopItem("alerts", "Uyarılar", Icons.Filled.Notifications),
	TopItem("automation", "Otomasyonlar", Icons.Filled.Repeat),
	TopItem("more", "Daha fazla", Icons.AutoMirrored.Filled.List)
)

@Composable
private fun SessionLoadingScreen(vm: AppViewModel) {
	val palette = tebesirColors()
	Box(Modifier.fillMaxSize(), contentAlignment = androidx.compose.ui.Alignment.Center) {
		Column(
			horizontalAlignment = androidx.compose.ui.Alignment.CenterHorizontally,
			verticalArrangement = Arrangement.spacedBy(12.dp)
		) {
			CircularProgressIndicator(Modifier.size(28.dp), strokeWidth = 2.dp)
			Text("Oturum yükleniyor…", style = MaterialTheme.typography.bodyMedium)
			vm.error?.let {
				Text(it, color = palette.error, style = MaterialTheme.typography.bodySmall)
			}
			Text(
				ApiConfig.baseUrl,
				color = palette.baseContent.copy(alpha = 0.5f),
				style = MaterialTheme.typography.labelSmall
			)
			Button(onClick = { vm.reloadMe() }) { Text("Tekrar dene") }
			TextButton(onClick = { vm.signOut() }) { Text("Çıkış (sunucuyu değiştir)") }
		}
	}
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MainScaffold(vm: AppViewModel, initialRoute: String = "overview") {
	val palette = tebesirColors()
	val nav = rememberNavController()
	val snackbar = remember { SnackbarHostState() }
	val initialDeviceId = if (initialRoute.startsWith("device/")) {
		initialRoute.removePrefix("device/").substringBefore("/")
	} else null
	val initialRemoteTab = when {
		initialRoute.endsWith("/terminal") -> 1
		initialRoute.endsWith("/remote") -> 0
		else -> null
	}
	val startDestination = initialDeviceId?.let { "device/$it" } ?: initialRoute

	val backStack by nav.currentBackStackEntryAsState()
	val route = backStack?.destination?.route
	val topLevel = topItems.any { it.route == route }
	val title = when {
		route == "device/{id}" -> "Tahta"
		route == "job/{id}" -> "Toplu iş"
		route == "schools" -> "Okullar ve sınıflar"
		route == "school/{id}" -> "Okul"
		route == "software" -> "Yazılım"
		route == "scripts" -> "Betikler"
		route == "script/{id}" -> "Betik"
		route == "script-new" -> "Yeni betik"
		route == "enrollment" -> "Tahta ekle"
		route == "settings" -> "Ayarlar"
		route == "automation-schedules" -> "Güç takvimleri"
		route == "alerts-rules" -> "Uyarı kuralları"
		route == "audit" -> "Denetim kaydı"
		route == "jobs" -> "Toplu işler"
		else -> topItems.firstOrNull { it.route == route }?.label ?: "Tebeşir"
	}

	LaunchedEffect(vm.error) {
		vm.error?.let {
			snackbar.showSnackbar(it)
			vm.clearError()
		}
	}

	Scaffold(
		containerColor = palette.base200,
		topBar = {
			Column {
				TopAppBar(
					title = { Text(title, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = palette.baseContent) },
					navigationIcon = {
						if (!topLevel) {
							IconButton(onClick = { nav.popBackStack() }) {
								Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Geri", tint = palette.baseContent)
							}
						}
					},
					actions = {
						if (route == "overview") {
							IconButton(onClick = { vm.loadOverview() }) {
								Icon(Icons.Filled.Refresh, contentDescription = "Yenile", tint = palette.baseContent.copy(alpha = 0.7f))
							}
						} else if (route == "boards") {
							IconButton(onClick = { vm.loadDevices() }) {
								Icon(Icons.Filled.Refresh, contentDescription = "Yenile", tint = palette.baseContent.copy(alpha = 0.7f))
							}
						} else if (route == "alerts") {
							IconButton(onClick = { vm.loadAlerts() }) {
								Icon(Icons.Filled.Refresh, contentDescription = "Yenile", tint = palette.baseContent.copy(alpha = 0.7f))
							}
						} else if (route == "automation") {
							IconButton(onClick = { vm.loadAutomation() }) {
								Icon(Icons.Filled.Refresh, contentDescription = "Yenile", tint = palette.baseContent.copy(alpha = 0.7f))
							}
						}
					},
					colors = TopAppBarDefaults.topAppBarColors(containerColor = palette.base100)
				)
				HorizontalDivider(color = palette.base300)
			}
		},
		bottomBar = {
			if (topLevel) {
				Column {
					HorizontalDivider(color = palette.base300)
					NavigationBar(containerColor = palette.base100, tonalElevation = 0.dp) {
						topItems.forEach { item ->
							val selected = route == item.route
							NavigationBarItem(
								selected = selected,
								onClick = {
									if (!selected) nav.navigate(item.route) {
										popUpTo("overview") { saveState = true }
										launchSingleTop = true
										restoreState = true
									}
								},
								icon = {
									if (item.route == "alerts" && (vm.overview?.counts?.openAlerts ?: 0) > 0) {
										BadgedBox(badge = { Badge { Text("${vm.overview?.counts?.openAlerts}") } }) {
											Icon(item.icon, contentDescription = item.label)
										}
									} else {
										Icon(item.icon, contentDescription = item.label)
									}
								},
								label = { Text(item.label, fontSize = 10.sp) },
								colors = NavigationBarItemDefaults.colors(
									selectedIconColor = palette.primary,
									selectedTextColor = palette.primary,
									indicatorColor = palette.primary.copy(alpha = 0.12f),
									unselectedIconColor = palette.baseContent.copy(alpha = 0.6f),
									unselectedTextColor = palette.baseContent.copy(alpha = 0.6f)
								)
							)
						}
					}
				}
			}
		},
		snackbarHost = { SnackbarHost(snackbar) }
	) { padding ->
		NavHost(
			navController = nav,
			startDestination = startDestination,
			modifier = Modifier.padding(padding)
		) {
			composable("overview") {
				OverviewScreen(
					vm = vm,
					onDevice = { nav.navigate("device/$it") },
					onJob = { nav.navigate("job/$it") },
					onAlerts = { nav.navigate("alerts") },
					onJobs = { nav.navigate("jobs") },
					onEnroll = { nav.navigate("enrollment") }
				)
			}
			composable("boards") {
				BoardsScreen(vm, onDevice = { nav.navigate("device/$it") }, onEnroll = { nav.navigate("enrollment") })
			}
			composable("alerts") {
				AlertsAdminScreen(vm, onDevice = { nav.navigate("device/$it") })
			}
			composable("automation") {
				AutomationAdminScreen(vm)
			}
			composable("automation-schedules") {
				AutomationAdminScreen(vm, initialTab = 1)
			}
			composable("alerts-rules") {
				AlertsAdminScreen(vm, onDevice = { nav.navigate("device/$it") }, initialTab = "rules")
			}
			composable("more") {
				MoreScreen(vm) { nav.navigate(it) }
			}
			composable(
				route = "device/{id}",
				arguments = listOf(navArgument("id") { type = NavType.StringType })
			) { entry ->
				val id = entry.arguments?.getString("id") ?: return@composable
				DeviceScreen(
					vm = vm,
					deviceId = id,
					initialRemoteTab = if (id == initialDeviceId) initialRemoteTab else null,
					onOpenJob = { nav.navigate("job/$it") }
				)
			}
			composable(
				route = "job/{id}",
				arguments = listOf(navArgument("id") { type = NavType.StringType })
			) { entry ->
				val id = entry.arguments?.getString("id") ?: return@composable
				JobDetailScreen(vm, id)
			}
			composable("jobs") { JobsScreen(vm) { nav.navigate("job/$it") } }
			composable("schools") { SchoolsAdminScreen(vm) { nav.navigate("school/$it") } }
			composable(
				route = "school/{id}",
				arguments = listOf(navArgument("id") { type = NavType.StringType })
			) { entry ->
				val id = entry.arguments?.getString("id") ?: return@composable
				SchoolDetailScreen(vm, id)
			}
			composable("software") { SoftwareAdminScreen(vm) }
			composable("scripts") { ScriptsAdminScreen(vm, { nav.navigate("script/$it") }, { nav.navigate("script-new") }) }
			composable("script-new") { ScriptEditorScreen(vm, null) { nav.popBackStack() } }
			composable(
				route = "script/{id}",
				arguments = listOf(navArgument("id") { type = NavType.StringType })
			) { entry ->
				val id = entry.arguments?.getString("id") ?: return@composable
				ScriptEditorScreen(vm, id) { nav.popBackStack() }
			}
			composable("enrollment") { EnrollmentScreen(vm) }
			composable("settings") { SettingsScreen(vm) }
			composable("audit") { AuditScreen(vm) }
		}
	}
}
