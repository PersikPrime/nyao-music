package org.nyao.music.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupProperties
import org.nyao.music.ui.components.CoverPalette
import org.nyao.music.ui.components.NyaoIcons

internal data class GlassAction(val label: String, val icon: ImageVector, val click: () -> Unit)

@Composable
internal fun GlassTools(
    pal: CoverPalette,
    playing: Boolean,
    sleep: Boolean,
    actions: List<GlassAction>,
    tools: @Composable RowScope.() -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    val menu = glassMotion(open, expandMs = 410, collapseMs = 360)
    val detach = glassMotion(playing || open || sleep, expandMs = 430, collapseMs = 380)
    val showPopup = open || menu > 0f
    val p = detach.phase(0.06f, 0.88f)
    val plus = Lens(106f, 0f, 48f, 48f + 12f * (1f - p), 15f + 9f * (1f - p))
    val bar = Lens(-27f * p, 0f, 262f - 54f * p, 60f, 30f)
    // Keep the four touch targets fixed while the right edge peels away.
    Box(Modifier.size(272.dp, 72.dp), contentAlignment = Alignment.Center) {
        LiquidGlass(
            Modifier.fillMaxSize(), pal,
            if (showPopup && p == 1f) listOf(bar) else listOf(plus, bar),
            if (showPopup && p == 1f) 0f else p, 18f * detach.phase(0f, 0.4f) * (1f - detach.phase(0.60f, 0.88f)),
        )
        Row(Modifier.absoluteOffset(x = (-27).dp).width(208.dp), content = tools)
        if (!showPopup) {
            Box(
                Modifier.absoluteOffset(x = 106.dp).size(48.dp).clip(CircleShape)
                    .clickable(role = Role.Button) { open = true }, contentAlignment = Alignment.Center,
            ) {
                Icon(if (sleep) NyaoIcons.Bedtime else Icons.Filled.Add, "Ещё действия", tint = if (p > 0.5f) pal.onAccent else pal.onContainer)
            }
        } else {
            // Anchor to the toolbar, outside the lazy item, so the actions can fan out above it.
            Popup(
                alignment = AbsoluteAlignment.BottomRight, onDismissRequest = { open = false },
                properties = PopupProperties(focusable = true),
            ) {
                GlassMenu(pal, menu, p, open, actions) { open = false }
            }
        }
    }
}

@Composable
private fun GlassMenu(pal: CoverPalette, t: Float, detached: Float, open: Boolean, actions: List<GlassAction>, close: () -> Unit) {
    val rotation = t.phase(0f, 0.53f)
    val origin = Lens(82f, 80f, 48f, 48f, 15f + 9f * rotation)
    val items = actions.mapIndexed { i, _ ->
        val s = t.phase(0.03f + i * 0.075f, 0.80f + i * 0.09f)
        // Each pill stretches upward before spreading left, with the closest one arriving first.
        val w = 42f + 156f * s * s
        Lens(82f - (w - 42f) / 2f, 80f - (56f + 53f * i) * s, w, 42f + 6f * s, 21f + 3f * s)
    }
    Box(Modifier.size(224.dp, 232.dp), contentAlignment = Alignment.Center) {
        LiquidGlass(
            Modifier.fillMaxSize(), pal, listOf(origin) + items, detached * (1f - t.phase(0f, 0.23f)) + t.phase(0.32f, 0.69f),
            24f * t.phase(0f, 0.34f) * (1f - t.phase(0.60f, 0.92f)), dots = false,
        )
        Box(
            Modifier.absoluteOffset(x = 82.dp, y = 80.dp).size(48.dp).clip(CircleShape)
                .clickable(role = Role.Button, onClick = close), contentAlignment = Alignment.Center,
        ) {
            Icon(Icons.Filled.Add, "Закрыть меню", Modifier.graphicsLayer { rotationZ = rotation * 45f },
                tint = if (t > 0.48f || (detached > 0.5f && t < 0.12f)) pal.onAccent else pal.onContainer)
        }
        actions.forEachIndexed { i, action ->
            val alpha = t.phase(0.51f + i * 0.10f, 0.75f + i * 0.10f)
            if (alpha > 0f) {
                val lens = items[i]
                val visible = open && alpha > 0.85f
                Row(
                    Modifier.absoluteOffset(x = lens.x.dp, y = lens.y.dp).size(198.dp, 48.dp)
                        .graphicsLayer { this.alpha = alpha; scaleX = 0.84f + alpha * 0.16f; scaleY = scaleX }
                        .clip(CircleShape).clickable(enabled = visible, role = Role.Button) { close(); action.click() }
                        .padding(horizontal = 16.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(action.icon, null, Modifier.size(21.dp), pal.onContainer)
                    Text(action.label, color = pal.onContainer, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }
    }
}
