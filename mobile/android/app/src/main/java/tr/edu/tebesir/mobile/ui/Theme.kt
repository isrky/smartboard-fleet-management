package tr.edu.tebesir.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.sp

/**
 * Exact daisyUI palette from src/routes/layout.css, converted from OKLCH to sRGB by
 * mobile/scripts/theme.ts. Keep these values in sync with the web console.
 */
@Immutable
data class TebesirPalette(
	val base100: Color,
	val base200: Color,
	val base300: Color,
	val baseContent: Color,
	val primary: Color,
	val primaryContent: Color,
	val secondary: Color,
	val accent: Color,
	val neutral: Color,
	val info: Color,
	val success: Color,
	val warning: Color,
	val error: Color,
	val errorContent: Color
)

val LightPalette = TebesirPalette(
	base100 = Color(0xFFFAFCFC),
	base200 = Color(0xFFEFF5F4),
	base300 = Color(0xFFDDE5E4),
	baseContent = Color(0xFF142223),
	primary = Color(0xFF19604E),
	primaryContent = Color(0xFFF2FBF8),
	secondary = Color(0xFF516C84),
	accent = Color(0xFFEFCF59),
	neutral = Color(0xFF1B302B),
	info = Color(0xFF0C82BF),
	success = Color(0xFF26894C),
	warning = Color(0xFFEFA831),
	error = Color(0xFFCC3333),
	errorContent = Color(0xFFFFF6F5)
)

val DarkPalette = TebesirPalette(
	base100 = Color(0xFF16241F),
	base200 = Color(0xFF0E1A16),
	base300 = Color(0xFF07110D),
	baseContent = Color(0xFFE9E8DF),
	primary = Color(0xFF74CCA9),
	primaryContent = Color(0xFF081D16),
	secondary = Color(0xFF8BAFCF),
	accent = Color(0xFFF2D76C),
	neutral = Color(0xFF2A3934),
	info = Color(0xFF58B1EB),
	success = Color(0xFF5BCC80),
	warning = Color(0xFFFAC053),
	error = Color(0xFFFA7067),
	errorContent = Color(0xFF290B09)
)

val LocalTebesirPalette = staticCompositionLocalOf { LightPalette }

@Composable
fun tebesirColors(): TebesirPalette = LocalTebesirPalette.current

@Composable
fun TebesirTheme(
	darkTheme: Boolean = isSystemInDarkTheme(),
	content: @Composable () -> Unit
) {
	val palette = if (darkTheme) DarkPalette else LightPalette
	val scheme = if (darkTheme) {
		darkColorScheme(
			primary = palette.primary,
			onPrimary = palette.primaryContent,
			secondary = palette.secondary,
			onSecondary = palette.base100,
			tertiary = palette.accent,
			onTertiary = palette.baseContent,
			background = palette.base100,
			onBackground = palette.baseContent,
			surface = palette.base100,
			onSurface = palette.baseContent,
			surfaceVariant = palette.base200,
			surfaceContainerLowest = palette.base100,
			surfaceContainerLow = palette.base100,
			surfaceContainer = palette.base100,
			surfaceContainerHigh = palette.base100,
			surfaceContainerHighest = palette.base200,
			surfaceTint = palette.base100,
			onSurfaceVariant = palette.baseContent.copy(alpha = 0.72f),
			primaryContainer = palette.primary.copy(alpha = 0.12f),
			onPrimaryContainer = palette.primary,
			secondaryContainer = palette.primary.copy(alpha = 0.14f),
			onSecondaryContainer = palette.primary,
			outline = palette.base300,
			outlineVariant = palette.base300,
			error = palette.error,
			onError = palette.errorContent
		)
	} else {
		lightColorScheme(
			primary = palette.primary,
			onPrimary = palette.primaryContent,
			secondary = palette.secondary,
			onSecondary = palette.base100,
			tertiary = palette.accent,
			onTertiary = palette.baseContent,
			background = palette.base100,
			onBackground = palette.baseContent,
			surface = palette.base100,
			onSurface = palette.baseContent,
			surfaceVariant = palette.base200,
			surfaceContainerLowest = palette.base100,
			surfaceContainerLow = palette.base100,
			surfaceContainer = palette.base100,
			surfaceContainerHigh = palette.base100,
			surfaceContainerHighest = palette.base200,
			surfaceTint = palette.base100,
			onSurfaceVariant = palette.baseContent.copy(alpha = 0.72f),
			primaryContainer = palette.primary.copy(alpha = 0.12f),
			onPrimaryContainer = palette.primary,
			secondaryContainer = palette.primary.copy(alpha = 0.14f),
			onSecondaryContainer = palette.primary,
			outline = palette.base300,
			outlineVariant = palette.base300,
			error = palette.error,
			onError = palette.errorContent
		)
	}
	CompositionLocalProvider(LocalTebesirPalette provides palette) {
		MaterialTheme(colorScheme = scheme, typography = typography, content = content)
	}
}

/** Screens set their own sizes, so line height and letter spacing must follow the font, not a fixed style. */
private val typography = Typography().let {
	fun TextStyle.plain() = copy(lineHeight = TextUnit.Unspecified, letterSpacing = 0.sp)
	it.copy(
		bodyLarge = it.bodyLarge.plain(),
		bodyMedium = it.bodyMedium.plain(),
		labelLarge = it.labelLarge.plain(),
		labelMedium = it.labelMedium.plain()
	)
}

/** Status colours used across fleet cards, alerts and gauges. */
fun severityColor(tone: String, palette: TebesirPalette): Color = when (tone) {
	"critical" -> palette.error
	"warning" -> palette.warning
	"info" -> palette.info
	"success" -> palette.success
	"acknowledged" -> palette.secondary
	else -> palette.baseContent.copy(alpha = 0.6f)
}

/** Colour of a device group, stored by name so it follows the theme. */
fun groupColor(name: String?, palette: TebesirPalette): Color = when (name) {
	"primary" -> palette.primary
	"secondary" -> palette.secondary
	"accent" -> palette.accent
	"info" -> palette.info
	"success" -> palette.success
	"warning" -> palette.warning
	"error" -> palette.error
	else -> palette.neutral
}

/** Colour names a device group can have (`src/lib/components/schools/colors.ts`). */
val groupColors = listOf(
	"neutral" to "Koyu", "primary" to "Yeşil", "secondary" to "Mavi gri", "accent" to "Sarı",
	"info" to "Mavi", "success" to "Açık yeşil", "warning" to "Turuncu", "error" to "Kırmızı"
)
