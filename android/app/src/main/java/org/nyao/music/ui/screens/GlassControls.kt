package org.nyao.music.ui.screens

import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import org.nyao.music.ui.components.CoverPalette
import org.nyao.music.ui.components.NyaoIcons

/** Glass experiment. All three segments share the available width, including during a press. */
@Composable
internal fun GlassControls(
    pal: CoverPalette,
    playing: Boolean,
    buffering: Boolean,
    previous: () -> Unit,
    toggle: () -> Unit,
    next: () -> Unit,
) {
    val progress by animateFloatAsState(
        if (playing) 1f else 0f, spring(dampingRatio = 0.67f, stiffness = 330f), label = "glassPlay",
    )
    Row(
        Modifier.widthIn(max = 560.dp).fillMaxWidth().padding(horizontal = 16.dp),
        horizontalArrangement = Arrangement.spacedBy(5.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        GlassSegment(-1, pal, progress, "Предыдущий", previous) {
            Icon(NyaoIcons.SkipPrevious, null, Modifier.size(34.dp), pal.onContainer)
        }
        GlassSegment(0, pal, progress, if (playing) "Пауза" else "Играть", toggle) {
            if (buffering && !playing) {
                CircularProgressIndicator(Modifier.size(30.dp), color = pal.onAccent, strokeWidth = 3.dp)
            } else {
                Crossfade(playing, animationSpec = tween(150), label = "glassIcon") { active ->
                    Icon(if (active) NyaoIcons.Pause else NyaoIcons.PlayArrow, null, Modifier.size(40.dp), pal.onAccent)
                }
            }
        }
        GlassSegment(1, pal, progress, "Следующий", next) {
            Icon(NyaoIcons.SkipNext, null, Modifier.size(34.dp), pal.onContainer)
        }
    }
}

@Composable
private fun RowScope.GlassSegment(
    side: Int,
    pal: CoverPalette,
    progress: Float,
    label: String,
    click: () -> Unit,
    content: @Composable () -> Unit,
) {
    val source = remember { MutableInteractionSource() }
    val pressed by source.collectIsPressedAsState()
    val pressure by animateFloatAsState(
        if (pressed) 1f else 0f, spring(dampingRatio = 0.62f, stiffness = 650f), label = "glassPress",
    )
    val center = side == 0
    val inner = (if (center) 32f - 18f * progress else 13f) + 8f * pressure
    val start = if (side == -1) 40.dp else inner.dp
    val end = if (side == 1) 40.dp else inner.dp
    val shape = RoundedCornerShape(start, end, end, start)
    val weight = if (center) 1.36f + 0.42f * progress else 1f
    // Tint only the material. The live backdrop shows through, icons stay opaque.
    val body = if (center) pal.accent.copy(alpha = 0.88f) else pal.container.copy(alpha = 0.42f)
    val highlights = remember {
        Brush.linearGradient(
            0f to Color.White.copy(alpha = 0.85f),
            0.36f to Color.White.copy(alpha = 0.20f),
            0.68f to Color.White.copy(alpha = 0.08f),
            1f to Color.White.copy(alpha = 0.58f),
        )
    }
    val sheen = remember(pressure) {
        Brush.verticalGradient(
            0f to Color.White.copy(alpha = 0.26f + 0.16f * pressure),
            0.32f to Color.White.copy(alpha = 0.06f),
            0.8f to Color.Transparent,
            1f to Color.White.copy(alpha = 0.13f),
        )
    }
    Box(
        Modifier.weight(weight + pressure * 0.48f).height(80.dp)
            .graphicsLayer { scaleY = 1f - 0.08f * pressure }
            .clip(shape).background(body).background(sheen).border(1.dp, highlights, shape)
            .semantics { contentDescription = label }
            .clickable(interactionSource = source, indication = null, role = Role.Button, onClick = click),
        contentAlignment = Alignment.Center,
    ) { content() }
}
