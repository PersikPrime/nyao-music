package org.nyao.music.ui.components

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.nyao.music.ui.theme.Look
import org.nyao.music.ui.theme.NyaoColors
import kotlin.math.abs

/** Without a pager (wave settings) animate the selection locally. With a
 * pager, use its fractional position directly, including interrupted drags. */
@Composable
fun ConnectedGroup(
    items: List<String>,
    selected: Int,
    onSelect: (Int) -> Unit,
    modifier: Modifier = Modifier,
    height: Dp = 52.dp,
    position: (() -> Float)? = null,
    expressive: Boolean = !Look.current.mono,
) {
    val mono = !expressive
    val fallback by animateFloatAsState(if (position == null) selected.toFloat() else 0f, tween(220), label = "selection")
    val scroll = rememberScrollState()
    val density = LocalDensity.current
    val measurer = rememberTextMeasurer(cacheSize = 16)
    val type = MaterialTheme.typography
    BoxWithConstraints(modifier.fillMaxWidth()) {
        val viewport = constraints.maxWidth
        val gap = if (mono) 0.dp else 4.dp
        val gapPx = with(density) { gap.roundToPx() }
        val room = viewport - gapPx * (items.size - 1)
        val padding = if (items.size >= 4 && maxWidth < 320.dp) 8.dp else 16.dp
        // A drag changes the indicator every frame but never changes the text metrics.
        val (style, widths) = remember(items, type, measurer, room, padding) {
            val styles = listOf(type.labelLarge, type.labelLarge.copy(fontSize = 13.sp), type.labelMedium)
            val (chosen, minimum) = styles.asSequence().map { candidate ->
                candidate to items.map { label ->
                    val width = measurer.measure(label, candidate, softWrap = false, maxLines = 1).size.width
                    with(density) { maxOf(48.dp.roundToPx(), width + padding.roundToPx()) }
                }
            }.first { (candidate, widths) -> widths.sum() <= room || candidate == styles.last() }
            chosen to tabWidths(room, minimum)
        }
        val starts = remember(widths, gapPx) {
            widths.runningFold(0) { start, width -> start + width + gapPx }
        }
        val barHeight = with(density) { maxOf(height, style.lineHeight.toDp() + 16.dp) }
        val total = starts.last() - gapPx
        LaunchedEffect(selected, widths, viewport) {
            val center = starts[selected] + widths[selected] / 2
            val target = (center - viewport / 2).coerceIn(0, (total - viewport).coerceAtLeast(0))
            if (scroll.value != target) scroll.animateScrollTo(target, tween(200))
        }
        val progress = (position?.invoke() ?: fallback).coerceIn(0f, items.lastIndex.toFloat())
        val i = progress.toInt()
        val left = starts[i] + (progress - i) * (widths[i] + gapPx)
        val span = widths[i] + (progress - i) * (widths.getOrElse(i + 1) { widths[i] } - widths[i])
        val pill = NyaoColors.Primary
        val track = if (mono) Modifier.clip(CircleShape).background(NyaoColors.S2) else Modifier
        Row(
            Modifier.fillMaxWidth().then(track).horizontalScroll(scroll).selectableGroup().drawBehind {
                if (mono) {
                    val inset = 3.dp.toPx()
                    val x = if (layoutDirection == LayoutDirection.Ltr) left else size.width - left - span
                    drawRoundRect(pill, Offset(x + inset, inset), Size(span - 2 * inset, size.height - 2 * inset),
                        CornerRadius(size.height / 2))
                }
            },
            horizontalArrangement = Arrangement.spacedBy(gap),
        ) {
            items.forEachIndexed { index, label ->
                val active = (1f - abs(progress - index)).coerceIn(0f, 1f)
                val big = barHeight / 2
                val inner = 8.dp + (big - 8.dp) * active
                val start = if (index == 0) big else inner
                val end = if (index == items.lastIndex) big else inner
                val shape = if (mono) CircleShape else RoundedCornerShape(start, end, end, start)
                val surface = if (mono) Modifier else Modifier.background(lerp(NyaoColors.Tonal, NyaoColors.Lavender, active))
                Box(
                    Modifier.width(with(density) { widths[index].toDp() }).height(barHeight)
                        .bouncy().clip(shape).then(surface)
                        .selectable(selected = selected == index, role = Role.Tab) { onSelect(index) },
                    contentAlignment = Alignment.Center,
                ) {
                    if (mono) {
                        Text(label, style = style, color = NyaoColors.Text, maxLines = 1, softWrap = false)
                        // Keep the text legible even when the pill is halfway across a label.
                        Text(label, style = style, color = NyaoColors.OnPrimary, maxLines = 1, softWrap = false,
                            modifier = Modifier.clearAndSetSemantics {}.drawWithContent {
                                val origin = starts[index] + (widths[index] - size.width) / 2
                                val x = if (layoutDirection == LayoutDirection.Ltr) left - origin else size.width - (left - origin) - span
                                clipRect(left = x + 3.dp.toPx(), right = x + span - 3.dp.toPx()) {
                                    this@drawWithContent.drawContent()
                                }
                            })
                    } else {
                        Text(label, style = style, color = if (active >= 0.5f) NyaoColors.OnLavender else NyaoColors.Text,
                            maxLines = 1, softWrap = false)
                    }
                }
            }
        }
    }
}
