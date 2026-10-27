package tr.edu.tebesir.mobile.ui

import androidx.compose.runtime.Composable
import tr.edu.tebesir.mobile.AppViewModel

/**
 * The alerts page is rendered by [AlertsAdminScreen], which also owns the rules and
 * notification-channel tabs. Kept as a small entry point for older call sites.
 */
@Composable
fun AlertsScreen(vm: AppViewModel, onDevice: (String) -> Unit) {
	AlertsAdminScreen(vm, onDevice)
}
