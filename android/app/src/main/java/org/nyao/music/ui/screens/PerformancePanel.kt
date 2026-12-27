package org.nyao.music.ui.screens

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.nyao.music.data.Net
import org.nyao.music.data.Repo
import org.nyao.music.data.SOURCE_SC
import org.nyao.music.data.StreamPolicy
import org.nyao.music.data.Track
import org.nyao.music.data.sourceName
import org.nyao.music.playback.CheckPlan
import org.nyao.music.playback.PlaybackCheck
import org.nyao.music.playback.PlaybackPerformance
import org.nyao.music.playback.PlayerConnection
import org.nyao.music.ui.theme.NyaoColors

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun PerformancePanel(graph: Boolean) {
    val checker by PlaybackCheck.current.collectAsState()
    val progress by PlaybackCheck.progress.collectAsState()
    val rows by PlaybackPerformance.samples.collectAsState()
    val clip = LocalClipboardManager.current
    val owner = LocalLifecycleOwner.current
    DisposableEffect(owner, checker) {
        val active = checker
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_STOP) active?.stop(restore = false)
        }
        owner.lifecycle.addObserver(observer)
        onDispose {
            owner.lifecycle.removeObserver(observer)
            active?.stop()
        }
    }

    val settings by Repo.prefs.settings.collectAsState()
    val metered by Net.metered.collectAsState()
    val saving = StreamPolicy.saving(settings.saveData, metered)
    val queue by PlayerConnection.queue.collectAsState()
    val liked by Repo.liked.collectAsState()
    var cached by remember { mutableStateOf<List<Track>?>(null) }
    LaunchedEffect(Unit) { cached = withContext(Dispatchers.IO) { Repo.library.liked().orEmpty() } }
    val pools = remember(queue, liked, cached) {
        CheckPlan.pools(queue.asSequence() + liked.asSequence().mapNotNull { Repo.track(it) } + cached.orEmpty().asSequence())
    }
    val sources = CheckPlan.sources.filter { it in pools && Repo.canCheck(it) }
    var selected by remember { mutableStateOf<Set<String>?>(null) }
    val chosen = selected?.intersect(sources.toSet()) ?: setOfNotNull(sources.firstOrNull { it == SOURCE_SC } ?: sources.firstOrNull())
    var count by remember { mutableStateOf(5) }
    val small = MaterialTheme.typography.bodySmall

    Text("Автопроверка", style = MaterialTheme.typography.titleSmall)
    Text("Прозвучат короткие фрагменты из очереди и лайков. Если треков мало, они повторятся. После проверки вернёмся к твоей музыке.",
        style = small, color = NyaoColors.Muted)
    if (!progress.running) {
        when {
            sources.isEmpty() -> Text(if (cached == null) "Читаю медиатеку…" else "Добавь треки в очередь или открой «Мне нравится».", style = small)
            saving -> Text("Экономия трафика включена. Для проверки подключись к безлимитной сети.", style = small)
            else -> {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    sources.forEach { source ->
                        FilterChip(
                            selected = source in chosen,
                            onClick = { selected = if (source in chosen) chosen - source else chosen + source },
                            label = { Text("${sourceName(source)} · ${pools.getValue(source).size}") },
                        )
                    }
                }
                Text("Запусков на сервис", style = small, color = NyaoColors.Muted)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    CheckPlan.counts.forEach { n ->
                        FilterChip(selected = n == count, onClick = { count = n }, label = { Text("$n") })
                    }
                }
                if (metered) Text("Сеть лимитная. На проверку уйдёт трафик.", style = small, color = MaterialTheme.colorScheme.error)
                Button(
                    onClick = { checker?.start(CheckPlan.build(pools, chosen, count)) },
                    enabled = checker != null && chosen.isNotEmpty(),
                    modifier = Modifier.fillMaxWidth(),
                ) { Text("Запустить · ${count * chosen.size}") }
            }
        }
    } else {
        Button(onClick = { checker?.stop() }, modifier = Modifier.fillMaxWidth()) { Text("Остановить") }
    }
    if (progress.label.isNotEmpty()) {
        Text(progress.label, style = MaterialTheme.typography.labelLarge)
        progress.received?.let { Text("Получено всем приложением за проверку · ${formatBytes(it)}", style = small, color = NyaoColors.Muted) }
    }

    Text("От выбора до старта по данным плеера или Spotify. P50 / P95 / максимум. В памяти до 200 попыток, на графике последние 30.",
        style = small, color = NyaoColors.Muted)
    if (rows.isEmpty()) return
    Text(PlaybackPerformance.last(rows.last()), style = small)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        FilledTonalButton(onClick = { clip.setText(AnnotatedString(PlaybackPerformance.json(rows))) }) { Text("Скопировать JSON") }
        TextButton(onClick = { clip.setText(AnnotatedString(PlaybackPerformance.report(rows))) }) { Text("Текст") }
        TextButton(enabled = !progress.running, onClick = { PlaybackPerformance.clear() }) { Text("Очистить") }
    }
    val groups = remember(rows) { PlaybackPerformance.groups(rows) }
    for (group in groups) {
        Column(
            Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceContainerHigh, RoundedCornerShape(18.dp)).padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(group.title, style = MaterialTheme.typography.labelLarge)
            if (graph) PerformanceBars(group)
            Text(group.details(), style = small, color = NyaoColors.Text)
        }
    }
}

@Composable
private fun PerformanceBars(group: PlaybackPerformance.Group) {
    val accent = MaterialTheme.colorScheme.primary
    val warn = MaterialTheme.colorScheme.error
    val points = group.rows.takeLast(30)
    val limit = group.first.limit
    val max = maxOf(limit ?: 1L, points.maxOf { it.ms }) * 1.12f
    Canvas(Modifier.fillMaxWidth().height(52.dp)) {
        val width = size.width / 30f
        points.forEachIndexed { index, sample ->
            val bar = maxOf(1.dp.toPx(), size.height * sample.ms / max)
            drawRect(if (!sample.ok || (limit != null && sample.ms > limit)) warn else accent,
                Offset(index * width, size.height - bar), Size(width * .78f, bar))
        }
        if (limit != null) {
            val y = size.height * (1f - limit.toFloat() / max)
            drawLine(accent.copy(alpha = .7f), Offset(0f, y), Offset(size.width, y), 1.dp.toPx(),
                pathEffect = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 3.dp.toPx())))
        }
    }
}
