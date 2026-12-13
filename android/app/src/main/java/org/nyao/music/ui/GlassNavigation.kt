package org.nyao.music.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import org.nyao.music.ui.components.bouncy
import org.nyao.music.ui.components.panel
import org.nyao.music.ui.screens.NyaoAvatar
import org.nyao.music.ui.theme.Look
import org.nyao.music.ui.theme.NyaoColors

/** The trailing edge catches up with the leading edge, stretching the lens as it changes tabs. */
@Composable
internal fun GlassNavigation(tabs: List<Tab>, route: Route, go: (Route) -> Unit) {
    val index = tabs.indexOfFirst { it.route == route }
    val scroll = rememberScrollState()
    BoxWithConstraints(Modifier.padding(horizontal = 12.dp).widthIn(max = 510.dp)) {
        val n = tabs.size
        val room = (maxWidth - 12.dp).coerceAtLeast(0.dp)
        val label = if (Look.current.navLabels && index >= 0 && room >= 48.dp * n + 72.dp) 82.dp else 0.dp
        val slot = ((room - label) / n).coerceIn(48.dp, 66.dp)
        val density = LocalDensity.current
        val left by animateFloatAsState(slot.value * index, spring(0.78f, 450f), label = "tabLeft")
        val right by animateFloatAsState(slot.value * (index + 1) + label.value, spring(0.8f, 690f), label = "tabRight")
        LaunchedEffect(index, slot, room, density) {
            if (index >= 0) scroll.animateScrollTo(with(density) {
                (slot * index + (slot + label - room) / 2).roundToPx().coerceAtLeast(0)
            })
        }
        Box(
            Modifier.panel(CircleShape, Color(0xE5172539)).padding(6.dp)
                .horizontalScroll(scroll).selectableGroup(),
        ) {
            if (index >= 0) Box(
                Modifier.offset(x = left.dp).width((right - left).coerceAtLeast(36f).dp)
                    .height(48.dp).panel(CircleShape, NyaoColors.Lavender.copy(0.29f)),
            )
            Row {
                tabs.forEachIndexed { i, tab ->
                    val on = index == i
                    Row(
                        Modifier.width(if (on) slot + label else slot).height(48.dp).bouncy()
                            .clip(CircleShape).selectable(on, role = Role.Tab) { go(tab.route) },
                        horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically,
                    ) {
                        val desc = if (on && label > 0.dp) null else tab.label
                        if (tab.route == Route.Settings) NyaoAvatar(size = 28, contentDescription = desc)
                        else Icon(if (on) tab.iconOn else tab.icon, desc, Modifier.size(23.dp),
                            if (on) NyaoColors.Text else NyaoColors.Muted)
                        if (on && label > 0.dp) Text(
                            tab.label, Modifier.padding(start = 7.dp), style = MaterialTheme.typography.labelLarge,
                            maxLines = 1, overflow = TextOverflow.Ellipsis, color = NyaoColors.Text,
                        )
                    }
                }
            }
        }
    }
}
