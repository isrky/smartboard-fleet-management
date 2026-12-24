package tr.edu.tebesir.mobile

import android.content.Context
import android.content.res.Configuration
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.Dashboard
import androidx.compose.material.icons.filled.Error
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
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.key
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import tr.edu.tebesir.mobile.data.ApiConfig
import tr.edu.tebesir.mobile.data.TokenStore
import tr.edu.tebesir.mobile.ui.AlertsAdminScreen
import tr.edu.tebesir.mobile.ui.AppSection
import tr.edu.tebesir.mobile.ui.AuditScreen
import tr.edu.tebesir.mobile.ui.AutomationAdminScreen
import tr.edu.tebesir.mobile.ui.BoardsScreen
import tr.edu.tebesir.mobile.ui.DeviceScreen
import tr.edu.tebesir.mobile.ui.EnrollmentScreen
import tr.edu.tebesir.mobile.ui.JobDetailScreen
import tr.edu.tebesir.mobile.ui.JobsScreen
import tr.edu.tebesir.mobile.ui.LoadingBox
import tr.edu.tebesir.mobile.ui.LocalAppViewModel
import tr.edu.tebesir.mobile.ui.LocalTablet
import tr.edu.tebesir.mobile.ui.LoginScreen
import tr.edu.tebesir.mobile.ui.MoreScreen
import tr.edu.tebesir.mobile.ui.OverviewScreen
import tr.edu.tebesir.mobile.ui.SchoolDetailScreen
import tr.edu.tebesir.mobile.ui.SchoolsAdminScreen
import tr.edu.tebesir.mobile.ui.ScriptEditorScreen
import tr.edu.tebesir.mobile.ui.ScriptsAdminScreen
import tr.edu.tebesir.mobile.ui.SettingsScreen
import tr.edu.tebesir.mobile.ui.Sidebar
import tr.edu.tebesir.mobile.ui.SoftwareAdminScreen
import tr.edu.tebesir.mobile.ui.SplitPane
import tr.edu.tebesir.mobile.ui.TebesirTheme
import tr.edu.tebesir.mobile.ui.WebAlert
import tr.edu.tebesir.mobile.ui.WebButton
import tr.edu.tebesir.mobile.ui.WebMuted
import tr.edu.tebesir.mobile.ui.WebTone
import tr.edu.tebesir.mobile.ui.tebesirColors
import tr.edu.tebesir.mobile.ui.tr

class MainActivity : ComponentActivity() {
	/** The app is in Turkish only, so the system's date and time pickers must be too. */
	override fun attachBaseContext(base: Context) {
		val turkish = Configuration().apply { setLocale(tr) }
		super.attachBaseContext(base.createConfigurationContext(turkish))
	}

	override fun onCreate(savedInstanceState: Bundle?) {
		super.onCreate(savedInstanceState)
		enableEdgeToEdge()
		ApiConfig.load(applicationContext)
		// Test hooks for development builds only: any app on the device can send these extras.
		var initialRoute = "overview"
		if (BuildConfig.DEBUG) {
			intent.getStringExtra("tebesir_token")?.takeIf { it.isNotBlank() }?.let { TokenStore(applicationContext).save(it) }
			intent.getStringExtra("tebesir_route")?.takeIf { it.isNotBlank() }?.let { initialRoute = it }
		}
		setContent {
			TebesirTheme {
				val vm: AppViewModel = viewModel()
				LifecycleStartEffect(vm) {
					vm.becameActive()
					onStopOrDispose { vm.becameInactive() }
				}
				CompositionLocalProvider(LocalAppViewModel provides vm) {
					// Overlays are views next to this one and need the insets as well.
					val root = LocalView.current.parent as? ComposeView
					SideEffect { root?.consumeWindowInsets = false }
					when {
						vm.token == null -> LoginScreen(vm)
						vm.me == null -> SessionLoadingScreen(vm)
						else -> MainScaffold(vm, initialRoute)
					}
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
	TopItem("automation", "Otomasyon", Icons.Filled.Repeat),
	TopItem("more", "Daha fazla", Icons.AutoMirrored.Filled.List)
)

private val titles = mapOf(
	"device/{id}" to "Tahta",
	"job/{id}" to "Toplu iş",
	"schools" to "Okullar ve sınıflar",
	"school/{id}" to "Okul",
	"software" to "Yazılım",
	"scripts" to "Betikler",
	"script/{id}" to "Betik",
	"script-new" to "Yeni betik",
	"enrollment" to "Tahta ekle",
	"settings" to "Ayarlar",
	"automation-schedules" to "Güç takvimleri",
	"alerts-rules" to "Uyarı kuralları",
	"audit" to "Denetim kaydı",
	"jobs" to "Toplu işler"
)

@Composable
private fun SessionLoadingScreen(vm: AppViewModel) {
	val p = tebesirColors()
	val error = vm.error
	Column(
		Modifier.fillMaxSize().background(p.base100).safeDrawingPadding().padding(24.dp),
		horizontalAlignment = Alignment.CenterHorizontally,
		verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically)
	) {
		if (error == null) {
			LoadingBox()
			Text("Oturum yükleniyor…", fontSize = 14.sp, color = p.baseContent)
		} else {
			WebAlert(error, p.error, Icons.Filled.Error)
			WebButton("Tekrar dene", Icons.Filled.Refresh, tone = WebTone.Primary) { vm.retrySession() }
		}
		WebMuted(ApiConfig.baseUrl, mono = true)
		WebButton("Çıkış (sunucuyu değiştir)", tone = WebTone.Ghost) { vm.signOut() }
	}
}

/** Reloads what the page in front shows, with the filters it has. */
private fun refreshAction(vm: AppViewModel, route: String?): (() -> Unit)? = when (route) {
	"overview" -> ({ vm.loadOverview() })
	"boards" -> ({ vm.loadDevices() })
	"alerts", "alerts-rules" -> ({
		vm.loadAlerts()
		vm.loadAlertMeta()
	})
	"automation", "automation-schedules" -> ({ vm.loadAutomation() })
	else -> null
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MainScaffold(vm: AppViewModel, initialRoute: String) {
	val palette = tebesirColors()
	val nav = rememberNavController()
	val snackbar = remember { SnackbarHostState() }
	// "device/<id>/remote" opens the board on that tab.
	val parts = initialRoute.split("/")
	val initialTab = parts.getOrNull(2)
	val opened = parts.getOrNull(1).takeIf { parts[0] == "boards" }
	val startDestination = if (opened != null) "boards" else parts.take(2).joinToString("/")

	val window = LocalConfiguration.current
	val tablet = window.screenWidthDp >= 600 && window.screenHeightDp >= 480

	val backStack by nav.currentBackStackEntryAsState()
	val route = backStack?.destination?.route
	val topLevel = topItems.any { it.route == route }
	// Stays on the section a pushed page was opened from.
	var section by rememberSaveable { mutableStateOf(AppSection.containing(initialRoute)) }
	LaunchedEffect(route) { AppSection.of(route)?.let { section = it } }
	val title = titles[route] ?: topItems.firstOrNull { it.route == route }?.label ?: "Tebeşir"

	fun open(target: String) = nav.navigate(target) { launchSingleTop = true }

	fun openTab(target: String) = nav.navigate(target) {
		popUpTo(nav.graph.findStartDestination().id) { saveState = true }
		launchSingleTop = true
		restoreState = true
	}

	/** Pages with a place in the sidebar are switched to there, not stacked. */
	fun openSection(target: String) = if (tablet) openTab(target) else open(target)

	// An open dialog shows the error itself.
	LaunchedEffect(vm.error, vm.openDialogs > 0) {
		val error = vm.error
		if (error != null && vm.openDialogs == 0) {
			snackbar.showSnackbar(error, withDismissAction = true, duration = SnackbarDuration.Long)
			vm.clearError()
		}
	}
	LaunchedEffect(vm.notice) {
		vm.notice?.let {
			snackbar.showSnackbar(it)
			vm.clearNotice()
		}
	}

	CompositionLocalProvider(LocalTablet provides tablet) {
		Row(Modifier.fillMaxSize().background(palette.base100)) {
			if (tablet) {
				Sidebar(vm, wide = window.screenWidthDp >= 1100, section) { target ->
					// Tapping the current section goes back to its first page.
					if (target != section || !nav.popBackStack(target.route, inclusive = false)) openTab(target.route)
				}
			}
			Scaffold(
				modifier = Modifier.weight(1f),
				containerColor = palette.base100,
				topBar = {
					// The sidebar shows where you are; only a page opened from a section needs the way back.
					if (!tablet || (AppSection.of(route) == null && nav.previousBackStackEntry != null)) Column {
						TopAppBar(
							title = { Text(title, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = palette.baseContent) },
							navigationIcon = {
								if (!topLevel && nav.previousBackStackEntry != null) {
									IconButton(onClick = { nav.popBackStack() }) {
										Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Geri", tint = palette.baseContent)
									}
								}
							},
							actions = {
								refreshAction(vm, route)?.let {
									IconButton(onClick = it) {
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
					if (topLevel && !tablet) {
						Column {
							HorizontalDivider(color = palette.base300)
							NavigationBar(containerColor = palette.base100, tonalElevation = 0.dp) {
								topItems.forEach { item ->
									val selected = route == item.route
									val openAlerts = if (item.route == "alerts") vm.overview?.counts?.openAlerts ?: 0 else 0
									NavigationBarItem(
										selected = selected,
										onClick = { if (!selected) openTab(item.route) },
										icon = {
											BadgedBox(badge = { if (openAlerts > 0) Badge { Text("$openAlerts") } }) {
												Icon(item.icon, contentDescription = null)
											}
										},
										label = { Text(item.label, fontSize = 10.sp, maxLines = 1) },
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
					modifier = Modifier.padding(padding).consumeWindowInsets(padding)
				) {
					val device = { id: String -> open("device/$id") }
					val job = { id: String -> open("job/$id") }

					composable("overview") {
						OverviewScreen(
							vm = vm,
							onDevice = device,
							onJob = job,
							onBoards = { openTab("boards") },
							onAlerts = { openTab("alerts") },
							onJobs = { openSection("jobs") },
							onEnroll = { openSection("enrollment") }
						)
					}
					composable("boards") {
						val enroll = { openSection("enrollment") }
						if (tablet) BoardsPane(vm, opened, job, enroll) else BoardsScreen(vm, device, enroll)
					}
					composable("alerts") { AlertsAdminScreen(vm, device) }
					composable("alerts-rules") { AlertsAdminScreen(vm, device, initialTab = "rules") }
					composable("automation") { AutomationAdminScreen(vm, job) }
					composable("automation-schedules") { AutomationAdminScreen(vm, job, initialTab = "schedules") }
					composable("more") { MoreScreen(vm, ::open) }
					composable("device/{id}") { entry ->
						val id = entry.arguments?.getString("id") ?: return@composable
						DeviceScreen(vm, id, initialTab = initialTab.takeIf { id == parts.getOrNull(1) }, onOpenJob = job)
					}
					composable("job/{id}") { entry ->
						JobDetailScreen(vm, entry.arguments?.getString("id") ?: return@composable, device)
					}
					composable("jobs") { if (tablet) JobsPane(vm, device) else JobsScreen(vm, job) }
					composable("schools") { SchoolsAdminScreen(vm) { open("school/$it") } }
					composable("school/{id}") { entry ->
						SchoolDetailScreen(vm, entry.arguments?.getString("id") ?: return@composable, device) { nav.popBackStack() }
					}
					composable("software") { SoftwareAdminScreen(vm, device) }
					composable("scripts") { ScriptsAdminScreen(vm, { open("script/$it") }, { open("script-new") }) }
					composable("script-new") { ScriptEditorScreen(vm, null) { nav.popBackStack() } }
					composable("script/{id}") { entry ->
						ScriptEditorScreen(vm, entry.arguments?.getString("id") ?: return@composable) { nav.popBackStack() }
					}
					composable("enrollment") { EnrollmentScreen(vm, device) }
					composable("settings") { SettingsScreen(vm) }
					composable("audit") { AuditScreen(vm, device, job) }
				}
			}
		}
	}
}

/** Boards with the opened one beside them; on a phone it is a page of its own instead. */
@Composable
private fun BoardsPane(vm: AppViewModel, initial: String?, onJob: (String) -> Unit, onEnroll: () -> Unit) {
	var open by rememberSaveable { mutableStateOf(initial) }
	SplitPane(
		"Tahtalar",
		open != null,
		onClose = { open = null },
		list = { narrow -> BoardsScreen(vm, { open = it }, onEnroll, narrow, open) }
	) {
		open?.let { key(it) { DeviceScreen(vm, it, onOpenJob = onJob) } }
	}
}

@Composable
private fun JobsPane(vm: AppViewModel, onDevice: (String) -> Unit) {
	var open by rememberSaveable { mutableStateOf<String?>(null) }
	SplitPane("Toplu işler", open != null, onClose = { open = null }, list = { JobsScreen(vm, { open = it }, open) }) {
		open?.let { key(it) { JobDetailScreen(vm, it, onDevice) } }
	}
}
