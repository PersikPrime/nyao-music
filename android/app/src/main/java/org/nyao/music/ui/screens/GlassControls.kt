package org.nyao.music.ui.screens

import androidx.compose.animation.core.*
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Forward10
import androidx.compose.material.icons.filled.Replay10
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import org.nyao.music.ui.components.CoverPalette
import org.nyao.music.ui.components.NyaoIcons

internal fun Float.phase(start: Float, end: Float): Float {
    val t = ((this - start) / (end - start)).coerceIn(0f, 1f)
    return t * t * (3f - 2f * t)
}

@Composable
internal fun glassMotion(open: Boolean): Float {
    val progress by animateFloatAsState(
        if (open) 1f else 0f, tween(if (open) 550 else 490, easing = LinearEasing), label = "glassMotion",
    )
    return progress
}

internal fun transportLenses(t: Float, pressure: Float, width: Float = 96f): List<Lens> {
    val active = t.phase(0f, 0.21f)
    val main = Lens(0f, 0f, width - pressure * 5, 72f - pressure * 4, minOf(width / 2f, 36f) * (1f - 0.5f * active) - 2f * pressure)
    if (t <= 0f) return listOf(main)
    // The lobes start inside the play button. First stretch, then pinch, then settle.
    val end = width / 2 + 32f
    val start = (end - 60f).coerceAtLeast(0f)
    val overshoot = 2f * (t.phase(0.7f, 0.9f) - t.phase(0.9f, 1f))
    val x = start + (end - start) * t.phase(0f, 0.91f) + overshoot
    val h = 44f + 38f * t.phase(0f, 0.36f) - 10f * t.phase(0.45f, 0.76f)
    val side = Lens(x, 0f, 48f, h, minOf(24f, h / 2))
    return listOf(main, side.copy(x = -x), side)
}

@Composable
internal fun GlassControls(
    pal: CoverPalette,
    playing: Boolean,
    buffering: Boolean,
    canSeek: Boolean,
    previous: () -> Unit,
    toggle: () -> Unit,
    next: () -> Unit,
    seek: (Long) -> Unit,
) {
    // Don't fold the controls away during a short rebuffer, e.g. after tapping +10.
    var active by remember { mutableStateOf(playing) }
    LaunchedEffect(playing, buffering) { if (!buffering || playing) active = playing }
    val t = glassMotion(active)
    val morph by animateFloatAsState(if (active) 1f else 0f, tween(145), label = "glassIcon")
    val press = remember { MutableInteractionSource() }
    val pressed by press.collectIsPressedAsState()
    val pressure by animateFloatAsState(if (pressed) 1f else 0f, spring(0.65f, 580f), label = "pressure")
    BoxWithConstraints(
        Modifier.widthIn(max = 352.dp).fillMaxWidth().height(96.dp),
        contentAlignment = Alignment.Center,
    ) {
        val width = (maxWidth.value - 212f).coerceIn(48f, 96f)
        val lenses = transportLenses(t, pressure, width)
        val shapes = if (canSeek && maxWidth >= 260.dp) lenses else lenses.take(1)
        LiquidGlass(
            Modifier.fillMaxSize(), pal, shapes, morph,
            22f * t.phase(0.08f, 0.42f) * (1f - t.phase(0.64f, 0.86f)),
        )
        if (shapes.size > 1) {
            val reveal = t.phase(0.52f, 0.81f)
            if (reveal > 0f) {
                for (dir in listOf(-1, 1)) {
                    val icon = if (dir < 0) Icons.Filled.Replay10 else Icons.Filled.Forward10
                    val label = if (dir < 0) "Назад на 10 секунд" else "Вперёд на 10 секунд"
                    val enabled = active && reveal > 0.85f
                    val offset = (shapes.last().x * dir).dp
                    if (enabled) {
                        GlassKey(Modifier.absoluteOffset(x = offset).size(48.dp, 72.dp), icon, label, pal.onContainer, reveal) {
                            seek(dir * 10_000L)
                        }
                    } else {
                        Icon(icon, null, Modifier.absoluteOffset(x = offset).size(26.dp), pal.onContainer.copy(alpha = reveal))
                    }
                }
            }
        }
        val label = if (playing) "Пауза" else "Играть"
        Box(
            Modifier.size(width.dp, 72.dp).semantics { contentDescription = label }.clickable(
                interactionSource = press, indication = null, role = Role.Button, onClick = toggle,
            ), contentAlignment = Alignment.Center,
        ) {
            if (buffering && !playing) {
                CircularProgressIndicator(Modifier.size(28.dp), color = if (active) pal.onAccent else pal.onContainer, strokeWidth = 3.dp)
            } else {
                Icon(NyaoIcons.PlayArrow, null, Modifier.size(34.dp).graphicsLayer {
                    alpha = 1f - morph
                    scaleX = 1f - morph * 0.55f - pressure * 0.1f
                }, pal.onContainer)
                Icon(NyaoIcons.Pause, null, Modifier.size(34.dp).graphicsLayer {
                    alpha = morph
                    scaleX = 0.45f + morph * 0.55f - pressure * 0.1f
                }, pal.onAccent)
            }
        }
        // Track navigation stays available on pause and on live radio.
        GlassKey(Modifier.align(Alignment.CenterStart).size(48.dp), NyaoIcons.SkipPrevious, "Предыдущий", pal.onContainer, click = previous)
        GlassKey(Modifier.align(Alignment.CenterEnd).size(48.dp), NyaoIcons.SkipNext, "Следующий", pal.onContainer, click = next)
    }
}

@Composable
private fun GlassKey(
    modifier: Modifier, icon: ImageVector, label: String, tint: Color, reveal: Float = 1f, click: () -> Unit,
) {
    val source = remember { MutableInteractionSource() }
    val pressed by source.collectIsPressedAsState()
    val scale by animateFloatAsState(if (pressed) 0.78f else 1f, spring(0.55f, 680f), label = "glassKey")
    Box(
        modifier.clickable(interactionSource = source, indication = null, role = Role.Button, onClick = click),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, label, Modifier.size(26.dp).graphicsLayer { scaleX = scale; scaleY = scale; alpha = reveal }, tint)
    }
}
