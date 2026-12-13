package org.nyao.music.ui.components

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsDraggedAsState
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import org.nyao.music.ui.theme.Look
import org.nyao.music.ui.theme.NyaoColors

@Composable
internal fun AppMenu(expanded: Boolean, onDismissRequest: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    if (!Look.current.liquid) {
        DropdownMenu(expanded, onDismissRequest, content = content)
    } else {
        DropdownMenu(
            expanded, onDismissRequest, shape = RoundedCornerShape(26.dp),
            containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
            border = BorderStroke(1.dp, glassRim), shadowElevation = 12.dp, content = content,
        )
    }
}

@Composable
internal fun AppMenuItem(text: @Composable () -> Unit, onClick: () -> Unit, leadingIcon: @Composable (() -> Unit)? = null) {
    val modifier = if (Look.current.liquid) Modifier.padding(horizontal = 7.dp, vertical = 2.dp)
        .bouncy().panel(RoundedCornerShape(20.dp), NyaoColors.S2) else Modifier
    DropdownMenuItem(text = text, onClick = onClick, leadingIcon = leadingIcon, modifier = modifier)
}

@Composable
internal fun AppIconButton(
    onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, content: @Composable () -> Unit,
) {
    IconButton(
        onClick = onClick, enabled = enabled,
        modifier = if (Look.current.liquid) modifier.bouncy().panel(CircleShape, NyaoColors.S2) else modifier,
        content = content,
    )
}

internal fun DrawScope.glassTrack(fraction: Float, color: Color, track: Color, steps: Int = 0) {
    val y = center.y
    val stroke = 8.dp.toPx()
    val x = size.width * fraction.coerceIn(0f, 1f)
    val start = Offset(0f, y)
    val end = Offset(size.width, y)
    drawLine(track, start, end, stroke, StrokeCap.Round)
    if (x > 0) drawLine(Brush.horizontalGradient(listOf(color.copy(0.55f), color)), start, Offset(x, y), stroke, StrokeCap.Round)
    val lip = Offset(0f, stroke * 0.4f)
    drawLine(Color.White.copy(0.22f), start - lip, end - lip, 0.8.dp.toPx(), StrokeCap.Round)
    if (size.width / (steps + 1) > 7.dp.toPx()) {
        for (i in 1..steps) {
            val at = size.width * i / (steps + 1)
            drawCircle(if (at < x) Color.Black.copy(0.35f) else Color.White.copy(0.52f), 1.dp.toPx(), Offset(at, y))
        }
    }
}

internal fun DrawScope.glassThumb(at: Offset, color: Color, pressed: Float) {
    val r = (10f + 2.5f * pressed).dp.toPx()
    drawCircle(color.copy(0.18f), r + 3.dp.toPx(), at)
    drawCircle(Brush.radialGradient(listOf(Color.White, color, color.copy(0.87f)),
        at - Offset(r * 0.3f, r * 0.4f), r * 1.5f), r, at)
    drawCircle(Color.White.copy(0.82f), r, at, style = Stroke(1.dp.toPx()))
}

// Retain Material's keyboard, accessibility, snapping and drag handling for every value range.
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun AppSlider(
    value: Float, onValueChange: (Float) -> Unit, modifier: Modifier = Modifier,
    valueRange: ClosedFloatingPointRange<Float> = 0f..1f, steps: Int = 0, onValueChangeFinished: (() -> Unit)? = null,
) {
    if (!Look.current.liquid) {
        Slider(value, onValueChange, modifier, valueRange = valueRange, steps = steps, onValueChangeFinished = onValueChangeFinished)
        return
    }
    val interaction = remember { MutableInteractionSource() }
    val dragging by interaction.collectIsDraggedAsState()
    val pressed by interaction.collectIsPressedAsState()
    val lift by animateFloatAsState(if (dragging || pressed) 1f else 0f, spring(0.65f, 560f), label = "glassThumb")
    Slider(
        value = value, onValueChange = onValueChange, modifier = modifier, interactionSource = interaction,
        valueRange = valueRange, steps = steps, onValueChangeFinished = onValueChangeFinished,
        thumb = { Canvas(Modifier.size(30.dp)) { glassThumb(center, NyaoColors.Lavender, lift) } },
        track = {
            Canvas(Modifier.fillMaxWidth().height(12.dp)) {
                scale(if (layoutDirection == LayoutDirection.Rtl) -1f else 1f, 1f) {
                    glassTrack((value - valueRange.start) / (valueRange.endInclusive - valueRange.start),
                        NyaoColors.Lavender, NyaoColors.OutlineVariant, steps)
                }
            }
        },
    )
}

@Composable
internal fun AppButton(
    onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true,
    colors: ButtonColors = ButtonDefaults.buttonColors(), content: @Composable RowScope.() -> Unit,
) {
    if (Look.current.liquid && enabled) {
        Button(onClick, modifier.bouncy().panel(CircleShape, colors.containerColor),
            colors = colors.copy(containerColor = Color.Transparent), content = content)
    } else Button(onClick, modifier, enabled, colors = colors, content = content)
}

@Composable
internal fun AppTonalButton(
    onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true,
    colors: ButtonColors = ButtonDefaults.filledTonalButtonColors(), content: @Composable RowScope.() -> Unit,
) {
    if (Look.current.liquid) AppButton(onClick, modifier, enabled, colors, content)
    else FilledTonalButton(onClick, modifier, enabled, colors = colors, content = content)
}

@Composable
internal fun AppOutlinedButton(
    onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, content: @Composable RowScope.() -> Unit,
) {
    if (Look.current.liquid && enabled) {
        OutlinedButton(onClick, modifier.bouncy().panel(CircleShape, NyaoColors.S2), border = null, content = content)
    } else OutlinedButton(onClick, modifier, enabled, content = content)
}
