package tr.edu.tebesir.mobile.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.Measurable
import androidx.compose.ui.layout.ParentDataModifier
import androidx.compose.ui.layout.Placeable
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

// Layouts that follow the width they are given, not the kind of device: the same page is one column
// on a phone or in a narrow pane, and gets the web console's wide grid when there is room.

/** The app is drawn with the sidebar, so lists open their records beside them. */
val LocalTablet = staticCompositionLocalOf { false }

/** Cells of equal width in rows of equal height; [columns] gives their number for a width. */
@Composable
fun EqualGrid(columns: (Dp) -> Int, modifier: Modifier = Modifier, spacing: Dp = 0.dp, content: @Composable () -> Unit) {
	Layout(content, modifier.fillMaxWidth()) { cells, constraints ->
		val width = constraints.maxWidth
		val count = columns(width.toDp()).coerceAtLeast(1)
		val gap = spacing.roundToPx()
		// Edges are rounded one by one, so the last column ends exactly at the border.
		fun left(index: Int) = ((width + gap).toLong() * index / count).toInt()
		fun cell(index: Int) = left(index + 1) - gap - left(index)
		val rows = cells.chunked(count).map { row ->
			val height = row.withIndex().maxOf { (index, it) -> it.maxIntrinsicHeight(cell(index)) }
			row.mapIndexed { index, it -> it.measure(Constraints(cell(index), cell(index), height)) }
		}
		val heights = rows.map { row -> row.maxOf { it.height } }
		layout(width, heights.sum() + gap * (rows.size - 1).coerceAtLeast(0)) {
			var y = 0
			rows.forEachIndexed { index, row ->
				row.forEachIndexed { column, it -> it.placeRelative(left(column), y) }
				y += heights[index] + gap
			}
		}
	}
}

/** Lines to the right of and below a grid cell. The grid clips the ones outside its own edge. */
fun Modifier.cellBorder(color: Color, end: Boolean = true): Modifier = drawBehind {
	val line = 1.dp.toPx()
	if (end) drawRect(color, Offset(size.width - line, 0f), Size(line, size.height))
	drawRect(color, Offset(0f, size.height), Size(size.width, line))
}

private data class ColumnIndex(val index: Int) : ParentDataModifier {
	override fun Density.modifyParentData(parentData: Any?) = this@ColumnIndex
}

/** Column inside [WebColumns], counted from 0. */
fun Modifier.webColumn(index: Int): Modifier = this then ColumnIndex(index)

/** Puts one panel into the given column of [WebColumns]. */
@Composable
fun InColumn(index: Int, content: @Composable () -> Unit) {
	Box(Modifier.webColumn(index), propagateMinConstraints = true) { content() }
}

/** Side-by-side columns from [minWidth] on; below it, one column in the order of the source. */
@Composable
fun WebColumns(weights: List<Float> = listOf(1f, 1f), minWidth: Dp = 640.dp, content: @Composable () -> Unit) {
	Layout(content, Modifier.fillMaxWidth()) { panels, constraints ->
		val width = constraints.maxWidth
		val gap = 12.dp.roundToPx()
		fun column(panel: Measurable) = (panel.parentData as? ColumnIndex)?.index ?: 0
		val used = panels.map(::column).toSet()
		// A column without content (no permission) leaves its room to the others.
		val single = width.toDp() < minWidth || used.size < 2
		val lefts = mutableMapOf<Int, Int>()
		val widths = mutableMapOf<Int, Int>()
		if (single) {
			used.forEach {
				lefts[it] = 0
				widths[it] = width
			}
		} else {
			val shown = used.sorted()
			val room = width - gap * (shown.size - 1)
			val total = shown.sumOf { weights[it].toDouble() }
			var x = 0
			shown.forEach {
				lefts[it] = x
				widths[it] = if (it == shown.last()) width - x else (room * weights[it] / total).toInt()
				x += widths.getValue(it) + gap
			}
		}
		// A panel alone in its column is as tall as the row.
		val alone = if (single) emptySet() else used.filter { key -> panels.count { column(it) == key } == 1 }.toSet()
		val placed = arrayOfNulls<Placeable>(panels.size)
		val bottoms = mutableMapOf<Int, Int>()
		val tops = IntArray(panels.size)
		panels.forEachIndexed { index, panel ->
			val key = column(panel)
			if (key in alone) return@forEachIndexed
			val stack = if (single) 0 else key
			val it = panel.measure(Constraints(widths.getValue(key), widths.getValue(key)))
			tops[index] = bottoms[stack]?.plus(gap) ?: 0
			bottoms[stack] = tops[index] + it.height
			placed[index] = it
		}
		val row = maxOf(
			bottoms.values.maxOrNull() ?: 0,
			panels.filter { column(it) in alone }.maxOfOrNull { it.maxIntrinsicHeight(widths.getValue(column(it))) } ?: 0
		)
		panels.forEachIndexed { index, panel ->
			val key = column(panel)
			if (key in alone) placed[index] = panel.measure(Constraints(widths.getValue(key), widths.getValue(key), row))
		}
		val height = placed.withIndex().maxOfOrNull { (index, it) -> tops[index] + (it?.height ?: 0) } ?: 0
		layout(width, height) {
			panels.forEachIndexed { index, panel -> placed[index]?.placeRelative(lefts.getValue(column(panel)), tops[index]) }
		}
	}
}

/**
 * A list and the record opened from it. With enough room they stand side by side; otherwise the
 * record covers the list, which keeps its filters and scroll position underneath. Turning the
 * tablet only moves the two, so a running terminal or remote desktop stays connected.
 *
 * [list] gets whether it is a narrow column next to a record. [title] is the way back to it.
 */
@Composable
fun SplitPane(title: String, open: Boolean, onClose: () -> Unit, list: @Composable (Boolean) -> Unit, detail: @Composable () -> Unit) {
	val p = tebesirColors()
	BackHandler(open, onClose)
	BoxWithConstraints(Modifier.fillMaxSize()) {
		val split = maxWidth >= 860.dp
		val beside = open && split
		Box(
			Modifier
				.fillMaxHeight()
				.then(if (beside) Modifier.width(360.dp) else Modifier.fillMaxWidth())
				.then(if (open && !split) Modifier.clearAndSetSemantics {} else Modifier)
		) { list(beside) }
		if (open) {
			Row(Modifier.fillMaxSize().padding(start = if (split) 360.dp else 0.dp)) {
				if (split) VerticalDivider(color = p.base300)
				// Takes every touch, so none reaches the list below.
				Column(Modifier.weight(1f).fillMaxHeight().background(p.base100).pointerInput(Unit) {}) {
					Row(Modifier.fillMaxWidth().height(44.dp), horizontalArrangement = if (split) Arrangement.End else Arrangement.Start) {
						Row(
							Modifier
								.fillMaxHeight()
								.clickable(role = Role.Button, onClick = onClose)
								// Only the icon: "Kapat" on a board's page is the command that shuts the board down.
								.semantics { if (split) contentDescription = "Ayrıntıyı kapat" }
								.padding(horizontal = 12.dp),
							verticalAlignment = Alignment.CenterVertically,
							horizontalArrangement = Arrangement.spacedBy(6.dp)
						) {
							Icon(
								if (split) Icons.Filled.Close else Icons.AutoMirrored.Filled.ArrowBack,
								contentDescription = null,
								tint = p.primary,
								modifier = Modifier.size(20.dp)
							)
							if (!split) Text(title, fontSize = 14.sp, fontWeight = FontWeight.Medium, color = p.primary)
						}
					}
					HorizontalDivider(color = p.base300)
					Box(Modifier.weight(1f)) { detail() }
				}
			}
		}
	}
}
