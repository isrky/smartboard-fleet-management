package tr.edu.tebesir.mobile.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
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
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.text.KeyboardOptions

@Composable
fun FormDialog(
	title: String,
	onDismiss: () -> Unit,
	onSave: () -> Unit,
	saveLabel: String = "Kaydet",
	saving: Boolean = false,
	destructive: Boolean = false,
	content: @Composable ColumnScopeAlias.() -> Unit
) {
	val palette = tebesirColors()
	AlertDialog(
		onDismissRequest = { if (!saving) onDismiss() },
		title = { Text(title, style = MaterialTheme.typography.titleMedium) },
		text = {
			Column(
				Modifier
					.fillMaxWidth()
					.verticalScroll(rememberScrollState()),
				verticalArrangement = Arrangement.spacedBy(10.dp)
			) {
				@Suppress("UNCHECKED_CAST")
				(this as ColumnScopeAlias).content()
			}
		},
		confirmButton = {
			Button(
				onClick = onSave,
				enabled = !saving,
				colors = if (destructive)
					androidx.compose.material3.ButtonDefaults.buttonColors(containerColor = palette.error)
				else androidx.compose.material3.ButtonDefaults.buttonColors()
			) {
				if (saving) CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp)
				else Text(saveLabel)
			}
		},
		dismissButton = { TextButton(onClick = onDismiss, enabled = !saving) { Text("Vazgeç") } },
		containerColor = palette.base100,
		titleContentColor = palette.baseContent,
		textContentColor = palette.baseContent
	)
}

// `AlertDialog` text slot is a ColumnScope; this alias keeps FormDialog's receiver readable.
typealias ColumnScopeAlias = androidx.compose.foundation.layout.ColumnScope

@Composable
fun FormText(
	label: String,
	value: String,
	onChange: (String) -> Unit,
	placeholder: String = "",
	singleLine: Boolean = true,
	lines: Int = 3,
	password: Boolean = false,
	monospace: Boolean = false,
	keyboard: KeyboardType = KeyboardType.Text
) {
	OutlinedTextField(
		value = value,
		onValueChange = onChange,
		label = { Text(label) },
		placeholder = { if (placeholder.isNotBlank()) Text(placeholder) },
		modifier = Modifier.fillMaxWidth(),
		singleLine = singleLine,
		minLines = if (singleLine) 1 else lines,
		maxLines = if (singleLine) 1 else 12,
		visualTransformation = if (password) PasswordVisualTransformation() else VisualTransformation.None,
		keyboardOptions = KeyboardOptions(keyboardType = keyboard),
		textStyle = if (monospace) MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace)
		else MaterialTheme.typography.bodyMedium
	)
}

@Composable
fun FormNumber(
	label: String,
	value: String,
	onChange: (String) -> Unit,
	placeholder: String = ""
) {
	FormText(label, value, { onChange(it.filter { c -> c.isDigit() }) }, placeholder, keyboard = KeyboardType.Number)
}

@Composable
fun FormSwitch(label: String, checked: Boolean, onChange: (Boolean) -> Unit, hint: String? = null) {
	val palette = tebesirColors()
	Row(
		Modifier
			.fillMaxWidth()
			.clip(RoundedCornerShape(6.dp))
			.background(palette.base100)
			.border(1.dp, palette.base300, RoundedCornerShape(6.dp))
			.clickable { onChange(!checked) }
			.padding(horizontal = 10.dp, vertical = 8.dp),
		verticalAlignment = Alignment.CenterVertically
	) {
		Column(Modifier.weight(1f)) {
			Text(label, style = MaterialTheme.typography.bodyMedium)
			if (hint != null) {
				Text(hint, style = MaterialTheme.typography.labelSmall, color = palette.baseContent.copy(alpha = 0.55f))
			}
		}
		WebToggle(checked = checked, onChange = onChange)
	}
}

@Composable
fun FormChoice(
	label: String,
	options: List<Pair<String, String>>,
	selected: String,
	onSelect: (String) -> Unit
) {
	val palette = tebesirColors()
	var open by remember { mutableStateOf(false) }
	Column {
		Text(label, style = MaterialTheme.typography.labelMedium, color = palette.baseContent.copy(alpha = 0.7f))
		Spacer(Modifier.height(4.dp))
		Row(
			Modifier
				.fillMaxWidth()
				.clip(RoundedCornerShape(6.dp))
				.background(palette.base100)
				.border(1.dp, palette.base300, RoundedCornerShape(6.dp))
				.clickable { open = true }
				.padding(horizontal = 12.dp, vertical = 12.dp),
			verticalAlignment = Alignment.CenterVertically
		) {
			Text(
				options.firstOrNull { it.first == selected }?.second ?: "Seçin",
				modifier = Modifier.weight(1f),
				style = MaterialTheme.typography.bodyMedium,
				maxLines = 1,
				overflow = TextOverflow.Ellipsis
			)
			Text("▾", color = palette.primary)
			DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
				options.forEach { (value, text) ->
					DropdownMenuItem(
						text = { Text(text) },
						onClick = {
							onSelect(value)
							open = false
						},
						leadingIcon = {
							if (value == selected) Icon(Icons.Filled.Check, contentDescription = null, tint = palette.primary)
						}
					)
				}
			}
		}
	}
}

@Composable
fun FormMultiChoice(
	label: String,
	options: List<Pair<String, String>>,
	selected: List<String>,
	onToggle: (String) -> Unit
) {
	val palette = tebesirColors()
	Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
		Text(label, style = MaterialTheme.typography.labelMedium, color = palette.baseContent.copy(alpha = 0.7f))
		if (options.isEmpty()) {
			Text("Seçenek yok", style = MaterialTheme.typography.labelSmall, color = palette.baseContent.copy(alpha = 0.5f))
		}
		options.forEach { (value, text) ->
			Row(
				Modifier
					.fillMaxWidth()
					.clip(RoundedCornerShape(6.dp))
					.background(palette.base100)
					.border(1.dp, palette.base300, RoundedCornerShape(6.dp))
					.clickable { onToggle(value) }
					.padding(horizontal = 8.dp, vertical = 6.dp),
				verticalAlignment = Alignment.CenterVertically
			) {
				Checkbox(checked = selected.contains(value), onCheckedChange = { onToggle(value) })
				Spacer(Modifier.width(4.dp))
				Text(text, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
			}
		}
	}
}

@Composable
fun FormActionsRow(content: @Composable () -> Unit) {
	Row(
		Modifier.fillMaxWidth(),
		horizontalArrangement = Arrangement.spacedBy(8.dp),
		verticalAlignment = Alignment.CenterVertically
	) {
		content()
	}
}
