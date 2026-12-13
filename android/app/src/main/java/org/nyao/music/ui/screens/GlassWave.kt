package org.nyao.music.ui.screens

import org.nyao.music.ui.components.GlassWaves
import org.nyao.music.ui.components.panel
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import org.nyao.music.ui.AppModel
import org.nyao.music.ui.Route
import org.nyao.music.ui.components.NyaoIcons
import org.nyao.music.ui.components.bouncy
import org.nyao.music.ui.theme.NyaoColors

@Composable
internal fun GlassWaveButton(model: AppModel, active: Boolean, large: Boolean = false) {
    val amount by animateFloatAsState(if (active) 1f else 0f, spring(0.7f, 340f), label = "waveLens")
    val k = amount.coerceIn(0f, 1f)
    val color = lerp(NyaoColors.Text, NyaoColors.OnLavender, k)
    Box(
        Modifier.size(if (large) 126.dp else 84.dp, if (large) 98.dp else 66.dp).bouncy()
            .panel(RoundedCornerShape((50 - 24 * k).toInt()), lerp(NyaoColors.Primary, NyaoColors.Lavender, k))
            .clickable(role = Role.Button) { model.waveButton() },
        contentAlignment = Alignment.Center,
    ) {
        if (model.waveStarting) CircularProgressIndicator(Modifier.size(28.dp), color = color, strokeWidth = 3.dp)
        else Icon(if (active) NyaoIcons.Pause else NyaoIcons.PlayArrow, if (active) "Пауза" else "Запустить волну",
            Modifier.size(if (large) 56.dp else 38.dp), tint = color)
    }
}

@Composable
internal fun GlassWaveCard(model: AppModel, active: Boolean, subtitle: String, mood: String, balance: String, modifier: Modifier) {
    Box(modifier.fillMaxWidth().panel(RoundedCornerShape(32.dp), NyaoColors.Hero.copy(0.64f))
        .clickable { model.go(Route.Wave) }) {
        GlassWaves(Modifier.matchParentSize(), active)
        Column(Modifier.fillMaxWidth().padding(18.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text("Моя волна", style = MaterialTheme.typography.headlineLarge)
            Text(subtitle, style = MaterialTheme.typography.bodyMedium, color = NyaoColors.Muted,
                maxLines = 1, overflow = TextOverflow.Ellipsis)
            Spacer(Modifier.height(20.dp))
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                    Text(mood, Modifier.panel(CircleShape, Color(0x9C111D2F)).padding(horizontal = 12.dp, vertical = 7.dp),
                        style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(balance, style = MaterialTheme.typography.bodySmall, color = NyaoColors.Muted)
                }
                GlassWaveButton(model, active)
            }
        }
    }
}
