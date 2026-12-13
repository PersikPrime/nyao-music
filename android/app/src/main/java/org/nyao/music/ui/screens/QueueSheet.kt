package org.nyao.music.ui.screens

import org.nyao.music.ui.components.AppIconButton
import org.nyao.music.ui.components.panel
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.nyao.music.data.Repo
import org.nyao.music.data.Track
import org.nyao.music.playback.PlayerConnection
import org.nyao.music.ui.AppModel
import org.nyao.music.ui.Haptics
import org.nyao.music.ui.components.Cover
import org.nyao.music.ui.components.CoverPalette
import org.nyao.music.ui.components.NyaoIcons
import kotlin.math.abs

/**
 * Вся очередь — шторкой снизу, как в Spotify.
 * Сверху закреплено «Сейчас играет». Список открывается сразу на «Далее»; всё, что уже играло, лежит выше —
 * его видно, только если самому прокрутить вверх. «Далее» можно перетаскивать (за ручку сразу, за строку —
 * долгим нажатием) и смахивать влево, чтобы убрать; убранное можно вернуть.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun QueueSheet(model: AppModel, pal: CoverPalette, onClose: () -> Unit) {
    val current by PlayerConnection.current.collectAsState()
    val index by PlayerConnection.index.collectAsState()
    val nextList by PlayerConnection.upNext.collectAsState()
    val playedList by PlayerConnection.played.collectAsState()
    val shuffle by PlayerConnection.shuffle.collectAsState()
    val playing by PlayerConnection.playing.collectAsState()
    val liked by Repo.liked.collectAsState()
    val label by Repo.queueLabel.collectAsState()
    val t = current
    if (t == null) {
        LaunchedEffect(Unit) { onClose() }
        return
    }
    // прошедшие — от старых к новым: ближе всего к «Далее» то, что играло только что
    val past = remember(playedList, t.id) { playedList.filter { it.id != t.id }.take(50).reversed() }
    val pastCount = remember { past.size }

    // Локальный порядок «Далее»: во время перетаскивания меняется сразу, в плеер уходит, когда отпустишь
    val order = remember { mutableStateListOf<Pair<Int, Track>>().apply { addAll(nextList) } }
    var dragKey by remember { mutableStateOf<Int?>(null) }
    var dragFrom by remember { mutableIntStateOf(-1) }
    var dragOffset by remember { mutableFloatStateOf(0f) }
    var settleOffset by remember { mutableStateOf<Int?>(null) }
    LaunchedEffect(nextList) {
        if (dragKey == null) {
            order.clear()
            order.addAll(nextList)
        }
    }
    val listState = rememberLazyListState(initialFirstVisibleItemIndex = if (pastCount > 0) pastCount + 1 else 0)
    val scope = rememberCoroutineScope()
    var undo by remember { mutableStateOf<Pair<Int, Track>?>(null) }
    LaunchedEffect(undo) {
        if (undo != null) {
            delay(4500)
            undo = null
        }
    }

    fun startDrag(key: Int) {
        if (shuffle) {
            model.message("Выключи перемешивание, чтобы менять порядок")
            return
        }
        dragKey = key
        dragFrom = order.indexOfFirst { it.first == key }
        dragOffset = 0f
        settleOffset = null
        Haptics.threshold()
    }

    fun dragBy(dy: Float) {
        val key = dragKey ?: return
        dragOffset += dy
        val items = listState.layoutInfo.visibleItemsInfo
        val me = items.firstOrNull { it.key == "n$key" } ?: return
        // после перестановки ждём, пока список действительно переложится, иначе строка «скачет» через одну
        if (settleOffset != null) {
            if (me.offset == settleOffset) return
            settleOffset = null
        }
        val center = me.offset + me.size / 2f + dragOffset
        val target = items.firstOrNull {
            val k = it.key as? String ?: return@firstOrNull false
            k.startsWith("n") && k != me.key && center >= it.offset && center < it.offset + it.size
        } ?: return
        val from = order.indexOfFirst { "n${it.first}" == me.key }
        val to = order.indexOfFirst { "n${it.first}" == target.key }
        if (from < 0 || to < 0) return
        order.add(to, order.removeAt(from))
        dragOffset += (me.offset - target.offset).toFloat()
        settleOffset = me.offset
        Haptics.tick()
    }

    fun endDrag() {
        val key = dragKey ?: return
        val to = order.indexOfFirst { it.first == key }
        dragKey = null
        dragOffset = 0f
        settleOffset = null
        Haptics.drop()
        // без перемешивания «Далее» идёт подряд за текущим: позиция в списке = позиция в плеере
        if (to >= 0 && to != dragFrom) PlayerConnection.move(key, index + 1 + to)
    }

    fun remove(pos: Int) {
        val item = order.getOrNull(pos) ?: return
        order.removeAt(pos)
        PlayerConnection.removeAt(item.first)
        undo = item
    }

    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = false)
    ModalBottomSheet(
        onDismissRequest = onClose,
        sheetState = sheet,
        containerColor = pal.background,
        contentColor = pal.onContainer,
    ) {
        Column(Modifier.fillMaxWidth().fillMaxHeight(0.94f)) {
            Row(Modifier.fillMaxWidth().padding(start = 24.dp, end = 16.dp, bottom = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("Очередь", style = MaterialTheme.typography.titleLarge, color = pal.onContainer)
                    if (label.isNotEmpty()) Text("Играет из «$label»", style = MaterialTheme.typography.bodySmall, color = pal.sub, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            // «Сейчас играет» — закреплено, не уезжает вместе со списком
            Text("СЕЙЧАС ИГРАЕТ", style = MaterialTheme.typography.labelSmall, color = pal.sub, modifier = Modifier.padding(start = 28.dp, bottom = 6.dp))
            Row(
                Modifier.padding(horizontal = 12.dp).fillMaxWidth().panel(RoundedCornerShape(28.dp), pal.container)
                    .clickable { Haptics.tap(); PlayerConnection.toggle() }.padding(start = 14.dp, end = 18.dp, top = 10.dp, bottom = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Cover(t.cover, Modifier.size(48.dp), RoundedCornerShape(14.dp))
                Column(Modifier.weight(1f)) {
                    Text(t.title, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleSmall, color = pal.onContainer)
                    Text(t.artist, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall, color = pal.sub)
                }
                Icon(if (playing) NyaoIcons.Pause else NyaoIcons.PlayArrow, if (playing) "Пауза" else "Играть", tint = pal.accent)
            }
            Box(Modifier.weight(1f).fillMaxWidth()) {
                LazyColumn(state = listState, contentPadding = PaddingValues(top = 8.dp, bottom = 96.dp), modifier = Modifier.fillMaxWidth()) {
                    if (past.isNotEmpty()) {
                        item(key = "ph") { SectionLabel("УЖЕ ИГРАЛО", pal) }
                        items(past, key = { "p" + it.id }) { q ->
                            SheetRow(q, q.id in liked, pal, past = true, onPlay = { PlayerConnection.replay(q) }, onLike = { model.like(q, q.id !in liked) })
                        }
                    }
                    item(key = "nh") {
                        val total = nextList.size
                        SectionLabel(
                            "ДАЛЕЕ" + (if (total > 0) " · " + (if (total >= 50) "50+" else total.toString()) else "") + (if (shuffle) " · ПЕРЕМЕШАНО" else ""),
                            pal,
                        )
                    }
                    if (order.isEmpty()) item(key = "empty") {
                        Text(
                            if (Repo.mode.value == Repo.Mode.WAVE) "Волна подбирает следующий трек…" else "Дальше ничего нет",
                            style = MaterialTheme.typography.bodyMedium,
                            color = pal.sub,
                            modifier = Modifier.padding(horizontal = 28.dp, vertical = 8.dp),
                        )
                    }
                    itemsIndexed(order, key = { _, p -> "n${p.first}" }) { pos, (qi, q) ->
                        val dragging = dragKey == qi
                        Box(
                            (if (dragging) Modifier else Modifier.animateItem())
                                .zIndex(if (dragging) 1f else 0f)
                                .graphicsLayer {
                                    translationY = if (dragging) dragOffset else 0f
                                    val s = if (dragging) 1.03f else 1f
                                    scaleX = s
                                    scaleY = s
                                    shadowElevation = if (dragging) 18f else 0f
                                },
                        ) {
                            SwipeAway(onRemove = { remove(order.indexOfFirst { it.first == qi }.takeIf { it >= 0 } ?: pos) }) {
                                SheetRow(
                                    q, q.id in liked, pal, past = false,
                                    onPlay = { PlayerConnection.playAt(qi) },
                                    onLike = { model.like(q, q.id !in liked) },
                                    lifted = dragging,
                                    rowDrag = Modifier.pointerInput(qi) {
                                        detectDragGesturesAfterLongPress(
                                            onDragStart = { startDrag(qi) },
                                            onDrag = { ch, amt -> ch.consume(); dragBy(amt.y) },
                                            onDragEnd = { endDrag() },
                                            onDragCancel = { endDrag() },
                                        )
                                    },
                                    handleDrag = Modifier.pointerInput(qi) {
                                        detectDragGestures(
                                            onDragStart = { startDrag(qi) },
                                            onDrag = { ch, amt -> ch.consume(); dragBy(amt.y) },
                                            onDragEnd = { endDrag() },
                                            onDragCancel = { endDrag() },
                                        )
                                    },
                                )
                            }
                        }
                    }
                    item(key = "pad") { Box(Modifier.navigationBarsPadding()) }
                }
                // «Убрано · Вернуть»
                UndoBar(undo, pal, Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(16.dp)) {
                    undo?.let { (qi, tr) -> PlayerConnection.insertAt(qi, tr); Haptics.confirm() }
                    undo = null
                }
            }
        }
    }
}

/** Отдельной функцией: внутри Column/Box AnimatedVisibility путает области видимости */
@Composable
private fun UndoBar(item: Pair<Int, Track>?, pal: CoverPalette, modifier: Modifier, onUndo: () -> Unit) {
    var last by remember { mutableStateOf(item) }
    if (item != null) last = item
    AnimatedVisibility(
        visible = item != null,
        modifier = modifier,
        enter = slideInVertically { it } + fadeIn(),
        exit = slideOutVertically { it } + fadeOut(),
    ) {
        Row(
            Modifier.fillMaxWidth().panel(RoundedCornerShape(24.dp), pal.surface, pal.surface.copy(alpha = 0.62f)).padding(start = 20.dp, end = 8.dp, top = 6.dp, bottom = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Убрано: ${last?.second?.title.orEmpty()}", maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium, color = pal.onContainer, modifier = Modifier.weight(1f))
            Text(
                "Вернуть",
                style = MaterialTheme.typography.labelLarge,
                color = pal.accent,
                modifier = Modifier.clip(RoundedCornerShape(18.dp)).clickable(onClick = onUndo).padding(horizontal = 14.dp, vertical = 10.dp),
            )
        }
    }
}

@Composable
private fun SectionLabel(text: String, pal: CoverPalette) {
    Text(text, style = MaterialTheme.typography.labelSmall, color = pal.sub, modifier = Modifier.padding(start = 28.dp, top = 16.dp, bottom = 8.dp))
}

/** Смахнуть влево — убрать. На пороге «тик», дальше тянется туже; отпустил за порогом — строка улетает */
@Composable
private fun SwipeAway(onRemove: () -> Unit, content: @Composable () -> Unit) {
    val shift = remember { Animatable(0f) }
    val scope = rememberCoroutineScope()
    var armed by remember { mutableStateOf(false) }
    val threshold = with(LocalDensity.current) { 96.dp.toPx() }
    Box(
        Modifier.pointerInput(Unit) {
            var x = 0f
            detectHorizontalDragGestures(
                onDragStart = { x = 0f; armed = false },
                onHorizontalDrag = { ch, dx ->
                    ch.consume()
                    x = (x + dx * (if (abs(x) > threshold) 0.4f else 1f)).coerceAtMost(0f)
                    val to = x
                    scope.launch { shift.snapTo(to) }
                    val past = abs(x) >= threshold
                    if (past != armed) { if (past) Haptics.threshold() else Haptics.tick(); armed = past }
                },
                onDragEnd = {
                    val gone = abs(x) >= threshold
                    armed = false
                    scope.launch {
                        if (gone) {
                            Haptics.drop()
                            shift.animateTo(-size.width.toFloat(), tween(160))
                            onRemove()
                            shift.snapTo(0f)
                        } else shift.animateTo(0f, spring(dampingRatio = 0.6f, stiffness = 500f))
                    }
                },
                onDragCancel = { armed = false; scope.launch { shift.animateTo(0f, spring(dampingRatio = 0.6f)) } },
            )
        },
    ) {
        // под строкой — подсказка, что будет
        Row(
            Modifier.matchParentSize().padding(horizontal = 12.dp, vertical = 1.5.dp).clip(RoundedCornerShape(22.dp))
                .background(if (armed) androidx.compose.ui.graphics.Color(0xFFE5484D) else androidx.compose.ui.graphics.Color.Transparent),
            horizontalArrangement = Arrangement.End,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (shift.value < -8f) Text("Убрать", style = MaterialTheme.typography.labelLarge, color = androidx.compose.ui.graphics.Color.White, modifier = Modifier.padding(end = 24.dp))
        }
        Box(Modifier.graphicsLayer { translationX = shift.value }) { content() }
    }
}

@Composable
private fun SheetRow(
    q: Track,
    liked: Boolean,
    pal: CoverPalette,
    past: Boolean,
    onPlay: () -> Unit,
    onLike: () -> Unit,
    lifted: Boolean = false,
    rowDrag: Modifier = Modifier,
    handleDrag: Modifier? = null,
) {
    Row(
        Modifier.padding(horizontal = 12.dp, vertical = 1.5.dp).fillMaxWidth().panel(RoundedCornerShape(22.dp), if (lifted) pal.container else pal.surface)
            .then(rowDrag)
            .clickable(onClick = onPlay).padding(start = 14.dp, end = 4.dp, top = 9.dp, bottom = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.graphicsLayer { alpha = if (past) 0.55f else 1f }) { Cover(q.cover, Modifier.size(44.dp), RoundedCornerShape(12.dp)) }
        Column(Modifier.weight(1f)) {
            Text(q.title, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleSmall, color = if (past) pal.onContainer.copy(alpha = 0.6f) else pal.onContainer)
            Text(q.artist, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodySmall, color = pal.sub.copy(alpha = if (past) 0.7f else 1f))
        }
        org.nyao.music.ui.components.TrackSourceTag(q)
        AppIconButton(onClick = onLike, modifier = Modifier.size(40.dp)) {
            Icon(if (liked) NyaoIcons.Favorite else NyaoIcons.FavoriteBorder, if (liked) "Убрать из «Мне нравится»" else "Нравится", tint = if (liked) pal.accent else pal.sub, modifier = Modifier.size(20.dp))
        }
        if (handleDrag != null) Box(Modifier.size(40.dp).then(handleDrag), contentAlignment = Alignment.Center) {
            Icon(NyaoIcons.DragHandle, "Перетащить", tint = pal.sub, modifier = Modifier.size(22.dp))
        }
    }
}
