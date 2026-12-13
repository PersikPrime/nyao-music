package org.nyao.music.ui.components

import androidx.compose.animation.core.*
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.dp
import org.nyao.music.ui.theme.Look
import org.nyao.music.ui.theme.NyaoColors
import kotlin.math.sin

// Shared brushes for scrolling lists. Only the morphing player needs a per-pixel distance field.
internal val glassRim = Brush.linearGradient(
    0f to Color(0x99FFFFFF), 0.26f to Color(0x35DAEDFF), 0.58f to Color(0x10BACFFF),
    0.86f to Color(0x39ADCFFF), 1f to Color(0x78F7FCFF),
)
private val reflection = Brush.verticalGradient(
    0f to Color(0x18F4FAFF), 0.32f to Color(0x05E5EEFF),
    0.76f to Color.Transparent, 1f to Color(0x0CB9DBFF),
)

internal fun Modifier.rim(shape: Shape): Modifier =
    if (Look.current.liquid) border(0.8.dp, glassRim, shape) else this

/** Pass the original fill through unchanged outside experimental Glass. */
internal fun Modifier.panel(shape: Shape, fill: Color, frost: Color = fill): Modifier {
    if (!Look.current.liquid) return clip(shape).background(fill)
    return clip(shape).background(frost).background(reflection).rim(shape)
}

internal fun Modifier.glassBackdrop(): Modifier = drawWithCache {
    val tint = NyaoColors.Lavender
    val r = size.maxDimension.coerceAtLeast(1f)
    val top = Brush.radialGradient(listOf(tint.copy(0.18f), Color.Transparent),
        Offset(size.width * 0.86f, -size.height * 0.04f), r * 0.62f)
    val bottom = Brush.radialGradient(listOf(Color(0x282E81C4), Color.Transparent),
        Offset(0f, size.height * 0.82f), r * 0.6f)
    onDrawBehind {
        drawRect(NyaoColors.Bg)
        drawRect(top)
        drawRect(bottom)
    }
}

/** Three translucent sheets, with independently lit crests. Pause retains the current phase. */
@Composable
internal fun GlassWaves(modifier: Modifier, active: Boolean, tint: Color = NyaoColors.Lavender) {
    val phase = remember { Animatable(0f) }
    LaunchedEffect(active) {
        if (active) {
            val cycle = 6.2831855f
            phase.animateTo(cycle, tween(((cycle - phase.value) * 1450).toInt(), easing = LinearEasing))
            phase.snapTo(0f)
            if (coroutineContext[androidx.compose.ui.MotionDurationScale]?.scaleFactor != 0f) {
                phase.animateTo(cycle, infiniteRepeatable(tween(9100, easing = LinearEasing)))
            }
        }
    }
    Canvas(modifier) {
        val w = size.width
        val h = size.height
        if (w == 0f || h == 0f) return@Canvas
        val t = phase.value
        repeat(3) { i ->
            val y = h * (0.54f + i * 0.065f)
            val a = h * (0.25f + 0.10f * sin(t + i))
            val b = h * (0.24f + 0.14f * sin(t - i))
            val path = Path().apply {
                moveTo(-w * 0.1f, y + a * 0.4f)
                cubicTo(w * 0.32f, y - a * 1.8f, w * 0.48f, y + b * 2f, w * 1.1f, y - a)
            }
            val color = lerp(tint, Color(0xFF76DCFF), i / 2f)
            drawPath(path, Brush.horizontalGradient(listOf(color.copy(0.08f), color.copy(0.85f), Color.White.copy(0.22f))),
                style = Stroke((1.45f - i * 0.28f).dp.toPx()))
            path.lineTo(w * 1.1f, h)
            path.lineTo(-w * 0.1f, h)
            path.close()
            drawPath(path, Brush.verticalGradient(listOf(color.copy(0.24f), Color.Transparent), y - a, h))
        }
    }
}

internal val artShape get() = RoundedCornerShape(if (Look.current.covers == "square") 5 else 20)
