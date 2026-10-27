package tr.edu.tebesir.mobile.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

// daisyUI-shaped primitives used by the device page, remote desktop and terminal. They mirror the
// web console markup (bordered panels, flat 32dp buttons, underlined tabs, definition grids,
// radial gauges, soft alerts) instead of Material defaults.

data class WebTabItem(val id: String, val label: String, val icon: ImageVector, val count: Int? = null)

enum class WebTone { Normal, Primary, Ghost, Danger }

@Composable
fun WebPanel(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
	val p = tebesirColors()
	Column(
		modifier
			.fillMaxWidth()
			.clip(RoundedCornerShape(8.dp))
			.background(p.base100)
			.border(1.dp, p.base300, RoundedCornerShape(8.dp)),
		content = content
	)
}

@Composable
fun WebSection(
	title: String,
	modifier: Modifier = Modifier,
	trailing: (@Composable RowScope.() -> Unit)? = null,
	content: @Composable ColumnScope.() -> Unit
) {
	val p = tebesirColors()
	WebPanel(modifier) {
		Row(
			Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
			verticalAlignment = Alignment.CenterVertically
		) {
			Text(title, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = p.baseContent)
			Spacer(Modifier.weight(1f))
			trailing?.invoke(this)
		}
		HorizontalDivider(color = p.base300)
		content()
	}
}

@Composable
fun WebTabBar(items: List<WebTabItem>, selected: String, onSelect: (String) -> Unit) {
	val p = tebesirColors()
	val state = rememberLazyListState()
	LaunchedEffect(selected, items.size) {
		val index = items.indexOfFirst { it.id == selected }
		if (index >= 0) state.animateScrollToItem(index)
	}
	Column(Modifier.fillMaxWidth()) {
		LazyRow(state = state) {
			items(items) { item ->
				val active = selected == item.id
				Column(Modifier.clickable { onSelect(item.id) }) {
					Row(
						Modifier.padding(horizontal = 12.dp, vertical = 9.dp),
						verticalAlignment = Alignment.CenterVertically,
						horizontalArrangement = Arrangement.spacedBy(6.dp)
					) {
						Icon(item.icon, contentDescription = null, tint = if (active) p.baseContent else p.baseContent.copy(alpha = 0.6f), modifier = Modifier.size(16.dp))
						Text(
							item.label,
							fontSize = 14.sp,
							fontWeight = FontWeight.Medium,
							color = if (active) p.baseContent else p.baseContent.copy(alpha = 0.6f),
							maxLines = 1
						)
						item.count?.let { count ->
							WebBadge(count.toString(), mono = true)
						}
					}
					Box(Modifier.fillMaxWidth().height(2.dp).background(if (active) p.primary else Color.Transparent))
				}
			}
		}
		HorizontalDivider(color = p.base300)
	}
}

data class WebStatusCell(
	val label: String,
	val value: String,
	val mono: Boolean = false,
	val large: Boolean = false,
	val tint: Color? = null,
	val dot: Boolean = false,
	val detail: String? = null
)

@Composable
fun WebStatusStrip(cells: List<WebStatusCell>) {
	val p = tebesirColors()
	Column(Modifier.fillMaxWidth().border(1.dp, p.base300)) {
		cells.chunked(2).forEachIndexed { rowIndex, row ->
			Row(Modifier.fillMaxWidth()) {
				row.forEachIndexed { index, cell ->
					Column(Modifier.weight(1f).padding(horizontal = 12.dp, vertical = 8.dp)) {
						Text(cell.label, fontSize = 12.sp, color = p.baseContent.copy(alpha = 0.7f))
						Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
							if (cell.dot) {
								Box(Modifier.size(8.dp).background(cell.tint ?: p.success, CircleShape))
							}
							Text(
								cell.value,
								fontSize = if (cell.large) 18.sp else if (cell.mono) 14.sp else 16.sp,
								fontWeight = if (cell.large) FontWeight.SemiBold else FontWeight.Normal,
								fontFamily = if (cell.mono || cell.large) FontFamily.Monospace else FontFamily.Default,
								color = cell.tint ?: p.baseContent,
								maxLines = 1,
								overflow = TextOverflow.Ellipsis
							)
						}
						cell.detail?.let { detail ->
							Text(
								detail,
								fontSize = 11.sp,
								color = p.baseContent.copy(alpha = 0.6f),
								maxLines = 2,
								overflow = TextOverflow.Ellipsis
							)
						}
					}
					if (index == 0) Box(Modifier.width(1.dp).height(56.dp).background(p.base300))
				}
				if (row.size == 1) Spacer(Modifier.weight(1f))
			}
			if (rowIndex < cells.chunked(2).lastIndex) HorizontalDivider(color = p.base300)
		}
	}
}

@Composable
fun WebButton(
	label: String,
	icon: ImageVector? = null,
	tone: WebTone = WebTone.Normal,
	enabled: Boolean = true,
	modifier: Modifier = Modifier,
	contentCentered: Boolean = false,
	onClick: () -> Unit
) {
	val p = tebesirColors()
	val fg = when (tone) {
		WebTone.Primary -> p.primaryContent
		WebTone.Danger -> p.error
		else -> p.baseContent
	}
	val bg = when (tone) {
		WebTone.Primary -> p.primary
		WebTone.Ghost -> Color.Transparent
		WebTone.Danger -> p.error.copy(alpha = 0.12f)
		else -> p.base200
	}
	val shape = RoundedCornerShape(6.dp)
	Row(
		modifier
			.height(32.dp)
			.clip(shape)
			.background(bg)
			.then(if (tone == WebTone.Normal || tone == WebTone.Ghost) Modifier.border(1.dp, p.base300, shape) else Modifier)
			.clickable(enabled = enabled, onClick = onClick)
			.padding(horizontal = 10.dp),
		verticalAlignment = Alignment.CenterVertically,
		horizontalArrangement = if (contentCentered) Arrangement.Center else Arrangement.spacedBy(6.dp)
	) {
		icon?.let { Icon(it, contentDescription = null, tint = fg.copy(alpha = if (enabled) 1f else 0.55f), modifier = Modifier.size(14.dp)) }
		Text(
			label,
			fontSize = 13.sp,
			fontWeight = FontWeight.Medium,
			color = fg.copy(alpha = if (enabled) 1f else 0.55f),
			maxLines = 1,
			softWrap = false
		)
	}
}

@Composable
fun WebToggle(label: String = "", checked: Boolean, enabled: Boolean = true, onChange: (Boolean) -> Unit) {
	val p = tebesirColors()
	Row(
		Modifier.clickable(enabled = enabled) { onChange(!checked) },
		verticalAlignment = Alignment.CenterVertically,
		horizontalArrangement = Arrangement.spacedBy(8.dp)
	) {
		Box(
			Modifier
				.width(36.dp)
				.height(20.dp)
				.clip(CircleShape)
				.background(if (checked) p.primary else p.base300)
				.padding(2.dp)
		) {
			Box(
				Modifier
					.size(16.dp)
					.align(if (checked) Alignment.CenterEnd else Alignment.CenterStart)
					.background(if (checked) p.primaryContent else p.base100, CircleShape)
			)
		}
		if (label.isNotBlank()) {
			Text(label, fontSize = 13.sp, color = p.baseContent.copy(alpha = if (enabled) 1f else 0.55f), maxLines = 1)
		}
	}
}

@Composable
fun WebSelect(options: List<Pair<String, String>>, value: String, onSelect: (String) -> Unit, modifier: Modifier = Modifier) {
	val p = tebesirColors()
	var expanded by remember { mutableStateOf(false) }
	val current = options.firstOrNull { it.first == value }?.second ?: ""
	Box(modifier) {
		Row(
			Modifier
				.height(32.dp)
				.clip(RoundedCornerShape(6.dp))
				.background(p.base100)
				.border(1.dp, p.base300, RoundedCornerShape(6.dp))
				.clickable { expanded = true }
				.padding(horizontal = 10.dp),
			verticalAlignment = Alignment.CenterVertically,
			horizontalArrangement = Arrangement.spacedBy(8.dp)
		) {
			Text(current, fontSize = 13.sp, color = p.baseContent, maxLines = 1)
			Icon(Icons.Filled.KeyboardArrowDown, contentDescription = null, tint = p.baseContent.copy(alpha = 0.6f), modifier = Modifier.size(16.dp))
		}
		DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
			options.forEach { (id, label) ->
				DropdownMenuItem(
					text = { Text(label, fontSize = 13.sp) },
					trailingIcon = { if (id == value) Icon(Icons.Filled.Check, contentDescription = null, modifier = Modifier.size(16.dp)) },
					onClick = {
						expanded = false
						onSelect(id)
					}
				)
			}
		}
	}
}

@Composable
fun WebLabeledSelect(
	label: String,
	options: List<Pair<String, String>>,
	value: String,
	onSelect: (String) -> Unit,
	modifier: Modifier = Modifier
) {
	val p = tebesirColors()
	Column(modifier) {
		Text(label, fontSize = 11.sp, color = p.baseContent.copy(alpha = 0.7f), maxLines = 1)
		Spacer(Modifier.height(3.dp))
		WebSelect(options, value, onSelect, Modifier.fillMaxWidth())
	}
}

@Composable
fun WebSearchField(
	value: String,
	placeholder: String,
	onValueChange: (String) -> Unit,
	modifier: Modifier = Modifier,
	onSearch: (() -> Unit)? = null
) {
	val p = tebesirColors()
	Row(
		modifier
			.height(32.dp)
			.clip(RoundedCornerShape(6.dp))
			.background(p.base100)
			.border(1.dp, p.base300, RoundedCornerShape(6.dp))
			.padding(horizontal = 10.dp),
		verticalAlignment = Alignment.CenterVertically,
		horizontalArrangement = Arrangement.spacedBy(8.dp)
	) {
		Icon(Icons.Filled.Search, contentDescription = null, tint = p.baseContent.copy(alpha = 0.5f), modifier = Modifier.size(16.dp))
		Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
			if (value.isEmpty()) {
				Text(placeholder, fontSize = 13.sp, color = p.baseContent.copy(alpha = 0.45f), maxLines = 1, overflow = TextOverflow.Ellipsis)
			}
			BasicTextField(
				value = value,
				onValueChange = onValueChange,
				singleLine = true,
				textStyle = TextStyle(fontSize = 13.sp, color = p.baseContent),
				cursorBrush = SolidColor(p.primary),
				keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
				keyboardActions = KeyboardActions(onSearch = { onSearch?.invoke() }),
				modifier = Modifier.fillMaxWidth()
			)
		}
	}
}

data class WebColumn(val label: String, val weight: Float = 1f, val alignEnd: Boolean = false)

@Composable
fun WebTableHeader(columns: List<WebColumn>) {
	val p = tebesirColors()
	Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp)) {
		columns.forEach { column ->
			Box(
				Modifier.weight(column.weight),
				contentAlignment = if (column.alignEnd) Alignment.CenterEnd else Alignment.CenterStart
			) {
				Text(
					column.label,
					fontSize = 11.sp,
					color = p.baseContent.copy(alpha = 0.65f),
					maxLines = 1,
					overflow = TextOverflow.Ellipsis
				)
			}
		}
	}
}

@Composable
fun WebPageHeader(
	title: String,
	subtitle: String? = null,
	modifier: Modifier = Modifier,
	actions: (@Composable RowScope.() -> Unit)? = null
) {
	val p = tebesirColors()
	Row(modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
		Column(Modifier.weight(1f)) {
			Text(title, fontSize = 20.sp, fontWeight = FontWeight.SemiBold, color = p.baseContent, maxLines = 1, overflow = TextOverflow.Ellipsis)
			if (!subtitle.isNullOrBlank()) {
				Text(subtitle, fontSize = 13.sp, color = p.baseContent.copy(alpha = 0.7f), maxLines = 2, overflow = TextOverflow.Ellipsis)
			}
		}
		actions?.let {
			Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
				it.invoke(this)
			}
		}
	}
}

@Composable
fun WebAlert(text: String, tone: Color, icon: ImageVector? = null) {
	val p = tebesirColors()
	Row(
		Modifier
			.fillMaxWidth()
			.clip(RoundedCornerShape(8.dp))
			.background(tone.copy(alpha = 0.12f))
			.padding(10.dp),
		verticalAlignment = Alignment.Top,
		horizontalArrangement = Arrangement.spacedBy(8.dp)
	) {
		icon?.let { Icon(it, contentDescription = null, tint = tone, modifier = Modifier.size(16.dp)) }
		Text(text, fontSize = 13.sp, color = p.baseContent)
	}
}

@Composable
fun WebNotice(text: String) {
	val p = tebesirColors()
	Text(text, fontSize = 12.sp, color = p.baseContent.copy(alpha = 0.7f))
}

@Composable
fun WebBadge(text: String, tone: Color? = null, icon: ImageVector? = null, mono: Boolean = false) {
	val p = tebesirColors()
	val color = tone ?: p.baseContent.copy(alpha = 0.7f)
	Row(
		Modifier
			.clip(CircleShape)
			.background(color.copy(alpha = 0.12f))
			.padding(horizontal = 6.dp, vertical = 2.dp),
		verticalAlignment = Alignment.CenterVertically,
		horizontalArrangement = Arrangement.spacedBy(4.dp)
	) {
		icon?.let { Icon(it, contentDescription = null, tint = color, modifier = Modifier.size(11.dp)) }
		Text(text, fontSize = 11.sp, fontWeight = FontWeight.Medium, fontFamily = if (mono) FontFamily.Monospace else FontFamily.Default, color = color)
	}
}

@Composable
fun WebGauge(
	label: String,
	value: Double?,
	unit: String = "%",
	maximum: Double = 100.0,
	detail: String? = null,
	high: Boolean = false
) {
	val p = tebesirColors()
	val color = if (high) p.error else p.baseContent
	val pct = if (value == null) 0f else ((value / maximum).coerceIn(0.0, 1.0)).toFloat()
	Row(
		Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
		verticalAlignment = Alignment.CenterVertically,
		horizontalArrangement = Arrangement.spacedBy(10.dp)
	) {
		Box(Modifier.size(52.dp), contentAlignment = Alignment.Center) {
			Canvas(Modifier.size(52.dp)) {
				val stroke = 4.dp.toPx()
				drawArc(
					color = p.base300,
					startAngle = -90f,
					sweepAngle = 360f,
					useCenter = false,
					topLeft = Offset(stroke / 2, stroke / 2),
					size = Size(size.width - stroke, size.height - stroke),
					style = Stroke(width = stroke, cap = StrokeCap.Round)
				)
				drawArc(
					color = color,
					startAngle = -90f,
					sweepAngle = 360f * pct,
					useCenter = false,
					topLeft = Offset(stroke / 2, stroke / 2),
					size = Size(size.width - stroke, size.height - stroke),
					style = Stroke(width = stroke, cap = StrokeCap.Round)
				)
			}
			Text(
				if (value == null) "—" else "${value.toInt()}${if (unit == "%") "%" else "°"}",
				fontSize = 10.sp,
				fontFamily = FontFamily.Monospace,
				color = color
			)
		}
		Column(Modifier.weight(1f)) {
			Text(label, fontSize = 12.sp, color = p.baseContent.copy(alpha = 0.7f))
			Text(
				if (value == null) "—" else "%.1f%s".format(value, unit),
				fontSize = 14.sp,
				fontFamily = FontFamily.Monospace,
				fontWeight = if (high) FontWeight.SemiBold else FontWeight.Normal,
				color = color
			)
			if (high) {
				Text("Yüksek", fontSize = 11.sp, fontWeight = FontWeight.Medium, color = p.error)
			} else if (detail != null) {
				Text(detail, fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = p.baseContent.copy(alpha = 0.6f), maxLines = 1, overflow = TextOverflow.Ellipsis)
			}
		}
	}
}

@Composable
fun WebKVRow(label: String, value: String, mono: Boolean = false) {
	val p = tebesirColors()
	Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp), verticalAlignment = Alignment.Top) {
		Text(label, fontSize = 13.sp, color = p.baseContent.copy(alpha = 0.7f), modifier = Modifier.width(112.dp))
		Text(
			value,
			fontSize = if (mono) 12.sp else 13.sp,
			fontFamily = if (mono) FontFamily.Monospace else FontFamily.Default,
			color = p.baseContent,
			modifier = Modifier.weight(1f)
		)
	}
}

@Composable
fun WebEmpty(text: String) {
	val p = tebesirColors()
	Text(
		text,
		fontSize = 13.sp,
		color = p.baseContent.copy(alpha = 0.7f),
		modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 24.dp)
	)
}
