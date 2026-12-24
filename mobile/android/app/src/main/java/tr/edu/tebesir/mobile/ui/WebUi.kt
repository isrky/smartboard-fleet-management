package tr.edu.tebesir.mobile.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.FlowRowScope
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.CheckBox
import androidx.compose.material.icons.filled.CheckBoxOutlineBlank
import androidx.compose.material.icons.filled.ChevronLeft
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.LifecycleStartEffect
import kotlin.math.min
import kotlin.math.roundToInt
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import tr.edu.tebesir.mobile.AppViewModel
import tr.edu.tebesir.mobile.LiveScreen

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
				Column(Modifier.width(IntrinsicSize.Max).selectable(active, role = Role.Tab) { onSelect(item.id) }) {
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
	// Two columns on a phone, all in one row when the labels fit.
	val columns = { width: Dp -> if (width < 480.dp) 2 else if (width / cells.size >= 138.dp) cells.size else 3 }
	val minHeight = if (LocalTablet.current) 60.dp else 72.dp
	EqualGrid(columns, Modifier.clipToBounds().border(1.dp, p.base300)) {
		cells.forEach { cell ->
			Column(Modifier.cellBorder(p.base300).heightIn(min = minHeight).padding(horizontal = 12.dp, vertical = 8.dp)) {
				Text(cell.label, fontSize = 12.sp, color = p.baseContent.copy(alpha = 0.7f), maxLines = 1, overflow = TextOverflow.Ellipsis)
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
			.heightIn(min = 32.dp)
			.clip(shape)
			.background(bg)
			.then(if (tone == WebTone.Normal || tone == WebTone.Ghost) Modifier.border(1.dp, p.base300, shape) else Modifier)
			.clickable(enabled = enabled, role = Role.Button, onClick = onClick)
			.padding(horizontal = 10.dp),
		verticalAlignment = Alignment.CenterVertically,
		horizontalArrangement = Arrangement.spacedBy(6.dp, if (contentCentered) Alignment.CenterHorizontally else Alignment.Start)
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

/** [name] is the spoken name when there is no visible [label]. */
@Composable
fun WebToggle(
	label: String = "",
	checked: Boolean,
	enabled: Boolean = true,
	name: String = label,
	modifier: Modifier = Modifier,
	onChange: (Boolean) -> Unit
) {
	val p = tebesirColors()
	Row(
		modifier
			.toggleable(value = checked, enabled = enabled, role = Role.Switch, onValueChange = onChange)
			.then(if (label.isBlank()) Modifier.semantics { contentDescription = name } else Modifier)
			.alpha(if (enabled) 1f else 0.55f)
			.padding(vertical = 4.dp),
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
		if (label.isNotBlank()) Text(label, fontSize = 13.sp, color = p.baseContent)
	}
}

/** Fills the width it is given; pass a [modifier] with a width inside a `FlowRow`. */
@Composable
fun WebSelect(
	options: List<Pair<String, String>>,
	value: String,
	onSelect: (String) -> Unit,
	modifier: Modifier = Modifier,
	name: String = ""
) {
	val p = tebesirColors()
	var expanded by remember { mutableStateOf(false) }
	val current = options.firstOrNull { it.first == value }?.second ?: ""
	Box(modifier) {
		Row(
			Modifier
				.fillMaxWidth()
				.heightIn(min = 32.dp)
				.clip(RoundedCornerShape(6.dp))
				.background(p.base100)
				.border(1.dp, p.base300, RoundedCornerShape(6.dp))
				.clickable(role = Role.DropdownList, onClickLabel = name.ifBlank { null }) { expanded = true }
				.padding(horizontal = 10.dp),
			verticalAlignment = Alignment.CenterVertically,
			horizontalArrangement = Arrangement.spacedBy(8.dp)
		) {
			Text(current, fontSize = 13.sp, color = p.baseContent, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
			Icon(Icons.Filled.KeyboardArrowDown, contentDescription = null, tint = p.baseContent.copy(alpha = 0.6f), modifier = Modifier.size(16.dp))
		}
		DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
			options.forEach { (id, label) ->
				DropdownMenuItem(
					text = { Text(label, fontSize = 13.sp) },
					trailingIcon = { if (id == value) Icon(Icons.Filled.Check, contentDescription = "Seçili", modifier = Modifier.size(16.dp)) },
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
		WebSelect(options, value, onSelect, name = label)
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
			.heightIn(min = 32.dp)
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
fun WebNotice(text: String, modifier: Modifier = Modifier) {
	val p = tebesirColors()
	Text(text, fontSize = 12.sp, color = p.baseContent.copy(alpha = 0.7f), modifier = modifier)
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
				if (value == null) "—" else metricText(value.roundToInt().toDouble(), if (unit == "%") "%" else "°"),
				fontSize = 10.sp,
				fontFamily = FontFamily.Monospace,
				color = color
			)
		}
		Column(Modifier.weight(1f)) {
			Text(label, fontSize = 12.sp, color = p.baseContent.copy(alpha = 0.7f))
			Text(
				if (value == null) "—" else metricText(value, unit),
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

/** Turkish writes the percent sign first (%35,1); other units trail the value. */
fun metricText(value: Double, unit: String): String {
	val rounded = (value * 10).roundToInt() / 10.0
	val number = if (rounded == rounded.toInt().toDouble()) rounded.toInt().toString()
	else rounded.toString().replace('.', ',')
	return if (unit == "%") "%$number" else "$number$unit"
}

@Composable
fun WebKVRows(rows: List<Triple<String, String, Boolean>>) {
	val p = tebesirColors()
	EqualGrid({ if (it >= 560.dp) 2 else 1 }, Modifier.clipToBounds()) {
		rows.forEach { (label, value, mono) ->
			Box(Modifier.cellBorder(p.base300, end = false)) { WebKVRow(label, value, mono) }
		}
	}
}

/** One bordered table row; the whole row reacts to a tap when [onClick] is given. [selected] marks the record open beside the list. */
@Composable
fun WebTableRow(onClick: (() -> Unit)? = null, selected: Boolean = false, content: @Composable RowScope.() -> Unit) {
	val p = tebesirColors()
	Column(
		(if (selected) Modifier.background(p.base200).semantics { this.selected = true } else Modifier)
			.then(if (onClick == null) Modifier else Modifier.clickable(onClick = onClick))
	) {
		Row(
			Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
			horizontalArrangement = Arrangement.spacedBy(10.dp),
			content = content
		)
		HorizontalDivider(color = p.base300)
	}
}

/** Title with muted lines below it, the usual left side of a table row. */
@Composable
fun RowScope.WebRowText(title: String, vararg lines: String?, mono: Boolean = false, titleLines: Int = 1) {
	val p = tebesirColors()
	Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
		Text(
			title,
			fontSize = 13.sp,
			fontWeight = FontWeight.Medium,
			fontFamily = if (mono) FontFamily.Monospace else FontFamily.Default,
			color = p.baseContent,
			maxLines = titleLines,
			overflow = TextOverflow.Ellipsis
		)
		lines.filterNot { it.isNullOrBlank() }.forEach {
			Text(it.orEmpty(), fontSize = 11.sp, color = p.baseContent.copy(alpha = 0.65f), maxLines = 3, overflow = TextOverflow.Ellipsis)
		}
	}
}

@Composable
fun WebMuted(text: String, mono: Boolean = false, tint: Color? = null) {
	val p = tebesirColors()
	Text(
		text,
		fontSize = 11.sp,
		fontFamily = if (mono) FontFamily.Monospace else FontFamily.Default,
		color = tint ?: p.baseContent.copy(alpha = 0.65f)
	)
}

@Composable
fun WebIconButton(
	icon: ImageVector,
	label: String,
	tone: WebTone = WebTone.Ghost,
	enabled: Boolean = true,
	onClick: () -> Unit
) {
	val p = tebesirColors()
	val shape = RoundedCornerShape(6.dp)
	val fg = when (tone) {
		WebTone.Primary -> p.primaryContent
		WebTone.Danger -> p.error
		else -> p.baseContent
	}
	val bg = when (tone) {
		WebTone.Primary -> p.primary
		WebTone.Danger -> p.error.copy(alpha = 0.12f)
		else -> p.base100
	}
	Box(
		Modifier
			.size(30.dp)
			.alpha(if (enabled) 1f else 0.45f)
			.clip(shape)
			.background(bg)
			.then(if (tone == WebTone.Normal || tone == WebTone.Ghost) Modifier.border(1.dp, p.base300, shape) else Modifier)
			.clickable(enabled = enabled, role = Role.Button, onClick = onClick),
		contentAlignment = Alignment.Center
	) {
		Icon(icon, contentDescription = label, tint = fg, modifier = Modifier.size(15.dp))
	}
}

/** "61 tahtadan 41–61 arası" and the page buttons. */
@Composable
fun WebPager(noun: String, total: Int, page: Int, pageSize: Int, onPage: (Int) -> Unit) {
	val size = pageSize.coerceAtLeast(1)
	val pages = ((total + size - 1) / size).coerceAtLeast(1)
	val current = page.coerceIn(1, pages)
	Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
		Box(Modifier.weight(1f)) {
			WebMuted("$total $noun ${if (total == 0) 0 else (current - 1) * size + 1}–${minOf(total, current * size)} arası", mono = true)
		}
		if (pages > 1) {
			WebIconButton(Icons.Filled.ChevronLeft, "Önceki sayfa", enabled = current > 1) { onPage(current - 1) }
			WebMuted("$current/$pages", mono = true)
			WebIconButton(Icons.Filled.ChevronRight, "Sonraki sayfa", enabled = current < pages) { onPage(current + 1) }
		}
	}
}

/** A page that could not be loaded, with a way to try again. */
@Composable
fun WebLoadError(text: String, onRetry: () -> Unit) {
	val p = tebesirColors()
	Column(
		Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 24.dp),
		horizontalAlignment = Alignment.CenterHorizontally,
		verticalArrangement = Arrangement.spacedBy(10.dp)
	) {
		Text(text, fontSize = 13.sp, color = p.baseContent.copy(alpha = 0.7f))
		WebButton("Tekrar dene", Icons.Filled.Refresh, onClick = onRetry)
	}
}

@Composable
fun WebCopyField(value: String, label: String) {
	val p = tebesirColors()
	val clipboard = LocalClipboardManager.current
	var copied by remember(value) { mutableStateOf(false) }
	Row(
		Modifier
			.fillMaxWidth()
			.clip(RoundedCornerShape(6.dp))
			.background(p.base200.copy(alpha = 0.4f))
			.border(1.dp, p.base300, RoundedCornerShape(6.dp))
			.padding(8.dp),
		horizontalArrangement = Arrangement.spacedBy(8.dp)
	) {
		SelectionContainer(Modifier.weight(1f).semantics { contentDescription = "$label: $value" }) {
			Text(value, fontSize = 12.sp, fontFamily = FontFamily.Monospace, color = p.baseContent)
		}
		WebButton(
			if (copied) "Kopyalandı" else "Kopyala",
			if (copied) Icons.Filled.Check else Icons.Filled.ContentCopy,
			tone = WebTone.Ghost
		) {
			clipboard.setText(AnnotatedString(value))
			copied = true
		}
	}
}

/** Pulling down runs [onRefresh] and shows the spinner until it finishes. */
@Composable
private fun RefreshBox(onRefresh: () -> Job, content: @Composable () -> Unit) {
	val scope = rememberCoroutineScope()
	var refreshing by remember { mutableStateOf(false) }
	PullToRefreshBox(
		isRefreshing = refreshing,
		onRefresh = {
			scope.launch {
				refreshing = true
				try {
					onRefresh().join()
				} finally {
					refreshing = false
				}
			}
		},
		modifier = Modifier.fillMaxSize()
	) { content() }
}

/** Scrolling page body with pull to refresh. */
@Composable
fun WebPage(onRefresh: () -> Job, content: @Composable ColumnScope.() -> Unit) = RefreshBox(onRefresh) {
	Column(
		Modifier
			.fillMaxSize()
			.imePadding()
			.verticalScroll(rememberScrollState())
			.padding(horizontal = 12.dp, vertical = 8.dp),
		verticalArrangement = Arrangement.spacedBy(12.dp),
		content = content
	)
}

/** The same page for lists that can have hundreds of rows. */
@Composable
fun WebLazyPage(onRefresh: () -> Job, content: LazyListScope.() -> Unit) = RefreshBox(onRefresh) {
	LazyColumn(
		Modifier.fillMaxSize(),
		contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
		content = content
	)
}

/** Filter fields that wrap to the next line; [onClear] adds the button that resets them. */
@Composable
fun WebFilters(onClear: (() -> Unit)?, content: @Composable FlowRowScope.() -> Unit) {
	FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
		content()
		if (onClear != null) {
			WebButton("Filtreleri temizle", Icons.Filled.Close, tone = WebTone.Ghost, modifier = Modifier.align(Alignment.Bottom), onClick = onClear)
		}
	}
}

/** Buttons that wrap to the next line on narrow screens. */
@Composable
fun WebActions(content: @Composable FlowRowScope.() -> Unit) {
	FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp), content = content)
}

/** Panel for a page without records: what is missing, and what to do about it. */
@Composable
fun WebEmptyPanel(title: String, text: String? = null, action: (@Composable () -> Unit)? = null) {
	val p = tebesirColors()
	WebPanel {
		Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
			Text(title, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = p.baseContent)
			text?.let { Text(it, fontSize = 13.sp, color = p.baseContent.copy(alpha = 0.7f)) }
			action?.invoke()
		}
	}
}

/** Checkbox drawn like the web's; the row around it handles the tap when [onChange] is null. */
@Composable
fun WebCheck(checked: Boolean, name: String, onChange: ((Boolean) -> Unit)? = null) {
	val p = tebesirColors()
	Icon(
		if (checked) Icons.Filled.CheckBox else Icons.Filled.CheckBoxOutlineBlank,
		contentDescription = null,
		tint = if (checked) p.primary else p.baseContent.copy(alpha = 0.5f),
		modifier = Modifier
			.then(
				if (onChange == null) Modifier
				else Modifier
					.toggleable(checked, role = Role.Checkbox, onValueChange = onChange)
					.semantics { contentDescription = name }
			)
			.size(22.dp)
	)
}

/** Reports a screen as visible, so live events refresh only what is on screen. */
@Composable
fun LiveEffect(vm: AppViewModel, screen: LiveScreen) {
	LifecycleStartEffect(screen) {
		vm.screenShown(screen)
		onStopOrDispose { vm.screenHidden(screen) }
	}
}
