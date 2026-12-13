package org.nyao.music.ui.screens

import org.nyao.music.ui.Haptics
import androidx.compose.foundation.basicMarquee

import org.nyao.music.ui.components.NyaoIcons

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.withFrameNanos
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import org.nyao.music.ui.components.bouncy
import org.nyao.music.ui.components.appear
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import androidx.media3.common.Player
import org.nyao.music.data.Repo
import org.nyao.music.data.SOURCE_YA
import org.nyao.music.data.formatTime
import org.nyao.music.playback.PlayerConnection
import org.nyao.music.ui.AppModel
import org.nyao.music.ui.components.Cover
import org.nyao.music.ui.components.CoverPalette
import org.nyao.music.ui.components.PolarShape
import org.nyao.music.ui.components.SourceTag
import org.nyao.music.ui.components.WavyProgress
import org.nyao.music.ui.components.rememberCoverPalette
import org.nyao.music.ui.theme.tabular
import org.nyao.music.ui.theme.Look
import org.nyao.music.ui.theme.coverShape
import org.nyao.music.ui.theme.playButtonShape
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.rememberCoroutineScope
import kotlinx.coroutines.launch

/**
 * «Сейчас играет» по макету: обложка-«гребешок», заголовок Unbounded, лайк-печенька,
 * волнистый прогресс, группа кнопок, панель инструментов и «Далее» снизу. Цвета — из обложки.
 */
@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
fun NowPlayingScreen(model: AppModel, asPane: Boolean, onClose: () -> Unit) {
    val current by PlayerConnection.current.collectAsState()
    val playing by PlayerConnection.playing.collectAsState()
    val buffering by PlayerConnection.buffering.collectAsState()
    val queue by PlayerConnection.queue.collectAsState()
    val index by PlayerConnection.index.collectAsState()
    val liked by Repo.liked.collectAsState()
    val label by Repo.queueLabel.collectAsState()
    val mode by Repo.mode.collectAsState()
    val sleep by PlayerConnection.sleep.collectAsState()
    val t = current ?: return
    // эфир Яндекс Радио: вместо трека — станция, сверху то, что звучит сейчас (если станция сообщает)
    val live = t.source == org.nyao.music.data.SOURCE_LIVE
    val onAirList by org.nyao.music.data.YandexRadio.recent.collectAsState()
    val onAir = if (live) org.nyao.music.data.YandexRadio.nowOf(onAirList) else null
    val onAirYa = onAir?.let { onAirTrack(it) }
    val pal = rememberCoverPalette(onAir?.cover ?: t.cover)
    var showLyrics by remember { mutableStateOf(false) }
    var showInfo by remember { mutableStateOf(false) }
    val repeat by PlayerConnection.repeat.collectAsState()
    val shuffle by PlayerConnection.shuffle.collectAsState()
    val nextList by PlayerConnection.upNext.collectAsState()
    val playedList by PlayerConnection.played.collectAsState()
    val mono = Look.current.mono
    val liquidControls = Look.current.glass &&
        Repo.cloud.user.collectAsState().value?.dev == true &&
        Repo.prefs.settings.collectAsState().value.devGlassControls
    val listState = rememberLazyListState()
    val scope = rememberCoroutineScope()

    var pos by remember { mutableLongStateOf(0L) }
    var dur by remember { mutableLongStateOf(0L) }
    LaunchedEffect(t.id) {
        while (true) {
            pos = PlayerConnection.positionMs()
            dur = PlayerConnection.durationMs()
            delay(250)
        }
    }
    val isLiked = (if (live) onAirYa?.id else t.id)?.let { it in liked } == true
    // в плеере — только ближайшие 5, вся очередь (и то, что уже играло) — в шторке
    val upNext = nextList.take(5)
    val playedCount = playedList.count { it.id != t.id }
    val wave = mode == Repo.Mode.WAVE
    var queueOpen by remember { mutableStateOf(false) }

    Box(Modifier.fillMaxSize().background(pal.background)) {
    LiveBackdrop(pal, playing)
    LazyColumn(
        Modifier.fillMaxSize(),
        state = listState,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        item {
            Row(Modifier.fillMaxWidth().statusBarsPadding().padding(horizontal = 8.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                if (!asPane) IconButton(onClick = onClose) { Icon(NyaoIcons.KeyboardArrowDown, "Свернуть", tint = pal.onContainer, modifier = Modifier.size(28.dp)) }
                else Spacer(Modifier.size(48.dp))
                Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("ИГРАЕТ ИЗ", style = MaterialTheme.typography.labelSmall, color = pal.sub)
                    Text(label.ifEmpty { "Очередь" }, style = MaterialTheme.typography.titleSmall, color = pal.onContainer, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                IconButton(onClick = { model.connectOpen = true }) { Icon(NyaoIcons.Devices, "Устройства и «Слушать вместе»", tint = pal.onContainer) }
            }
        }
        item {
            Box(Modifier.padding(horizontal = 32.dp, vertical = 12.dp).widthIn(max = 400.dp).fillMaxWidth().aspectRatio(1f)) {
                // На паузе обложка чуть уменьшается, при смене трека — уезжает в сторону
                val coverScale by animateFloatAsState(if (playing) 1f else 0.88f, spring(dampingRatio = 0.55f, stiffness = 220f), label = "coverScale")
                AnimatedContent(
                    t,
                    transitionSpec = {
                        val dir = Haptics.skipDir.also { Haptics.skipDir = 1 }
                        (slideInHorizontally(spring(dampingRatio = 0.8f, stiffness = 300f)) { dir * it / 2 } + fadeIn() + scaleIn(initialScale = 0.85f)) togetherWith
                            (slideOutHorizontally(spring(dampingRatio = 0.9f, stiffness = 300f)) { -dir * it / 2 } + fadeOut() + scaleOut(targetScale = 0.85f))
                    },
                    contentKey = { it.id },
                    label = "cover",
                ) { tr ->
                    // эфир: обложка трека, который звучит; не загрузилась или трека нет — логотип станции на её цвете
                    val station = if (live) org.nyao.music.data.YandexRadio.stationOf(tr) else null
                    // двойной тап по обложке — лайк (в эфире — трек, который звучит, если он из Яндекс Музыки)
                    var heart by remember { mutableStateOf(0) }
                    val likeTarget = if (live) onAir?.let { onAirTrack(it) } else tr
                    Box(Modifier.fillMaxSize().pointerInput(likeTarget?.id) {
                        detectTapGestures(onDoubleTap = {
                            val target = likeTarget ?: return@detectTapGestures
                            if (target.id !in Repo.liked.value) model.like(target, true)
                            heart++
                        })
                    }) {
                        Cover(if (live) onAir?.cover ?: tr.cover else tr.cover, Modifier.fillMaxSize().graphicsLayer { scaleX = coverScale; scaleY = coverScale }, if (mono) coverShape(32.dp) else PolarShape(12, 0.035f),
                            bg = station?.let { Color(it.bg) }, fallback = if (live) tr.cover else null)
                        HeartBurst(heart, Modifier.align(Alignment.Center))
                    }
                }
            }
        }
        item {
            Row(Modifier.fillMaxWidth().widthIn(max = 520.dp).padding(start = 24.dp, end = 16.dp, top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                // длинное название бежит строкой; нажатие — «О треке» со всеми данными
                Column(Modifier.weight(1f).clip(RoundedCornerShape(12.dp)).clickable { showInfo = true }) {
                    AnimatedContent(if (live) onAir?.title ?: t.title else t.title, transitionSpec = { (slideInVertically { it / 2 } + fadeIn()) togetherWith (slideOutVertically { -it / 2 } + fadeOut()) }, label = "title") { title ->
                        Text(
                            title,
                            style = MaterialTheme.typography.headlineMedium,
                            color = pal.onContainer,
                            maxLines = 1,
                            modifier = Modifier.basicMarquee(iterations = Int.MAX_VALUE, initialDelayMillis = 1500, velocity = 40.dp),
                        )
                    }
                    Text(
                        if (live) onAir?.let { "${it.artist} · ${t.title}" } ?: t.artist
                        else t.artist + if (t.album.isNotEmpty()) " · ${t.album}" else "",
                        style = MaterialTheme.typography.bodyLarge,
                        color = pal.accent,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        modifier = Modifier.basicMarquee(iterations = Int.MAX_VALUE, initialDelayMillis = 2500, velocity = 30.dp),
                    )
                }
                LikeCookie(isLiked, pal) { (if (live) onAirYa else t)?.let { model.like(it, !isLiked) } ?: model.message("Станция не сообщает, что играет") }
            }
        }
        item {
            Row(Modifier.fillMaxWidth().padding(start = 24.dp, top = 12.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(
                    Modifier.height(30.dp).clip(RoundedCornerShape(15.dp)).background(pal.surface).padding(start = 4.dp, end = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    val subs by org.nyao.music.data.Repo.substitutes.collectAsState()
                    val sub = subs[t.id]
                    if (live) {
                        Box(Modifier.padding(start = 8.dp).size(7.dp).clip(CircleShape).background(androidx.compose.ui.graphics.Color(0xFFFF4D4D)))
                        Text("Прямой эфир · ${t.album.removePrefix("Эфир · ")}", style = MaterialTheme.typography.bodySmall, color = pal.onContainer)
                    } else org.nyao.music.ui.components.TrackSourceTag(t)
                    if (!live) Text(
                        if (sub != null) "из ${org.nyao.music.data.sourceName(t.source, genitive = true)} → ${org.nyao.music.data.sourceName(sub.source)}"
                        else "из ${org.nyao.music.data.sourceName(t.source, genitive = true)}",
                        style = MaterialTheme.typography.bodySmall, color = pal.onContainer,
                    )
                }
            }
        }
        item {
            if (live) Row(Modifier.fillMaxWidth().widthIn(max = 560.dp).padding(horizontal = 24.dp, vertical = 18.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("В эфире", style = MaterialTheme.typography.labelLarge, color = pal.accent, modifier = Modifier.weight(1f))
                Text("‹ › листают станции", style = MaterialTheme.typography.bodySmall, color = pal.sub)
            } else Column(Modifier.fillMaxWidth().widthIn(max = 560.dp).padding(horizontal = 20.dp, vertical = 14.dp)) {
                WavyProgress(
                    progress = if (dur > 0) pos.toFloat() / dur else 0f,
                    playing = playing,
                    onSeek = { f -> PlayerConnection.seekTo((f * dur).toLong()) },
                    tickEvery = if (dur > 0) (10_000f / dur).coerceIn(0.01f, 0.25f) else 0f,
                    color = pal.accent,
                    trackColor = pal.container.copy(alpha = 0.7f),
                    wavy = !mono,
                )
                Row(Modifier.padding(top = 4.dp)) {
                    Text(formatTime((pos / 1000).toInt()), style = MaterialTheme.typography.bodySmall.tabular, color = pal.sub, modifier = Modifier.weight(1f))
                    Text(formatTime((dur / 1000).toInt()), style = MaterialTheme.typography.bodySmall.tabular, color = pal.sub)
                }
            }
        }
        // Группа кнопок: «Играть» шире и меняет форму. В Mono — белая кнопка в выбранной форме между двумя круглыми
        if (liquidControls) item {
            GlassControls(
                pal, playing, buffering, canSeek = !live && dur > 0L,
                previous = { Haptics.skip(-1); PlayerConnection.prev() },
                toggle = { Haptics.tap(); PlayerConnection.toggle() },
                next = { Haptics.skip(1); PlayerConnection.next() },
                seek = { delta ->
                    val duration = PlayerConnection.durationMs()
                    if (duration > 0L) {
                        Haptics.tap()
                        PlayerConnection.seekTo((PlayerConnection.positionMs() + delta).coerceIn(0L, duration))
                    }
                },
            )
        } else if (mono) item {
            Row(
                Modifier.fillMaxWidth().widthIn(max = 560.dp).padding(horizontal = 20.dp),
                horizontalArrangement = Arrangement.spacedBy(28.dp, Alignment.CenterHorizontally),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    Modifier.size(64.dp).bouncy().clip(CircleShape).background(pal.surface).clickable { Haptics.skip(-1); PlayerConnection.prev() },
                    contentAlignment = Alignment.Center,
                ) { Icon(NyaoIcons.SkipPrevious, "Предыдущий", tint = pal.onContainer, modifier = Modifier.size(30.dp)) }
                Box(
                    Modifier.size(92.dp).bouncy().clip(playButtonShape(playing)).background(pal.accent).clickable { Haptics.tap(); PlayerConnection.toggle() },
                    contentAlignment = Alignment.Center,
                ) {
                    if (buffering && !playing) CircularProgressIndicator(color = pal.onAccent, modifier = Modifier.size(30.dp), strokeWidth = 3.dp)
                    else Icon(if (playing) NyaoIcons.Pause else NyaoIcons.PlayArrow, if (playing) "Пауза" else "Играть", tint = pal.onAccent, modifier = Modifier.size(40.dp))
                }
                Box(
                    Modifier.size(64.dp).bouncy().clip(CircleShape).background(pal.surface).clickable { Haptics.skip(1); PlayerConnection.next() },
                    contentAlignment = Alignment.Center,
                ) { Icon(NyaoIcons.SkipNext, "Следующий", tint = pal.onContainer, modifier = Modifier.size(30.dp)) }
            }
        } else item {
            val playWeight by animateFloatAsState(if (playing) 2.2f else 1.6f, spring(dampingRatio = 0.65f), label = "pw")
            val playRadius by animateFloatAsState(if (playing) 20f else 40f, spring(dampingRatio = 0.65f), label = "pr")
            Row(Modifier.fillMaxWidth().widthIn(max = 560.dp).padding(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Box(
                    Modifier.weight(1f).height(80.dp).bouncy().clip(RoundedCornerShape(28.dp, 12.dp, 12.dp, 28.dp)).background(pal.container).clickable { Haptics.skip(-1); PlayerConnection.prev() },
                    contentAlignment = Alignment.Center,
                ) { Icon(NyaoIcons.SkipPrevious, "Предыдущий", tint = pal.onContainer, modifier = Modifier.size(32.dp)) }
                Box(
                    Modifier.weight(playWeight).height(80.dp).bouncy().clip(RoundedCornerShape(playRadius.dp)).background(pal.accent).clickable { Haptics.tap(); PlayerConnection.toggle() },
                    contentAlignment = Alignment.Center,
                ) {
                    if (buffering && !playing) CircularProgressIndicator(color = pal.onAccent, modifier = Modifier.size(30.dp), strokeWidth = 3.dp)
                    else Icon(if (playing) NyaoIcons.Pause else NyaoIcons.PlayArrow, if (playing) "Пауза" else "Играть", tint = pal.onAccent, modifier = Modifier.size(38.dp))
                }
                Box(
                    Modifier.weight(1f).height(80.dp).bouncy().clip(RoundedCornerShape(12.dp, 28.dp, 28.dp, 12.dp)).background(pal.container).clickable { Haptics.skip(1); PlayerConnection.next() },
                    contentAlignment = Alignment.Center,
                ) { Icon(NyaoIcons.SkipNext, "Следующий", tint = pal.onContainer, modifier = Modifier.size(32.dp)) }
            }
        }
        // Панель инструментов
        item {
            var sleepMenu by remember { mutableStateOf(false) }
            val sleepLabel by PlayerConnection.sleepLabel.collectAsState()
            val canDislike = !live && (wave || mode == Repo.Mode.RADIO)
            val tools: @Composable androidx.compose.foundation.layout.RowScope.() -> Unit = {
                Tool(NyaoIcons.FormatQuote, "Текст", showLyrics, pal, enabled = !live) {
                    showLyrics = !showLyrics
                }
                Tool(NyaoIcons.QueueMusic, "Очередь", queueOpen, pal) { queueOpen = true }
                Tool(NyaoIcons.Shuffle, if (shuffle) "Перемешивание включено" else "Перемешать", shuffle, pal, enabled = !wave && !live) { PlayerConnection.toggleShuffle() }
                Tool(
                    if (repeat == Player.REPEAT_MODE_ONE) NyaoIcons.RepeatOne else NyaoIcons.Repeat,
                    when (repeat) {
                        Player.REPEAT_MODE_ONE -> "Повтор трека"
                        Player.REPEAT_MODE_ALL -> "Повтор плейлиста"
                        else -> "Повтор выключен"
                    },
                    repeat != Player.REPEAT_MODE_OFF,
                    pal,
                ) { PlayerConnection.cycleRepeat() }
            }
            Box(Modifier.padding(vertical = if (liquidControls) 4.dp else 16.dp), contentAlignment = Alignment.CenterEnd) {
                if (liquidControls) {
                    GlassTools(
                        pal, playing, sleep,
                        listOf(
                            GlassAction(if (sleep) "Таймер $sleepLabel" else "Таймер сна", NyaoIcons.Bedtime) { sleepMenu = true },
                            if (canDislike) GlassAction("Не нравится", NyaoIcons.Block) { model.dislike() }
                            else GlassAction("Устройства", NyaoIcons.Devices) { model.connectOpen = true },
                            GlassAction("О треке", NyaoIcons.Info) { showInfo = true },
                        ),
                        tools,
                    )
                } else {
                    Row(Modifier.fillMaxWidth().widthIn(max = 560.dp).padding(horizontal = 12.dp), horizontalArrangement = Arrangement.SpaceEvenly) {
                        tools()
                        Tool(NyaoIcons.Block, "Не нравится", false, pal, enabled = canDislike) { model.dislike() }
                        Tool(NyaoIcons.Bedtime, if (sleep) "Таймер сна: $sleepLabel" else "Таймер сна", sleep, pal) { sleepMenu = true }
                    }
                }
                Box {
                    androidx.compose.material3.DropdownMenu(expanded = sleepMenu, onDismissRequest = { sleepMenu = false }) {
                        if (sleep) Text("Пауза $sleepLabel", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
                        listOf(15, 30, 45, 60, 90).forEach { m ->
                            androidx.compose.material3.DropdownMenuItem(text = { Text("Через $m мин") }, onClick = {
                                sleepMenu = false; PlayerConnection.startSleep(m); model.message("Пауза через $m минут")
                            })
                        }
                        androidx.compose.material3.DropdownMenuItem(text = { Text("После этого трека") }, onClick = {
                            sleepMenu = false; PlayerConnection.startSleep(0); model.message("Пауза после этого трека")
                        })
                        if (sleep) androidx.compose.material3.DropdownMenuItem(text = { Text("Выключить таймер") }, onClick = {
                            sleepMenu = false; PlayerConnection.stopSleep(); model.message("Таймер сна выключен")
                        })
                    }
                }
            }
        }
        if (showLyrics) item { LyricsPanel(t, pos, pal) }
        // Очередь целиком: что дальше, а ниже — что уже играло (можно переиграть или лайкнуть)
        item {
            Row(
                Modifier.fillMaxWidth().widthIn(max = 560.dp).padding(start = 28.dp, end = 20.dp, top = 4.dp, bottom = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("ДАЛЕЕ", style = MaterialTheme.typography.labelSmall, color = pal.sub, modifier = Modifier.weight(1f))
                if (nextList.isNotEmpty()) Text(if (nextList.size >= 50) "50+" else nextList.size.toString(), style = MaterialTheme.typography.labelSmall, color = pal.sub)
            }
        }
        if (upNext.isEmpty()) item {
            Text(
                if (wave) "Волна подбирает следующий трек…" else "Дальше ничего нет",
                style = MaterialTheme.typography.bodyMedium,
                color = pal.sub,
                modifier = Modifier.fillMaxWidth().widthIn(max = 560.dp).padding(horizontal = 28.dp, vertical = 8.dp),
            )
        }
        itemsIndexed(upNext, key = { _, p -> "n${p.first}" }) { i, (queueIndex, q) ->
            QueueRow(model, q, q.id in liked, groupShape(i, upNext.size), pal, past = false, onPlay = { PlayerConnection.playAt(queueIndex) }) { close ->
                androidx.compose.material3.DropdownMenuItem(text = { Text("Играть следующим") }, onClick = { close(); PlayerConnection.move(queueIndex, index + 1) })
                if (queueIndex > index + 1) androidx.compose.material3.DropdownMenuItem(text = { Text("Выше") }, onClick = { close(); PlayerConnection.move(queueIndex, queueIndex - 1) })
                if (queueIndex < queue.size - 1) androidx.compose.material3.DropdownMenuItem(text = { Text("Ниже") }, onClick = { close(); PlayerConnection.move(queueIndex, queueIndex + 1) })
                androidx.compose.material3.DropdownMenuItem(text = { Text("Убрать из очереди") }, onClick = { close(); PlayerConnection.removeAt(queueIndex) })
                androidx.compose.material3.DropdownMenuItem(text = { Text("Похожее · радио по треку") }, onClick = { close(); PlayerConnection.startRadio(q) })
                if (Repo.cloud.loggedIn) androidx.compose.material3.DropdownMenuItem(text = { Text("Отправить другу") }, onClick = { close(); org.nyao.music.playback.Friends.shareRequest.value = q })
            }
        }
        // вся очередь — отдельной кнопкой, как в Spotify
        if (nextList.size > upNext.size || playedCount > 0) item {
            Box(Modifier.fillMaxWidth().widthIn(max = 560.dp).padding(top = 12.dp), contentAlignment = Alignment.Center) {
                Row(
                    Modifier.bouncy().clip(RoundedCornerShape(22.dp)).background(pal.surface).clickable { queueOpen = true }
                        .padding(horizontal = 20.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Icon(NyaoIcons.QueueMusic, null, tint = pal.onContainer, modifier = Modifier.size(20.dp))
                    Text(
                        "Вся очередь" + if (nextList.size > upNext.size) " · ${if (nextList.size >= 50) "50+" else nextList.size}" else "",
                        style = MaterialTheme.typography.labelLarge,
                        color = pal.onContainer,
                    )
                }
            }
        }
        item { Spacer(Modifier.navigationBarsPadding().height(28.dp)) }
    }
    }
    if (queueOpen) QueueSheet(model, pal) { queueOpen = false }
    if (showInfo) TrackInfoSheet(model, t) { showInfo = false }
}

private fun groupShape(i: Int, size: Int) = when {
    size == 1 -> RoundedCornerShape(28.dp)
    i == 0 -> RoundedCornerShape(28.dp, 28.dp, 6.dp, 6.dp)
    i == size - 1 -> RoundedCornerShape(6.dp, 6.dp, 28.dp, 28.dp)
    else -> RoundedCornerShape(6.dp)
}

/** Строка очереди: обложка, название, лайк и меню. Сыгранные — приглушены, но живые */
@Composable
private fun QueueRow(
    model: AppModel,
    q: org.nyao.music.data.Track,
    liked: Boolean,
    shape: androidx.compose.ui.graphics.Shape,
    pal: CoverPalette,
    past: Boolean,
    onPlay: () -> Unit,
    menu: @Composable (close: () -> Unit) -> Unit,
) {
    Row(
        Modifier.padding(horizontal = 12.dp, vertical = 1.5.dp).fillMaxWidth().widthIn(max = 560.dp).bouncy().clip(shape).background(pal.surface)
            .clickable(onClick = onPlay).padding(start = 14.dp, end = 4.dp, top = 10.dp, bottom = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.graphicsLayer { alpha = if (past) 0.55f else 1f }) { Cover(q.cover, Modifier.size(44.dp), RoundedCornerShape(12.dp)) }
        Column(Modifier.weight(1f)) {
            Text(q.title, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleSmall, color = if (past) pal.onContainer.copy(alpha = 0.6f) else pal.onContainer)
            Text(q.artist, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall, color = pal.sub.copy(alpha = if (past) 0.7f else 1f))
        }
        org.nyao.music.ui.components.DownloadedMark(q)
        org.nyao.music.ui.components.TrackSourceTag(q)
        IconButton(onClick = { model.like(q, !liked) }, modifier = Modifier.size(40.dp)) {
            Icon(if (liked) NyaoIcons.Favorite else NyaoIcons.FavoriteBorder, if (liked) "Убрать из «Мне нравится»" else "Нравится", tint = if (liked) pal.accent else pal.sub, modifier = Modifier.size(20.dp))
        }
        Box {
            var open by remember { mutableStateOf(false) }
            IconButton(onClick = { open = true }, modifier = Modifier.size(36.dp)) { Icon(NyaoIcons.MoreVert, "Ещё", tint = pal.sub) }
            androidx.compose.material3.DropdownMenu(expanded = open, onDismissRequest = { open = false }) { menu { open = false } }
        }
    }
}

/** Ссылка на трек в его сервисе */
private fun trackLink(t: org.nyao.music.data.Track): String = when (t.source) {
    org.nyao.music.data.SOURCE_YA -> if (t.albumId != null) "https://music.yandex.ru/album/${t.albumId}/track/${t.srcId}" else "https://music.yandex.ru/track/${t.srcId}"
    org.nyao.music.data.SOURCE_SC -> "https://soundcloud.com/search/sounds?q=" + android.net.Uri.encode("${t.artist} ${t.title}")
    org.nyao.music.data.SOURCE_VK -> "https://vk.com/audio${t.srcId}"
    org.nyao.music.data.SOURCE_SP -> "https://open.spotify.com/track/${t.srcId}"
    else -> "https://music.youtube.com/watch?v=${t.srcId}"
}

/** «О треке»: свойства трека и действия списком — как меню Android. Для эфира — свой набор: трек из эфира и станция */
@OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)
@Composable
private fun TrackInfoSheet(model: AppModel, t: org.nyao.music.data.Track, onClose: () -> Unit) {
    if (t.source == org.nyao.music.data.SOURCE_LIVE) return StationInfoSheet(model, t, onClose)
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val clip = androidx.compose.ui.platform.LocalClipboardManager.current
    var details by remember(t.id) { mutableStateOf<org.nyao.music.data.TrackDetails?>(null) }
    var showId by remember(t.id) { mutableStateOf(false) }
    androidx.compose.runtime.LaunchedEffect(t.id) { details = Repo.trackDetails(t) }
    androidx.compose.material3.ModalBottomSheet(onDismissRequest = onClose) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(androidx.compose.foundation.rememberScrollState()).padding(bottom = 16.dp).navigationBarsPadding(),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            SheetHeader(t.cover, t.title, t.artist)
            Column(Modifier.padding(horizontal = 24.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                InfoRow("Альбом", t.album)
                InfoRow("Длительность", if (t.duration > 0) org.nyao.music.data.formatTime(t.duration) else "")
                InfoRow("Сервис", org.nyao.music.data.sourceName(t.source))
                InfoRow("Год", details?.year?.toString().orEmpty())
                InfoRow("Жанр", details?.genre.orEmpty())
                InfoRow("Лейбл", details?.label.orEmpty())
                InfoRow("Номер в альбоме", details?.position.orEmpty())
                InfoRow("Прослушиваний", details?.plays?.let { java.text.NumberFormat.getInstance(java.util.Locale("ru")).format(it) }.orEmpty())
                InfoRow("Возраст", if (details?.explicit == true) "18+" else "")
                // ID — для отладки: долгое нажатие на «Скопировать название»
                if (showId) InfoRow("ID в сервисе", t.srcId)
            }
            androidx.compose.material3.HorizontalDivider(Modifier.padding(horizontal = 24.dp), color = MaterialTheme.colorScheme.outlineVariant)
            Column {
                ActionRow(NyaoIcons.Waves, "Похожее на этот трек") { onClose(); model.nowPlayingOpen = false; model.startSimilar(t) }
                ActionRow(NyaoIcons.Person, "Перейти к исполнителю") { onClose(); model.openArtist(t) }
                model.albumOf(t)?.let { al ->
                    ActionRow(NyaoIcons.Album, "Открыть альбом") { onClose(); model.nowPlayingOpen = false; model.go(org.nyao.music.ui.Route.PlaylistPage(al)) }
                }
                ActionRow(NyaoIcons.Share, "Поделиться ссылкой") {
                    // ссылка на сайт: у кого есть Nyao — откроется сразу, нет нужного сервиса — найдёт копию
                    shareText(ctx, "${t.artist} — ${t.title}\n${org.nyao.music.playback.Together.trackLink(t)}", "Поделиться треком")
                }
                if (Repo.cloud.loggedIn) ActionRow(NyaoIcons.Send, "Отправить другу в Nyao") { onClose(); org.nyao.music.playback.Friends.shareRequest.value = t }
                ActionRow(NyaoIcons.ContentCopy, "Скопировать название", onLongClick = { showId = !showId }) {
                    clip.setText(androidx.compose.ui.text.AnnotatedString("${t.artist} — ${t.title}"))
                    model.message("Название скопировано")
                }
                ActionRow(NyaoIcons.OpenInNew, "Открыть в ${if (t.source == org.nyao.music.data.SOURCE_YA) "Яндекс Музыке" else org.nyao.music.data.sourceName(t.source)}") {
                    openUrl(ctx, trackLink(t))
                }
            }
        }
    }
}

/** Эфир: сверху — что звучит сейчас (если станция сообщает), ниже — станция; действия для трека и станции */
@OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)
@Composable
private fun StationInfoSheet(model: AppModel, t: org.nyao.music.data.Track, onClose: () -> Unit) {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val clip = androidx.compose.ui.platform.LocalClipboardManager.current
    val recent by org.nyao.music.data.YandexRadio.recent.collectAsState()
    val settings by Repo.prefs.settings.collectAsState()
    val liked by Repo.liked.collectAsState()
    val st = org.nyao.music.data.YandexRadio.stationOf(t)
    val slug = t.srcId.substringBefore('/')
    val now = org.nyao.music.data.YandexRadio.nowOf(recent)
    val yaTrack = now?.let { onAirTrack(it) }
    val fav = slug in settings.radioFavs
    androidx.compose.material3.ModalBottomSheet(onDismissRequest = onClose) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(androidx.compose.foundation.rememberScrollState()).padding(bottom = 16.dp).navigationBarsPadding(),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            if (now != null) SheetHeader(now.cover ?: t.cover, now.title, now.artist.ifBlank { t.title })
            else SheetHeader(t.cover, t.title, st?.desc.orEmpty(), bg = st?.let { Color(it.bg) })
            Column(Modifier.padding(horizontal = 24.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                InfoRow("Станция", t.title)
                InfoRow("Поток", st?.streams?.firstOrNull { it.slug == org.nyao.music.data.YandexRadio.streamOf(t) }?.name.orEmpty().ifBlank { t.album.removePrefix("Эфир · ") })
                InfoRow("Сервис", org.nyao.music.data.sourceName(t.source))
                if (st != null && st.listeners > 0) InfoRow("Слушают", "%,d".format(st.listeners).replace(',', ' '))
            }
            androidx.compose.material3.HorizontalDivider(Modifier.padding(horizontal = 24.dp), color = MaterialTheme.colorScheme.outlineVariant)
            Column {
                if (yaTrack != null) {
                    val on = yaTrack.id in liked
                    ActionRow(NyaoIcons.PlayArrow, "Слушать трек целиком") {
                        onClose()
                        org.nyao.music.playback.PlayerConnection.playList(listOf(yaTrack), 0, "Из эфира «${t.title}»")
                    }
                    ActionRow(if (on) NyaoIcons.Favorite else NyaoIcons.FavoriteBorder, if (on) "Убрать из «Мне нравится»" else "Нравится — в Яндекс Музыку") { model.like(yaTrack, !on) }
                    ActionRow(NyaoIcons.Waves, "Похожее на этот трек") { onClose(); model.nowPlayingOpen = false; model.startSimilar(yaTrack) }
                }
                if (now != null) ActionRow(NyaoIcons.ContentCopy, "Скопировать название трека") {
                    clip.setText(androidx.compose.ui.text.AnnotatedString("${now.artist} — ${now.title}"))
                    model.message("Название скопировано")
                }
                ActionRow(if (fav) NyaoIcons.StarFilled else NyaoIcons.Star, if (fav) "Убрать из моих станций" else "В мои станции") {
                    Repo.prefs.setRadioFavs(if (fav) settings.radioFavs - slug else listOf(slug) + settings.radioFavs)
                }
                ActionRow(NyaoIcons.Share, "Поделиться станцией") {
                    shareText(ctx, "Слушаю «${t.title}» в Nyao Music" + (now?.let { " — сейчас ${it.artist} — ${it.title}" } ?: ""), "Поделиться станцией")
                }
            }
        }
    }
}

@Composable
private fun SheetHeader(cover: String?, title: String, sub: String, bg: Color? = null) {
    Row(Modifier.padding(horizontal = 24.dp), horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
        Cover(cover, Modifier.size(72.dp), RoundedCornerShape(18.dp), bg = bg)
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.titleLarge, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (sub.isNotBlank()) Text(sub, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun InfoRow(label: String, value: String) {
    if (value.isBlank()) return
    Row {
        Text(label, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.width(130.dp))
        Text(value, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
    }
}

/** Строка действия: иконка и подпись во всю ширину — как пункт меню Android */
@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
private fun ActionRow(icon: ImageVector, label: String, onLongClick: (() -> Unit)? = null, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().combinedClickable(onClick = onClick, onLongClick = onLongClick).padding(horizontal = 24.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        Icon(icon, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(label, style = MaterialTheme.typography.bodyLarge)
    }
}

private fun shareText(ctx: android.content.Context, text: String, title: String) {
    runCatching {
        ctx.startActivity(android.content.Intent.createChooser(
            android.content.Intent(android.content.Intent.ACTION_SEND).setType("text/plain").putExtra(android.content.Intent.EXTRA_TEXT, text), title,
        ).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
    }
}

private fun openUrl(ctx: android.content.Context, url: String) {
    runCatching { ctx.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(url)).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)) }
}

/** Сердце, которое вспыхивает по центру обложки при двойном тапе */
@Composable
private fun HeartBurst(key: Int, modifier: Modifier) {
    if (key == 0) return
    val a = remember(key) { androidx.compose.animation.core.Animatable(0f) }
    LaunchedEffect(key) { a.snapTo(0f); a.animateTo(1f, androidx.compose.animation.core.tween(700)) }
    val t = a.value
    val scale = if (t < 0.3f) 0.4f + t / 0.3f * 0.8f else 1.2f - (t - 0.3f) * 0.3f
    val alpha = if (t < 0.6f) 1f else (1f - (t - 0.6f) / 0.4f).coerceAtLeast(0f)
    Icon(NyaoIcons.Favorite, null, tint = Color.White, modifier = modifier.size(96.dp).graphicsLayer { scaleX = scale; scaleY = scale; this.alpha = alpha * 0.92f })
}

/** Лайк-«печенька»: заливается акцентом, когда трек нравится */
@Composable
private fun LikeCookie(liked: Boolean, pal: CoverPalette, onClick: () -> Unit) {
    val depth by animateFloatAsState(if (liked) 0.08f else 0.0f, spring(dampingRatio = 0.5f), label = "like")
    // «Хлопок» при лайке: сердце подпрыгивает и чуть поворачивается
    val pop = remember { androidx.compose.animation.core.Animatable(1f) }
    // Искры: при лайке из «печеньки» разлетаются точки цвета обложки
    val sparks = remember { androidx.compose.animation.core.Animatable(1f) }
    var first by remember { mutableStateOf(true) }
    LaunchedEffect(liked) {
        if (first) {
            first = false
            return@LaunchedEffect
        }
        if (liked) launch { sparks.snapTo(0f); sparks.animateTo(1f, androidx.compose.animation.core.tween(650, easing = androidx.compose.animation.core.FastOutSlowInEasing)) }
        pop.snapTo(if (liked) 1.3f else 0.8f)
        pop.animateTo(1f, spring(dampingRatio = 0.3f, stiffness = 500f))
    }
    Box(contentAlignment = Alignment.Center) {
    androidx.compose.foundation.Canvas(Modifier.size(56.dp)) {
        val t = sparks.value
        if (t >= 1f) return@Canvas
        val r0 = size.minDimension / 2f
        val fly = 30.dp.toPx() * t
        for (i in 0 until 8) {
            val ang = i * (Math.PI * 2 / 8) + 0.35
            val far = if (i % 2 == 0) 1f else 0.7f
            val d = r0 * 0.85f + fly * far
            val c = androidx.compose.ui.geometry.Offset(center.x + (kotlin.math.cos(ang) * d).toFloat(), center.y + (kotlin.math.sin(ang) * d).toFloat())
            drawCircle(pal.accent.copy(alpha = (1f - t).coerceIn(0f, 1f)), radius = (if (i % 2 == 0) 3.5f else 2.5f).dp.toPx() * (1f - t * 0.6f), center = c)
        }
    }
    Box(
        Modifier.size(56.dp).graphicsLayer { scaleX = pop.value; scaleY = pop.value; rotationZ = (pop.value - 1f) * 40f }.bouncy().clip(if (Look.current.mono) CircleShape else PolarShape(9, depth)).background(if (liked) pal.accent else pal.surface).clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(if (liked) NyaoIcons.Favorite else NyaoIcons.FavoriteBorder, if (liked) "Убрать из «Мне нравится»" else "Нравится", tint = if (liked) pal.onAccent else pal.sub)
    }
    }
}

@Composable
private fun Tool(icon: ImageVector, label: String, on: Boolean, pal: CoverPalette, enabled: Boolean = true, onClick: () -> Unit) {
    Box(
        Modifier.width(52.dp).height(44.dp).bouncy().clip(RoundedCornerShape(22.dp)).background(if (on) pal.container else Color.Transparent)
            .clickable(enabled = enabled, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, label, tint = (if (on) pal.onContainer else pal.sub).copy(alpha = if (enabled) 1f else 0.35f))
    }
}


/**
 * Караоке: текущая строка с пословным временем (Nyao LyricLabs). Каждая буква — свой слой: яркость и подъём
 * считаются от времени плеера на каждом кадре прямо при отрисовке, без перестройки экрана. Буква k слова из n букв
 * начинает подниматься, когда пройдено k/n слова, подъём перекрывает соседние буквы — заливка идёт волной.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun KaraokeLine(words: List<org.nyao.music.data.LyricWord>, pal: CoverPalette, modifier: Modifier) {
    val clock = remember { mutableFloatStateOf(PlayerConnection.positionMs() / 1000f) }
    LaunchedEffect(words) {
        while (true) {
            withFrameNanos { }
            clock.floatValue = PlayerConnection.positionMs() / 1000f + 0.04f // чуть раньше звука — глаз успевает за голосом
        }
    }
    val style = MaterialTheme.typography.headlineSmall
    FlowRow(modifier, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
        words.forEach { w ->
            val chars = remember(w.text) { w.text.codePoints().toArray().map { String(Character.toChars(it)) } }
            Row {
                chars.forEachIndexed { k, ch ->
                    Text(ch, style = style, color = pal.accent, modifier = Modifier.graphicsLayer {
                        val n = chars.size
                        val soft = 1.8f
                        val wp = ((clock.floatValue - w.time) / maxOf(0.05, w.end - w.time)).toFloat().coerceIn(0f, 1f)
                        var x = ((wp * (n + soft) - k) / soft).coerceIn(0f, 1f)
                        x = x * x * (3 - 2 * x) // плавно в начале и в конце
                        alpha = 0.4f + 0.6f * x
                        translationY = -x * 0.06f * style.fontSize.toPx()
                    })
                }
            }
        }
    }
}

/**
 * Синхронный текст (Яндекс Музыка, LRCLIB или YouTube Music): текущая строка крупнее и ярче, панель сама прокручивается,
 * тап по строке — перемотка. Долгое нажатие (или кнопка-кавычка) — выбор до четырёх строк для карточки «Поделиться».
 */
@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
private fun LyricsPanel(track: org.nyao.music.data.Track, posMs: Long, pal: CoverPalette) {
    var lyrics by remember(track.id) { mutableStateOf<org.nyao.music.data.Lyrics?>(null) }
    var loading by remember(track.id) { mutableStateOf(true) }
    var picking by remember(track.id) { mutableStateOf(false) }
    var picked by remember(track.id) { mutableStateOf(listOf<Int>()) }
    var sharing by remember { mutableStateOf(false) }
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val scope = rememberCoroutineScope()
    LaunchedEffect(track.id) {
        lyrics = org.nyao.music.data.LyricsApi.find(track)
        loading = false
    }
    val state = rememberLazyListState()
    val l = lyrics
    val sec = posMs / 1000.0
    val currentLine = if (l != null && l.synced) l.lines.indexOfLast { (it.time ?: 0.0) <= sec + 0.3 } else -1
    LaunchedEffect(currentLine) {
        if (currentLine >= 0 && !picking) state.animateScrollToItem((currentLine - 2).coerceAtLeast(0))
    }
    fun pick(i: Int) {
        val line = l?.lines?.getOrNull(i) ?: return
        if (line.text.isBlank()) return
        picking = true
        picked = org.nyao.music.ui.components.LyricCard.toggle(picked, i)
    }
    Box(
        Modifier.padding(horizontal = 12.dp).fillMaxWidth().widthIn(max = 560.dp).height(380.dp).clip(RoundedCornerShape(30.dp)).background(pal.surface),
        contentAlignment = Alignment.Center,
    ) {
        when {
            loading -> CircularProgressIndicator(color = pal.accent)
            l == null -> Text("Текста для этого трека не нашлось", style = MaterialTheme.typography.bodyMedium, color = pal.sub)
            else -> LazyColumn(state = state, modifier = Modifier.fillMaxSize(), contentPadding = androidx.compose.foundation.layout.PaddingValues(top = 24.dp, bottom = if (picking) 84.dp else 24.dp)) {
                itemsIndexed(l.lines) { i, line ->
                    val active = i == currentLine && !picking
                    val past = l.synced && i < currentLine
                    val sel = picking && i in picked
                    val words = line.words
                    val click = Modifier.fillMaxWidth()
                        .then(if (sel) Modifier.padding(horizontal = 10.dp).clip(RoundedCornerShape(16.dp)).background(pal.accent.copy(alpha = 0.18f)) else Modifier)
                        .combinedClickable(
                            onClick = { if (picking) pick(i) else line.time?.let { PlayerConnection.seekTo((it * 1000).toLong()) } },
                            onLongClick = { pick(i) },
                        )
                        .padding(horizontal = if (sel) 12.dp else 22.dp, vertical = 7.dp)
                    if (active && l.synced && words != null) {
                        KaraokeLine(words, pal, click)
                        return@itemsIndexed
                    }
                    Text(
                        line.text.ifEmpty { "♪" },
                        style = if (active) MaterialTheme.typography.headlineSmall else MaterialTheme.typography.titleLarge,
                        color = when {
                            sel -> pal.onContainer
                            picking -> pal.onContainer.copy(alpha = 0.55f)
                            !l.synced -> pal.onContainer
                            active -> pal.accent
                            past -> pal.sub.copy(alpha = 0.5f)
                            else -> pal.onContainer.copy(alpha = 0.75f)
                        },
                        modifier = click,
                    )
                }
                item { Text("Текст: ${l.source}", style = MaterialTheme.typography.labelSmall, color = pal.sub, modifier = Modifier.padding(horizontal = 22.dp, vertical = 16.dp)) }
            }
        }
        if (l != null && l.lines.any { it.text.isNotBlank() }) {
            if (!picking) {
                // кавычка в углу: «сделать карточку со строками»
                IconButton(
                    onClick = { picking = true; picked = if (currentLine >= 0 && l.lines[currentLine].text.isNotBlank()) listOf(currentLine) else emptyList() },
                    modifier = Modifier.align(Alignment.TopEnd).padding(6.dp),
                ) { Icon(NyaoIcons.FormatQuote, "Карточка со строками", tint = pal.sub) }
            } else {
                Row(
                    Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(10.dp).clip(RoundedCornerShape(24.dp)).background(pal.container).padding(start = 18.dp, end = 6.dp, top = 6.dp, bottom = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Text(
                        if (picked.isEmpty()) "Выбери до ${org.nyao.music.ui.components.LyricCard.MAX_LINES} строк подряд" else "Строк: ${picked.size} из ${org.nyao.music.ui.components.LyricCard.MAX_LINES}",
                        style = MaterialTheme.typography.labelLarge, color = pal.onContainer, modifier = Modifier.weight(1f),
                    )
                    androidx.compose.material3.TextButton(onClick = { picking = false; picked = emptyList() }) { Text("Отмена", color = pal.onContainer) }
                    androidx.compose.material3.Button(
                        onClick = {
                            val lines = picked.sorted().mapNotNull { l.lines.getOrNull(it)?.text?.trim()?.takeIf { t -> t.isNotEmpty() } }
                            if (lines.isEmpty() || sharing) return@Button
                            sharing = true
                            scope.launch {
                                runCatching { org.nyao.music.ui.components.LyricCard.share(ctx, track, lines) }
                                    .onFailure { org.nyao.music.playback.PlaybackEvents.emit(it.message ?: "Не получилось сделать карточку") }
                                sharing = false
                                picking = false
                                picked = emptyList()
                            }
                        },
                        enabled = picked.isNotEmpty() && !sharing,
                        colors = androidx.compose.material3.ButtonDefaults.buttonColors(containerColor = pal.accent, contentColor = pal.onAccent),
                    ) { Text(if (sharing) "Рисую…" else "Поделиться") }
                }
            }
        }
    }
}


/**
 * Живой фон плеера: медленно плывущие пятна цветов обложки и лёгкое зерно вместо ровной заливки.
 * На паузе пятна притухают; в Mono — сдержаннее.
 */
@Composable
private fun LiveBackdrop(pal: CoverPalette, playing: Boolean) {
    val mono = Look.current.mono
    val drift = rememberInfiniteTransition(label = "backdrop")
    val a by drift.animateFloat(0f, TAU_F, infiniteRepeatable(tween(29_000, easing = LinearEasing)), label = "a")
    val b by drift.animateFloat(0f, TAU_F, infiniteRepeatable(tween(41_000, easing = LinearEasing)), label = "b")
    val glow by animateFloatAsState(if (playing) 1f else 0.55f, tween(1400), label = "glow")
    val k = glow * (if (mono) 0.5f else 1f)
    val grain = remember { grainTile() }
    androidx.compose.foundation.Canvas(Modifier.fillMaxSize()) {
        val w = size.width
        val h = size.height
        fun blob(c: Color, x: Float, y: Float, r: Float, alpha: Float) {
            val at = androidx.compose.ui.geometry.Offset(x, y)
            drawCircle(androidx.compose.ui.graphics.Brush.radialGradient(listOf(c.copy(alpha = alpha * k), Color.Transparent), center = at, radius = r), radius = r, center = at)
        }
        blob(pal.accent, w * (0.25f + 0.18f * kotlin.math.cos(a)), h * (0.2f + 0.07f * kotlin.math.sin(a)), w * 0.95f, 0.30f)
        blob(pal.container, w * (0.82f + 0.14f * kotlin.math.sin(b)), h * (0.48f + 0.10f * kotlin.math.cos(b)), w * 1.05f, 0.55f)
        blob(pal.accent, w * (0.35f + 0.2f * kotlin.math.sin(a + b)), h * (0.85f + 0.05f * kotlin.math.cos(b)), w * 0.8f, 0.16f)
        drawRect(
            androidx.compose.ui.graphics.ShaderBrush(androidx.compose.ui.graphics.ImageShader(grain, androidx.compose.ui.graphics.TileMode.Repeated, androidx.compose.ui.graphics.TileMode.Repeated)),
            alpha = 0.07f,
        )
    }
}

private const val TAU_F = 6.2831855f

/** Плитка зерна 128×128: светлые и тёмные точки разной прозрачности */
private fun grainTile(): androidx.compose.ui.graphics.ImageBitmap {
    val n = 128
    val rnd = java.util.Random(7)
    val px = IntArray(n * n) {
        val v = rnd.nextInt(256)
        val a = rnd.nextInt(90)
        android.graphics.Color.argb(a, v, v, v)
    }
    val bmp = android.graphics.Bitmap.createBitmap(px, n, n, android.graphics.Bitmap.Config.ARGB_8888)
    return bmp.asImageBitmap()
}
