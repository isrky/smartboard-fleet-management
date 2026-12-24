package tr.edu.tebesir.mobile.ui

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.view.View
import android.view.ViewGroup
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCompositionContext
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.core.view.WindowCompat
import androidx.core.view.children
import tr.edu.tebesir.mobile.R

/**
 * Draws [content] over the whole app for as long as this is part of the composition.
 *
 * It is a second view in the app's own window. A dialog window is placed below the status bar but
 * measured as if it were not, so tall forms lose their buttons; and it handles the keyboard
 * differently on every Android version.
 */
@Composable
private fun Overlay(onBack: () -> Unit, content: @Composable () -> Unit) {
	val activity = LocalContext.current.activity() ?: return
	val focus = LocalFocusManager.current
	val parent = rememberCompositionContext()
	val current by rememberUpdatedState(content)
	val back by rememberUpdatedState(onBack)
	DisposableEffect(activity) {
		focus.clearFocus()
		val root = activity.findViewById<ViewGroup>(android.R.id.content)
		val layer = ComposeView(activity).apply {
			consumeWindowInsets = false
			setParentCompositionContext(parent)
			setContent {
				BackHandler { back() }
				current()
			}
		}
		root.addView(layer)
		root.exposeTopmost()
		onDispose {
			layer.disposeComposition()
			root.removeView(layer)
			root.exposeTopmost()
		}
	}
}

/** Screen readers must not find the page behind an overlay. */
private fun ViewGroup.exposeTopmost() {
	children.forEachIndexed { index, view ->
		view.importantForAccessibility =
			if (index == childCount - 1) View.IMPORTANT_FOR_ACCESSIBILITY_AUTO else View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
	}
}

/** Box in the middle of a dimmed page; [onDismiss] also answers a tap next to it when [dismissOutside]. */
@Composable
fun ModalOverlay(title: String, onDismiss: () -> Unit, dismissOutside: Boolean, content: @Composable () -> Unit) {
	val dismiss by rememberUpdatedState { if (dismissOutside) onDismiss() }
	Overlay(onDismiss) {
		Box(
			Modifier
				.fillMaxSize()
				.background(Color.Black.copy(alpha = 0.5f))
				.pointerInput(Unit) { detectTapGestures { dismiss() } }
				.safeDrawingPadding()
				.padding(12.dp)
				.semantics { paneTitle = title },
			contentAlignment = Alignment.Center
		) {
			// Taps between the fields must not reach the area around the box.
			Box(Modifier.pointerInput(Unit) { detectTapGestures {} }) { content() }
		}
	}
}

/** Covers the whole app; the session of the page below goes on. */
@Composable
fun Fullscreen(background: Color, onDismiss: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
	Overlay(onDismiss) {
		LightSystemIcons()
		// The empty pointerInput keeps touches away from the page below.
		Column(Modifier.fillMaxSize().background(background).pointerInput(Unit) {}.safeDrawingPadding(), content = content)
	}
}

/** White status-bar icons, for dark full-screen content. */
@Composable
private fun LightSystemIcons() {
	val window = LocalContext.current.activity()?.window ?: return
	DisposableEffect(window) {
		val bars = WindowCompat.getInsetsController(window, window.decorView)
		val status = bars.isAppearanceLightStatusBars
		val navigation = bars.isAppearanceLightNavigationBars
		bars.isAppearanceLightStatusBars = false
		bars.isAppearanceLightNavigationBars = false
		onDispose {
			bars.isAppearanceLightStatusBars = status
			bars.isAppearanceLightNavigationBars = navigation
		}
	}
}

private tailrec fun Context.activity(): Activity? = when (this) {
	is Activity -> this
	is ContextWrapper -> baseContext.activity()
	else -> null
}
