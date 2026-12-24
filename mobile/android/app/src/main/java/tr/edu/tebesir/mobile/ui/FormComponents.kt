package tr.edu.tebesir.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Error
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TimePicker
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneOffset
import java.util.Locale
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import tr.edu.tebesir.mobile.AppViewModel

/** Lets dialogs show the error of a failed save themselves; the page behind them cannot. */
val LocalAppViewModel = staticCompositionLocalOf<AppViewModel> { error("AppViewModel is not provided") }

/**
 * Dialog shell styled like the web `modal-box`: header, scrolling body, action footer. It stays open
 * when saving fails, so what was typed is not lost.
 */
@Composable
fun FormDialog(
	title: String,
	onDismiss: () -> Unit,
	onSave: (() -> Unit)? = null,
	subtitle: String? = null,
	saveLabel: String = "Kaydet",
	saveEnabled: Boolean = true,
	cancelLabel: String = "Vazgeç",
	destructive: Boolean = false,
	content: @Composable ColumnScope.() -> Unit
) {
	val vm = LocalAppViewModel.current
	val p = tebesirColors()
	DisposableEffect(Unit) {
		vm.clearError()
		vm.openDialogs++
		onDispose {
			vm.openDialogs--
			vm.clearError()
		}
	}
	// A tap next to the dialog must not throw away a half-filled form.
	ModalOverlay(title, onDismiss = { if (!vm.busy) onDismiss() }, dismissOutside = onSave == null) {
		Column(
			Modifier
				.widthIn(max = 560.dp)
				.fillMaxWidth()
				.clip(RoundedCornerShape(8.dp))
				.background(p.base100)
				.border(1.dp, p.base300, RoundedCornerShape(8.dp))
		) {
			Row(
				Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
				horizontalArrangement = Arrangement.spacedBy(8.dp),
				verticalAlignment = Alignment.CenterVertically
			) {
				Column(Modifier.weight(1f)) {
					Text(title, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = p.baseContent)
					subtitle?.let { Text(it, fontSize = 12.sp, color = p.baseContent.copy(alpha = 0.7f)) }
				}
				WebButton(cancelLabel, tone = WebTone.Ghost, enabled = !vm.busy, onClick = onDismiss)
			}
			HorizontalDivider(color = p.base300)
			Column(
				Modifier
					.weight(1f, fill = false)
					.verticalScroll(rememberScrollState())
					.padding(12.dp),
				verticalArrangement = Arrangement.spacedBy(12.dp)
			) {
				vm.error?.let { WebAlert(it, p.error, Icons.Filled.Error) }
				content()
			}
			if (onSave != null) {
				HorizontalDivider(color = p.base300)
				Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), horizontalArrangement = Arrangement.End) {
					WebButton(
						if (vm.busy) "Bekleyin…" else saveLabel,
						tone = if (destructive) WebTone.Danger else WebTone.Primary,
						enabled = saveEnabled && !vm.busy,
						onClick = onSave
					)
				}
			}
		}
	}
}

/** "Are you sure?" for the record in [item]; nothing is shown while it is null. */
@Composable
fun <T : Any> ConfirmDialog(
	item: T?,
	title: (T) -> String,
	message: (T) -> String,
	confirmLabel: String = "Sil",
	destructive: Boolean = true,
	onDismiss: () -> Unit,
	onConfirm: (T) -> Unit
) {
	if (item == null) return
	val p = tebesirColors()
	AlertDialog(
		onDismissRequest = onDismiss,
		title = { Text(title(item), fontSize = 16.sp, fontWeight = FontWeight.SemiBold) },
		text = { Text(message(item), fontSize = 13.sp) },
		confirmButton = {
			WebButton(confirmLabel, tone = if (destructive) WebTone.Danger else WebTone.Primary) {
				onDismiss()
				onConfirm(item)
			}
		},
		dismissButton = { WebButton("Vazgeç", tone = WebTone.Ghost, onClick = onDismiss) },
		shape = RoundedCornerShape(8.dp),
		containerColor = p.base100,
		titleContentColor = p.baseContent,
		textContentColor = p.baseContent
	)
}

@Composable
fun WebField(label: String, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
	val p = tebesirColors()
	Column(modifier, verticalArrangement = Arrangement.spacedBy(3.dp)) {
		Text(label, fontSize = 12.sp, color = p.baseContent.copy(alpha = 0.7f))
		content()
	}
}

/** Text input with its label. [lines] above 1 makes it a growing text area. */
@Composable
fun FormText(
	label: String,
	value: String,
	onChange: (String) -> Unit,
	modifier: Modifier = Modifier.fillMaxWidth(),
	placeholder: String = "",
	lines: Int = 1,
	password: Boolean = false,
	mono: Boolean = false,
	keyboard: KeyboardType = KeyboardType.Text,
	imeAction: ImeAction = ImeAction.Default,
	onDone: (() -> Unit)? = null
) {
	val p = tebesirColors()
	val style = TextStyle(
		fontSize = 14.sp,
		fontFamily = if (mono) FontFamily.Monospace else FontFamily.Default,
		color = p.baseContent
	)
	// Names and codes must arrive as typed; only prose may be capitalised or corrected.
	val prose = !mono && !password && keyboard == KeyboardType.Text
	WebField(label, modifier) {
		BasicTextField(
			value = value,
			onValueChange = onChange,
			singleLine = lines == 1,
			minLines = lines,
			maxLines = if (lines == 1) 1 else 16,
			textStyle = style,
			cursorBrush = SolidColor(p.primary),
			visualTransformation = if (password) PasswordVisualTransformation() else VisualTransformation.None,
			keyboardOptions = KeyboardOptions(
				capitalization = if (prose) KeyboardCapitalization.Sentences else KeyboardCapitalization.None,
				autoCorrectEnabled = prose,
				keyboardType = if (password) KeyboardType.Password else keyboard,
				imeAction = imeAction
			),
			keyboardActions = KeyboardActions(onDone = onDone?.let { { it() } }),
			modifier = Modifier.fillMaxWidth().semantics { contentDescription = label },
			decorationBox = { field ->
				Box(
					Modifier
						.heightIn(min = 32.dp)
						.clip(RoundedCornerShape(6.dp))
						.background(p.base100)
						.border(1.dp, p.base300, RoundedCornerShape(6.dp))
						.padding(horizontal = 10.dp, vertical = 6.dp),
					contentAlignment = if (lines == 1) Alignment.CenterStart else Alignment.TopStart
				) {
					if (value.isEmpty()) Text(placeholder, style = style, color = p.baseContent.copy(alpha = 0.45f))
					field()
				}
			}
		)
	}
}

@Composable
fun FormNumber(label: String, value: String, onChange: (String) -> Unit, modifier: Modifier = Modifier.fillMaxWidth(), decimal: Boolean = false) {
	FormText(
		label,
		value,
		{ text -> onChange(text.filter { it.isDigit() || (decimal && it in ",.") || it == '-' }) },
		modifier,
		mono = true,
		keyboard = if (decimal) KeyboardType.Decimal else KeyboardType.Number
	)
}

@Composable
fun FormSlider(label: String, value: Float, onChange: (Float) -> Unit) {
	val p = tebesirColors()
	WebField("$label: %${value.roundToInt()}") {
		Slider(
			value = value,
			onValueChange = { onChange((it / 5).roundToInt() * 5f) },
			valueRange = 0f..100f,
			colors = SliderDefaults.colors(thumbColor = p.primary, activeTrackColor = p.primary, inactiveTrackColor = p.base300),
			modifier = Modifier.semantics { contentDescription = label }
		)
	}
}

/** Toggles for picking several records. */
@Composable
fun FormMultiChoice(options: List<Pair<String, String>>, selected: Collection<String>, onToggle: (String) -> Unit) {
	options.forEach { (id, name) ->
		WebToggle(name, id in selected, modifier = Modifier.fillMaxWidth()) { onToggle(id) }
	}
}

fun <T> Collection<T>.toggled(item: T): List<T> = if (item in this) this - item else this + item

@Composable
private fun PickerButton(text: String, icon: ImageVector, name: String, set: Boolean, onClick: () -> Unit) {
	val p = tebesirColors()
	Row(
		Modifier
			.heightIn(min = 32.dp)
			.clip(RoundedCornerShape(6.dp))
			.background(p.base100)
			.border(1.dp, p.base300, RoundedCornerShape(6.dp))
			.clickable(role = Role.Button, onClick = onClick)
			.semantics { contentDescription = name }
			.padding(horizontal = 10.dp),
		verticalAlignment = Alignment.CenterVertically,
		horizontalArrangement = Arrangement.spacedBy(6.dp)
	) {
		Icon(icon, contentDescription = null, tint = p.baseContent.copy(alpha = 0.7f), modifier = Modifier.size(14.dp))
		Text(text, fontSize = 13.sp, color = p.baseContent.copy(alpha = if (set) 1f else 0.7f))
	}
}

/** Calendar day, kept as the server writes it ("2026-12-24"). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun WebDayField(name: String, value: String, clearable: Boolean = true, onChange: (String) -> Unit) {
	var open by remember { mutableStateOf(false) }
	val day = runCatching { LocalDate.parse(value) }.getOrNull()
	Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
		PickerButton(day?.let(::dayText) ?: "Tarih seçin", Icons.Filled.CalendarMonth, name, day != null) { open = true }
		if (clearable && day != null) WebIconButton(Icons.Filled.Close, "$name: temizle") { onChange("") }
	}
	if (open) {
		val state = rememberDatePickerState((day ?: LocalDate.now()).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli())
		DatePickerDialog(
			onDismissRequest = { open = false },
			confirmButton = {
				WebButton("Tamam", tone = WebTone.Primary) {
					state.selectedDateMillis?.let { onChange(Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate().toString()) }
					open = false
				}
			},
			dismissButton = { WebButton("Vazgeç", tone = WebTone.Ghost) { open = false } }
		) { DatePicker(state) }
	}
}

/** Time of day, kept as the server writes it ("07:45"). [initial] is offered for an empty field. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun WebTimeField(name: String, value: String, clearable: Boolean = false, initial: String = "08:00", onChange: (String) -> Unit) {
	var open by remember { mutableStateOf(false) }
	val time = runCatching { LocalTime.parse(value) }.getOrNull()
	Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
		PickerButton(if (time == null) "Yok" else value, Icons.Filled.Schedule, name, time != null) { open = true }
		if (clearable && time != null) WebIconButton(Icons.Filled.Close, "$name: temizle") { onChange("") }
	}
	if (open) {
		val start = time ?: LocalTime.parse(initial)
		val state = rememberTimePickerState(start.hour, start.minute, is24Hour = true)
		val p = tebesirColors()
		AlertDialog(
			onDismissRequest = { open = false },
			title = { Text(name, fontSize = 16.sp, fontWeight = FontWeight.SemiBold) },
			text = { Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { TimePicker(state) } },
			confirmButton = {
				WebButton("Tamam", tone = WebTone.Primary) {
					onChange("%02d:%02d".format(Locale.ROOT, state.hour, state.minute))
					open = false
				}
			},
			dismissButton = { WebButton("Vazgeç", tone = WebTone.Ghost) { open = false } },
			containerColor = p.base100,
			titleContentColor = p.baseContent
		)
	}
}
