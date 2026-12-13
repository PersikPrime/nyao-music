package org.nyao.music.ui.screens

import org.nyao.music.ui.components.AppButton
import org.nyao.music.ui.components.AppIconButton
import org.nyao.music.ui.components.AppTonalButton
import org.nyao.music.ui.components.panel
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.nyao.music.data.Repo
import org.nyao.music.data.sourceName
import org.nyao.music.ui.AppModel
import org.nyao.music.ui.components.NyaoIcons
import org.nyao.music.ui.theme.NyaoColors


/** Техработы: заглушка на весь экран. Скачанное можно слушать и сейчас */
@Composable
fun MaintenanceScreen(model: AppModel, onAdminOpen: (() -> Unit)? = null) {
    val st by Repo.status.collectAsState()
    val m = st.maintenance
    val scope = rememberCoroutineScope()
    var checking by remember { mutableStateOf(false) }
    val offline by org.nyao.music.playback.Offline.state.collectAsState()
    Column(
        Modifier.fillMaxSize().background(NyaoColors.Ink).padding(horizontal = 28.dp).navigationBarsPadding(),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(22.dp, Alignment.CenterVertically),
    ) {
        Box(Modifier.size(168.dp).panel(CircleShape, NyaoColors.Tonal), contentAlignment = Alignment.Center) {
            org.nyao.music.ui.components.NyaoMark(Modifier.size(120.dp))
        }
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(m.title.ifBlank { "Скоро вернёмся" }, style = MaterialTheme.typography.headlineLarge, textAlign = TextAlign.Center)
            Text(
                m.text.ifBlank { "Nyao на техобслуживании — чиним сервер. Музыка вернётся сама." },
                style = MaterialTheme.typography.bodyLarge, color = NyaoColors.Muted, textAlign = TextAlign.Center,
            )
        }
        if (m.until.isNotBlank()) Row(
            Modifier.height(36.dp).panel(RoundedCornerShape(18.dp), NyaoColors.Hero).padding(horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) { Text(m.until, color = NyaoColors.OnPrimary, style = MaterialTheme.typography.labelLarge) }
        Column(Modifier.fillMaxWidth().padding(top = 10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (offline.tracks.isNotEmpty()) AppButton(
                onClick = { org.nyao.music.playback.PlayerConnection.playList(offline.tracks, 0, "Скачанное") },
                modifier = Modifier.fillMaxWidth().height(56.dp),
                colors = ButtonDefaults.buttonColors(containerColor = NyaoColors.Lavender, contentColor = NyaoColors.OnLavender),
            ) {
                Icon(NyaoIcons.Download, null, modifier = Modifier.size(20.dp))
                Text("  Слушать скачанное · ${offline.tracks.size}")
            }
            AppTonalButton(
                onClick = {
                    checking = true
                    scope.launch {
                        val s = runCatching { Repo.refreshStatus() }.getOrNull()
                        checking = false
                        if (s?.maintenance?.active == true) model.message("Пока ещё чиним — загляни чуть позже")
                    }
                },
                enabled = !checking,
                modifier = Modifier.fillMaxWidth().height(56.dp),
            ) { Text(if (checking) "Проверяю…" else "Проверить снова") }
        }
        Text("Лайки, плейлисты и входы в сервисы в порядке", style = MaterialTheme.typography.bodySmall, color = NyaoColors.Outline, textAlign = TextAlign.Center)
        if (onAdminOpen != null) androidx.compose.material3.TextButton(onClick = onAdminOpen) {
            Text("Открыть Nyao для проверки", color = NyaoColors.Muted, style = MaterialTheme.typography.bodySmall)
        }
    }
}

/**
 * Белые списки: интернет есть, но открыта только часть сервисов (обычно Яндекс и VK).
 * Показываем, что работает, а что нет — по подключённым сервисам. Пропадает сама, когда сеть снова обычная.
 */
@Composable
fun WhitelistBanner(modifier: Modifier = Modifier) {
    val blocked by org.nyao.music.data.Net.blocked.collectAsState()
    val accounts by Repo.accounts.collectAsState()
    var hidden by remember { mutableStateOf(false) }
    val mine = accounts.filterValues { it != null }.keys.toList()
    if (blocked.isEmpty() || hidden || mine.none { it in blocked }) return
    val works = mine.filter { it !in blocked }
    val off = mine.filter { it in blocked }
    Column(
        modifier.fillMaxWidth().panel(RoundedCornerShape(24.dp), NyaoColors.S2).padding(start = 16.dp, top = 14.dp, bottom = 14.dp, end = 4.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text("Похоже, белые списки", style = MaterialTheme.typography.titleSmall)
                Text(
                    if (works.isEmpty()) "Из твоих сервисов сейчас ничего не открывается — играет скачанное."
                    else "Играем из того, что открывается. Остальное подключим сами, когда сеть станет обычной.",
                    style = MaterialTheme.typography.bodySmall, color = NyaoColors.Muted,
                )
            }
            AppIconButton(onClick = { hidden = true }) { Icon(NyaoIcons.Close, "Скрыть", tint = NyaoColors.Muted) }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            (works + off).forEach { s ->
                val ok = s !in blocked
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Box(Modifier.graphicsLayer { alpha = if (ok) 1f else 0.35f }) { ServiceLogo(s, 36) }
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        Box(Modifier.size(6.dp).clip(CircleShape).background(if (ok) Color(0xFF3DD68C) else Color(0xFFFF6A5C)))
                        Text(if (ok) "работает" else "закрыт", style = MaterialTheme.typography.labelSmall, color = NyaoColors.Muted)
                    }
                }
            }
        }
    }
}

/** Плашка «сервис не отвечает» для главной */
@Composable
fun OutageBanner(modifier: Modifier = Modifier) {
    val st by Repo.status.collectAsState()
    var hidden by remember { mutableStateOf(emptySet<String>()) }
    val list = st.outages.filter { it !in hidden }
    if (list.isEmpty()) return
    val names = list.joinToString(", ") { sourceName(it) }
    val one = list.size == 1
    Row(
        modifier.fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(Color(0xFF4A2532)).padding(start = 16.dp, top = 14.dp, bottom = 14.dp, end = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) { list.forEach { ServiceLogo(it, 36) } }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text("$names ${if (one) "сейчас не отвечает" else "сейчас не отвечают"}", style = MaterialTheme.typography.titleSmall, color = Color(0xFFFFD9DE))
            Text(
                "${if (one) "Его" else "Их"} треки в волне и поиске пока пропускаем, остальное работает. Вернётся — подключим сами.",
                style = MaterialTheme.typography.bodySmall, color = Color(0xFFFFD9DE).copy(alpha = 0.85f),
            )
        }
        AppIconButton(onClick = { hidden = hidden + list }) { Icon(NyaoIcons.Close, "Скрыть", tint = Color(0xFFFFD9DE)) }
    }
}
