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
import androidx.compose.material3.AlertDialog
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.layout.heightIn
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
import org.nyao.music.data.Playlist
import org.nyao.music.data.Net
import org.nyao.music.data.Repo
import org.nyao.music.data.SOURCE_SC
import org.nyao.music.data.SOURCE_SP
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
    val mixes by Repo.mixStore.mixes.collectAsState()
    var picking by remember { mutableStateOf(false) }
    var selectedList by remember { mutableStateOf<Playlist?>(null) }
    var loaded by remember { mutableStateOf<List<Track>?>(null) }
    var failed by remember { mutableStateOf(false) }
    var duration by remember { mutableStateOf(5000L) }
    var selected by remember { mutableStateOf<Set<String>?>(null) }
    var compare by remember { mutableStateOf(false) }
    var byRoute by remember { mutableStateOf(false) }
    var count by remember { mutableStateOf(5) }
    val small = MaterialTheme.typography.bodySmall
    val list = selectedList
    val ordered = list != null
    val tracks = when (list?.id) {
        null -> emptyList()
        "queue" -> queue
        else -> loaded.orEmpty()
    }
    LaunchedEffect(list, saving) {
        if (list != null && list.id != "queue" && !saving) {
            failed = false
            try {
                loaded = withContext(Dispatchers.IO) { Repo.playlistTracks(list.id) }
            } catch (e: kotlinx.coroutines.CancellationException) { throw e }
            catch (_: Exception) { failed = true }
        }
    }
    val pools = remember(queue, liked, cached, tracks, ordered) {
        if (ordered) CheckPlan.ordered(tracks, CheckPlan.sources.toSet()).groupBy { it.source }
        else CheckPlan.pools(queue.asSequence() + liked.asSequence().mapNotNull { Repo.track(it) } + cached.orEmpty().asSequence())
    }
    val sources = CheckPlan.sources.filter { it in pools && Repo.canCheck(it) }
    val chosen = selected?.intersect(sources.toSet()) ?: if (ordered) sources.toSet()
        else setOfNotNull(sources.firstOrNull { it == SOURCE_SC } ?: sources.firstOrNull())
    val canCompare = !ordered && SOURCE_SP in chosen && chosen.size >= 3
    val comparing = compare && canCompare
    val plan = remember(pools, tracks, chosen, count, ordered, comparing) {
        when {
            ordered -> CheckPlan.ordered(tracks, chosen)
            comparing -> CheckPlan.compare(pools, chosen, count)
            else -> CheckPlan.build(pools, chosen, count)
        }
    }
    val view = androidx.compose.ui.platform.LocalView.current
    DisposableEffect(progress.running, view) {
        val old = view.keepScreenOn
        if (progress.running) view.keepScreenOn = true
        onDispose { if (progress.running) view.keepScreenOn = old }
    }
    if (picking && !saving) {
        var playlists by remember { mutableStateOf<List<Playlist>?>(null) }
        var error by remember { mutableStateOf(false) }
        LaunchedEffect(Unit) {
            try { playlists = withContext(Dispatchers.IO) { Repo.playlists() } }
            catch (e: kotlinx.coroutines.CancellationException) { throw e }
            catch (_: Exception) { error = true }
        }
        fun choose(item: Playlist?) {
            picking = false
            if (item != selectedList || failed) {
                selected = null
                loaded = null
                failed = false
                selectedList = item
            }
        }
        AlertDialog(
            onDismissRequest = { picking = false },
            title = { Text("Что проверить") },
            text = {
                LazyColumn(Modifier.heightIn(max = 420.dp)) {
                    item { TextButton(onClick = { choose(null) }) { Text("По сервисам") } }
                    val fixed = listOf(Playlist("queue", "", "Текущая очередь", queue.size),
                        Playlist("liked", "", "Мне нравится", liked.size))
                    items(fixed + mixes.map { it.asPlaylist() } + playlists.orEmpty()) { item ->
                        TextButton(onClick = { choose(item) }, modifier = Modifier.fillMaxWidth()) {
                            Column(Modifier.fillMaxWidth()) {
                                Text(item.title)
                                Text(listOfNotNull(item.source.takeIf { it in CheckPlan.sources }?.let { sourceName(it) },
                                    item.count.takeIf { it > 0 }?.toString()).joinToString(" · "), style = small)
                            }
                        }
                    }
                    if (playlists == null) item { Text(if (error) "Не удалось загрузить плейлисты" else "Загрузка…") }
                }
            },
            confirmButton = { TextButton(onClick = { picking = false }) { Text("Закрыть") } },
        )
    }

    Text("Автопроверка", style = MaterialTheme.typography.titleSmall)
    if (!progress.running) {
        FilledTonalButton(onClick = { picking = true }, enabled = !saving, modifier = Modifier.fillMaxWidth()) {
            Text("Выбрать список · ${list?.title ?: "По сервисам"}")
        }
        Text(if (ordered) "Пройдём список с начала по порядку, включая повторы. Недоступные треки пропустим."
            else "Чередуем сервисы. Короткие списки повторяются по кругу.", style = small, color = NyaoColors.Muted)
        when {
            saving -> Text("Экономия трафика включена. Для проверки подключись к безлимитной сети.", style = small)
            failed -> TextButton(onClick = { selectedList = null; failed = false; picking = true }) { Text("Не удалось загрузить. Выбрать снова") }
            list != null && list.id != "queue" && loaded == null -> Text("Загружаю список…")
            sources.isEmpty() -> Text(if (cached == null) "Читаю медиатеку…" else "Нет доступных треков. Выбери другой список.", style = small)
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
                if (!ordered) {
                    if (canCompare) {
                        FilterChip(selected = comparing, onClick = { compare = !compare },
                            label = { Text("Сравнить переходы в Spotify") })
                        if (comparing) Text("После каждого сервиса запускаем Spotify. Набор треков Spotify одинаковый для каждого сервиса.",
                            style = small, color = NyaoColors.Muted)
                    }
                    Text(if (comparing) "Запусков Spotify после каждого сервиса" else "Запусков на сервис", style = small, color = NyaoColors.Muted)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        CheckPlan.counts.forEach { n ->
                            FilterChip(selected = n == count, onClick = { count = n }, label = { Text("$n") })
                        }
                    }
                }
                Text("Слушать каждый трек", style = small, color = NyaoColors.Muted)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    CheckPlan.durations.forEach { ms ->
                        FilterChip(selected = duration == ms, onClick = { duration = ms },
                            label = { Text(if (ms < 1000) "Быстро" else "${ms / 1000} с") })
                    }
                }
                val seconds = duration * plan.size / 1000
                Text("Музыка · ${seconds / 60} мин ${seconds % 60} с + загрузка. Экран останется включённым.",
                    style = small, color = NyaoColors.Muted)
                if (plan.size > 200) Text("В JSON останутся последние 200 попыток.", style = small)
                if (metered) Text("Сеть лимитная. На проверку уйдёт трафик.", style = small, color = MaterialTheme.colorScheme.error)
                Button(
                    onClick = { checker?.start(plan, duration) },
                    enabled = checker != null && plan.isNotEmpty(),
                    modifier = Modifier.fillMaxWidth(),
                ) { Text("Запустить · ${plan.size}") }
            }
        }
    } else {
        progress.track?.let { track ->
            Text(if (progress.playing) "Сейчас играет" else "Загружаю…", style = small, color = NyaoColors.Muted)
            Text(track.title, style = MaterialTheme.typography.titleMedium)
            Text(track.artist, style = MaterialTheme.typography.bodyMedium)
        }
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
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        FilterChip(selected = !byRoute, onClick = { byRoute = false }, label = { Text("По сервисам") })
        FilterChip(selected = byRoute, onClick = { byRoute = true }, label = { Text("По переходам") })
    }
    val groups = remember(rows, byRoute) {
        if (byRoute) PlaybackPerformance.transitions(rows) else PlaybackPerformance.groups(rows)
    }
    if (byRoute) Text(if (groups.isEmpty()) "Пока нет переходов между треками."
        else "Пауза Spotify считается от подтверждённой паузы SDK до выбора трека. Если начало неизвестно, замер пропускаем.",
        style = small, color = NyaoColors.Muted)
    for (group in groups) {
        Column(
            Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceContainerHigh, RoundedCornerShape(18.dp)).padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(if (byRoute) group.transitionTitle else group.title, style = MaterialTheme.typography.labelLarge)
            if (graph) PerformanceBars(group)
            Text(if (byRoute) group.transitionDetails() else group.details(), style = small, color = NyaoColors.Text)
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
