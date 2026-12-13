package org.nyao.music.ui.screens

import androidx.compose.animation.core.*
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.*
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
internal fun glassMotion(open: Boolean, expandMs: Int = 550, collapseMs: Int = 490): Float {
    val progress by animateFloatAsState(
        if (open) 1f else 0f, tween(if (open) expandMs else collapseMs, easing = LinearEasing), label = "glassMotion",
    )
    return progress
}

internal fun transportLenses(t: Float, pressure: Float, width: Float = 96f): List<Lens> {
    val spread = t.phase(0f, 0.88f)
    val radius = minOf(width / 2f, 36f) * (1f - 0.5f * t.phase(0f, 0.38f))
    // Paused: a single 3-button pill. The two end caps peel away on playback.
    val body = width + 96f * (1f - spread)
    val main = Lens(0f, 0f, body - pressure * 4, 72f - pressure * 4, radius - 2f * pressure)
    val overshoot = 2f * (t.phase(0.7f, 0.9f) - t.phase(0.9f, 1f))
    val x = width / 2f + 24f + 10f * spread + overshoot
    val h = 48f + 34f * t.phase(0.10f, 0.45f) - 10f * t.phase(0.48f, 0.82f)
    val side = Lens(x, 0f, 48f, h, 24f)
    return listOf(main, side.copy(x = -x), side)
}

@Composable
internal fun GlassControls(
    pal: CoverPalette,
    playing: Boolean,
    buffering: Boolean,
    previous: () -> Unit,
    toggle: () -> Unit,
    next: () -> Unit,
) {
    // Don't fold the controls away during a short rebuffer.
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
        val width = (maxWidth.value - 136f).coerceIn(48f, 96f)
        val shapes = transportLenses(t, pressure, width)
        LiquidGlass(
            Modifier.fillMaxSize(), pal, shapes, morph,
            22f * t.phase(0.08f, 0.42f) * (1f - t.phase(0.64f, 0.86f)),
        )
        val key = Modifier.size(48.dp, 72.dp)
        GlassKey(Modifier.absoluteOffset(x = shapes[1].x.dp).then(key), NyaoIcons.SkipPrevious, "Предыдущий", pal.onContainer, previous)
        GlassKey(Modifier.absoluteOffset(x = shapes[2].x.dp).then(key), NyaoIcons.SkipNext, "Следующий", pal.onContainer, next)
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
    }
}

@Composable
private fun GlassKey(
    modifier: Modifier, icon: ImageVector, label: String, tint: Color, click: () -> Unit,
) {
    val source = remember { MutableInteractionSource() }
    val pressed by source.collectIsPressedAsState()
    val scale by animateFloatAsState(if (pressed) 0.78f else 1f, spring(0.55f, 680f), label = "glassKey")
    Box(
        modifier.clickable(interactionSource = source, indication = null, role = Role.Button, onClick = click),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, label, Modifier.size(26.dp).graphicsLayer { scaleX = scale; scaleY = scale }, tint)
    }
}
