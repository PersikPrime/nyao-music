package org.nyao.music.ui.screens

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathMeasure
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import coil3.compose.AsyncImage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.json.JSONObject
import org.nyao.music.data.Repo
import org.nyao.music.ui.theme.Onest
import org.nyao.music.ui.theme.Unbounded
import androidx.compose.foundation.clickable
import org.nyao.music.ui.AppModel

/*
 * «Итоги Nyao», вариант B — сторис по истории за сезон (с 8 октября). На главной по флагу recap_2026 и в разделе «Разработчик». Движение — часть смысла: анимации на Animatable и бесконечных переходах,
 * системные настройки анимаций их не выключают.
 */

private const val SLIDE_MS = 7000
private val Ink = Color(0xFF120D24)
private val Lav = Color(0xFFC6B8FF)
private val Pink = Color(0xFFF3A6D0)
private val Sun = Color(0xFFFFD58A)
private val Mint = Color(0xFF9FE3C4)
private val Paper = Color(0xFFF4EFE6)
private val Night = Color(0xFF120D24)
private val SRC = mapOf("ya" to "Яндекс Музыка", "yt" to "YouTube Music", "sc" to "SoundCloud", "sp" to "Spotify", "vk" to "VK Музыка", "live" to "Яндекс Радио", "mix" to "Мой микс")
private val SRC_COLOR = mapOf("ya" to Color(0xFFFFD54A), "yt" to Color(0xFFFF6B6B), "sc" to Color(0xFFFF9A3C), "sp" to Color(0xFF1ED760), "vk" to Color(0xFF6EA8FF), "live" to Pink, "mix" to Lav)
private val MONTHS = listOf("Янв", "Фев", "Мар", "Апр", "Май", "Июн", "Июл", "Авг", "Сен", "Окт", "Ноя", "Дек")
private val MONTHS_GEN = listOf("января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря")

private fun plural(n: Int, one: String, few: String, many: String): String {
    val a = kotlin.math.abs(n) % 10
    val b = kotlin.math.abs(n) % 100
    return if (a == 1 && b != 11) one else if (a in 2..4 && (b < 10 || b >= 20)) few else many
}
private fun num(n: Int) = String.format("%,d", n).replace(',', ' ').replace(' ', ' ')

/** Кто ты по часу с наибольшим количеством музыки */
fun listenerType(hour: Int?): Pair<String, String>? = when {
    hour == null || hour < 0 -> null
    hour in 5..10 -> "ранняя пташка" to "Музыка у тебя начинается с утра"
    hour in 11..16 -> "дневной слушатель" to "Больше всего музыки — посреди дня"
    hour in 17..21 -> "вечерний слушатель" to "Главное время для музыки — вечер"
    else -> "ночная сова" to "Самая громкая музыка — после 22:00"
}

/** Слайды по данным /stats за год: пустой сезон — один честный слайд вместо нулей */
fun recapSlides(d: JSONObject?): List<String> {
    if (d == null || d.optInt("minutes") <= 0) return listOf("empty")
    val s = mutableListOf("intro", "minutes")
    if ((d.optJSONArray("topArtists")?.length() ?: 0) > 0) s += "artist"
    if ((d.optJSONArray("topTracks")?.length() ?: 0) > 0) s += "tracks"
    if (!d.isNull("topHour") && d.has("topHour")) s += "hours"
    if ((d.optJSONObject("sources")?.length() ?: 0) > 0) s += "sources"
    s += "share"
    return s
}

@Composable
fun RecapBanner(model: AppModel) {
    Row(
        Modifier.padding(horizontal = 16.dp, vertical = 8.dp).fillMaxWidth()
            .clip(RoundedCornerShape(20.dp)).background(Lav)
            .clickable {
                if (Repo.cloud.loggedIn) model.recapOpen = true else model.openCloudSignIn()
            }.padding(horizontal = 20.dp, vertical = 16.dp),
        horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically
    ) {
        Column(Modifier.weight(1f)) {
            Text("Итоги Nyao 2026", fontFamily = Unbounded, fontWeight = FontWeight.Bold, fontSize = 16.sp, color = Ink)
            Text("Твой отпечаток года", fontFamily = Onest, fontSize = 14.sp, color = Ink)
        }
        Text("→", fontSize = 24.sp, color = Ink)
    }
}

@Composable
fun RecapDialog(onClose: () -> Unit) {
    var data by remember { mutableStateOf<JSONObject?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) {
        runCatching { withContext(Dispatchers.IO) { Repo.cloud.stats("year", 2026) } }
            .onSuccess { data = it }
            .onFailure { error = it.message ?: "Не получилось собрать итоги" }
    }
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        val d = data
        when {
            error != null -> Slide(Lav, Ink) {
                Kicker("Итоги Nyao", Ink)
                Text("Не получилось собрать итоги", fontFamily = Unbounded, fontWeight = FontWeight.Bold, fontSize = 30.sp, color = Ink, modifier = Modifier.padding(top = 12.dp))
                Text(error ?: "", fontFamily = Onest, fontSize = 16.sp, color = Ink, modifier = Modifier.padding(top = 12.dp))
            }
            d == null -> Slide(Lav, Ink) { Loading() }
            else -> Stories(d, onClose)
        }
    }
}

@Composable
private fun Stories(d: JSONObject, onClose: () -> Unit) {
    val slides = remember(d) { recapSlides(d) }
    var index by remember { mutableIntStateOf(0) }
    var paused by remember { mutableStateOf(false) }
    val progress = remember { Animatable(0f) }
    val shown = remember { intArrayOf(-1) }
    val last = slides.lastIndex
    LaunchedEffect(index, paused) {
        if (shown[0] != index) { shown[0] = index; progress.snapTo(0f) }
        if (paused) return@LaunchedEffect
        if (slides[index] == "share" || slides[index] == "empty") { progress.snapTo(1f); return@LaunchedEffect }
        progress.animateTo(1f, tween(((1f - progress.value) * SLIDE_MS).toInt().coerceAtLeast(1), easing = LinearEasing))
        if (index < last) index++
    }
    val dark = slides[index] in setOf("hours", "share")
    val fg = if (dark) Color.White else Ink
    Box(
        Modifier.fillMaxSize().pointerInput(slides) {
            detectTapGestures(
                // удержание — пауза; после долгого удержания onTap не срабатывает (это уже долгое нажатие)
                onPress = {
                    paused = true
                    tryAwaitRelease()
                    paused = false
                },
                onLongPress = { },
                onTap = { o -> index = if (o.x < size.width / 3f) (index - 1).coerceAtLeast(0) else (index + 1).coerceAtMost(last) },
            )
        },
    ) {
        key(index) {
            when (slides[index]) {
                "empty" -> EmptySlide()
                "intro" -> IntroSlide()
                "minutes" -> MinutesSlide(d)
                "artist" -> ArtistSlide(d)
                "tracks" -> TracksSlide(d)
                "hours" -> HoursSlide(d)
                "sources" -> SourcesSlide(d)
                else -> ShareSlide(d, onAgain = { index = 0 }, onClose = onClose)
            }
        }
        Row(Modifier.statusBarsPadding().padding(start = 20.dp, end = 64.dp, top = 14.dp).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            slides.indices.forEach { k ->
                Box(Modifier.weight(1f).height(3.dp).clip(RoundedCornerShape(2.dp)).background(fg.copy(alpha = 0.22f))) {
                    val f = when { k < index -> 1f; k == index -> progress.value; else -> 0f }
                    Box(Modifier.fillMaxHeight().fillMaxWidth(f).background(fg))
                }
            }
        }
        Box(
            Modifier.statusBarsPadding().align(Alignment.TopEnd).padding(top = 2.dp, end = 8.dp).size(44.dp).clip(CircleShape)
                .pointerInput(Unit) { detectTapGestures(onTap = { onClose() }) },
            contentAlignment = Alignment.Center,
        ) { Text("✕", color = fg, fontSize = 20.sp) }
    }
}

// ---------- Строительные блоки ----------

@Composable
private fun Slide(bg: Color, fg: Color, content: @Composable ColumnScope.() -> Unit) {
    val v = remember { Animatable(0f) }
    LaunchedEffect(Unit) { v.animateTo(1f, tween(450, easing = FastOutSlowInEasing)) }
    Column(
        Modifier.fillMaxSize().background(bg).graphicsLayer { alpha = v.value; scaleX = 1.04f - 0.04f * v.value; scaleY = scaleX }
            .statusBarsPadding().navigationBarsPadding().padding(start = 28.dp, end = 28.dp, top = 44.dp, bottom = 24.dp),
    ) { content() }
}

/** Появление снизу с задержкой — как .rc-in на ПК */
@Composable
private fun Modifier.enter(delayMs: Int, dy: Float = 60f, dx: Float = 0f): Modifier {
    val v = remember { Animatable(0f) }
    LaunchedEffect(Unit) { delay(delayMs.toLong()); v.animateTo(1f, tween(600, easing = FastOutSlowInEasing)) }
    return this.graphicsLayer { alpha = v.value; translationY = (1 - v.value) * dy; translationX = (1 - v.value) * dx }
}

/** Выскакивание с пружинкой — плитки, стикеры */
@Composable
private fun Modifier.pop(delayMs: Int, from: Float = 0.7f, rotateTo: Float = 0f, rotateFrom: Float = 0f): Modifier {
    val v = remember { Animatable(0f) }
    LaunchedEffect(Unit) { delay(delayMs.toLong()); v.animateTo(1f, tween(600, easing = androidx.compose.animation.core.CubicBezierEasing(.2f, .9f, .3f, 1.35f))) }
    return this.graphicsLayer {
        val p = v.value
        alpha = p.coerceIn(0f, 1f)
        val s = from + (1 - from) * p
        scaleX = s; scaleY = s
        rotationZ = rotateFrom + (rotateTo - rotateFrom) * p
    }
}

@Composable
private fun Count(target: Int, delayMs: Int, size: TextUnit, color: Color, modifier: Modifier = Modifier) {
    val v = remember { Animatable(0f) }
    LaunchedEffect(target) { delay(delayMs.toLong()); v.animateTo(target.toFloat(), tween(1100, easing = FastOutSlowInEasing)) }
    Text(num(v.value.toInt()), fontFamily = Unbounded, fontWeight = FontWeight.Bold, fontSize = size, color = color, modifier = modifier)
}

@Composable
private fun Kicker(text: String, color: Color, modifier: Modifier = Modifier) =
    Text(text, fontFamily = Onest, fontWeight = FontWeight.Bold, fontSize = 15.sp, color = color, modifier = modifier.padding(top = 10.dp))

@Composable
private fun Big(text: String, color: Color, size: TextUnit, modifier: Modifier = Modifier, lines: Int = 3) =
    Text(text, fontFamily = Unbounded, fontWeight = FontWeight.Bold, fontSize = size, lineHeight = size * 1.02f, color = color, maxLines = lines, overflow = TextOverflow.Ellipsis, modifier = modifier)

@Composable
private fun Body(text: String, color: Color, modifier: Modifier = Modifier, weight: FontWeight = FontWeight.SemiBold) =
    Text(text, fontFamily = Onest, fontWeight = weight, fontSize = 17.sp, lineHeight = 23.sp, color = color, modifier = modifier)

@Composable
private fun Cover(url: String?, modifier: Modifier) {
    Box(modifier.background(Ink.copy(alpha = 0.2f))) {
        if (!url.isNullOrBlank()) AsyncImage(model = url, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
    }
}

@Composable
private fun Loading() {
    val t = rememberInfiniteTransition(label = "loading")
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            repeat(3) { k ->
                val y by t.animateFloat(0f, -20f, infiniteRepeatable(tween(450, delayMillis = k * 150, easing = FastOutSlowInEasing), RepeatMode.Reverse), label = "dot$k")
                Box(Modifier.size(14.dp).graphicsLayer { translationY = y }.clip(CircleShape).background(Ink))
            }
        }
    }
}

@Composable
private fun Tiles(vararg items: Triple<Int, String, Int>, bg: Color, numColor: Color, fg: Color) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        items.forEach { (n, label, d) ->
            Column(Modifier.weight(1f).pop(d).clip(RoundedCornerShape(22.dp)).background(bg).padding(16.dp)) {
                Count(n, d, 28.sp, numColor)
                Text(label, fontFamily = Onest, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, lineHeight = 18.sp, color = fg, modifier = Modifier.padding(top = 4.dp))
            }
        }
    }
}

// ---------- Слайды ----------

@Composable
private fun EmptySlide() = Slide(Lav, Ink) {
    Kicker("Итоги Nyao", Ink, Modifier.enter(0))
    Big("ПОКА\nТИХО", Ink, 80.sp, Modifier.padding(top = 16.dp).enter(100))
    Body("За сезон ещё мало музыки. Включи что-нибудь любимое — итоги соберутся сами.", Ink, Modifier.padding(top = 16.dp).enter(250))
}

@Composable
private fun IntroSlide() = Slide(Lav, Ink) {
    Kicker("Nyao Music", Ink, Modifier.enter(0))
    Big("ИТО\nГИ\n2026", Ink, 80.sp, Modifier.padding(top = 16.dp).enter(80))
    Box(Modifier.weight(1f).fillMaxWidth()) { Waves(Modifier.align(Alignment.Center).fillMaxWidth().height(200.dp)) }
    Body("Первый сезон Nyao — с 8 октября.\nПосмотрим, что ты успел.", Ink, Modifier.enter(600))
}

/** Три волны рисуются по очереди, потом покачиваются */
@Composable
private fun Waves(modifier: Modifier) {
    val draws = List(3) { remember { Animatable(0f) } }
    draws.forEachIndexed { k, a -> LaunchedEffect(Unit) { delay(250L + k * 180L); a.animateTo(1f, tween(1100, easing = FastOutSlowInEasing)) } }
    val sway by rememberInfiniteTransition(label = "waves").animateFloat(0f, 1f, infiniteRepeatable(tween(4000, easing = FastOutSlowInEasing), RepeatMode.Reverse), label = "sway")
    val colors = listOf(Ink, Pink, Color.White)
    Canvas(modifier) {
        val stroke = 22.dp.toPx()
        val period = size.width / 2f
        colors.forEachIndexed { k, c ->
            val y0 = size.height * (0.2f + k * 0.3f)
            val shift = -sway * 24.dp.toPx()
            val p = Path()
            var x = -period + shift
            p.moveTo(x, y0)
            while (x < size.width + period) {
                p.relativeCubicTo(period / 6, -period / 4, period / 3, -period / 4, period / 2, 0f)
                p.relativeCubicTo(period / 6, period / 4, period / 3, period / 4, period / 2, 0f)
                x += period
            }
            val m = PathMeasure()
            m.setPath(p, false)
            val part = Path()
            m.getSegment(0f, m.length * draws[k].value, part, true)
            drawPath(part, c, style = Stroke(width = stroke, cap = StrokeCap.Round))
        }
    }
}

@Composable
private fun MinutesSlide(d: JSONObject) = Slide(Sun, Ink) {
    val minutes = d.optInt("minutes")
    val plays = d.optInt("plays")
    val unique = d.optInt("tracksUnique")
    Kicker("Ты слушал", Ink, Modifier.enter(0))
    Count(minutes, 150, 68.sp, Ink, Modifier.padding(top = 12.dp).enter(80))
    Text("${plural(minutes, "минуту", "минуты", "минут")} музыки", fontFamily = Unbounded, fontWeight = FontWeight.SemiBold, fontSize = 22.sp, color = Ink, modifier = Modifier.enter(160))
    val days = minutes / 1440
    Body((if (days >= 1) "Это ${num(days)} ${plural(days, "сутки", "суток", "суток")} без пауз. " else "") + "${num(plays)} ${plural(plays, "трек", "трека", "треков")}, ${num(unique)} — разных.", Ink, Modifier.padding(top = 14.dp).enter(280))
    val months = d.optJSONArray("months")?.let { a -> (0 until a.length()).map { a.getJSONObject(it) } }?.filter { it.optString("month") >= "2026-10" }.orEmpty()
    if (months.size > 1) {
        val max = months.maxOf { it.optInt("minutes") }.coerceAtLeast(1)
        val peak = months.maxByOrNull { it.optInt("minutes") }
        Row(Modifier.padding(top = 24.dp).fillMaxWidth().height(150.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.Bottom) {
            months.forEachIndexed { k, m ->
                val grow = remember { Animatable(0f) }
                LaunchedEffect(Unit) { delay(500L + k * 120L); grow.animateTo(1f, tween(700, easing = androidx.compose.animation.core.CubicBezierEasing(.2f, .9f, .25f, 1.15f))) }
                Column(Modifier.weight(1f).fillMaxHeight(), verticalArrangement = Arrangement.Bottom, horizontalAlignment = Alignment.CenterHorizontally) {
                    Box(
                        Modifier.fillMaxWidth().weight(1f, fill = false).fillMaxHeight((m.optInt("minutes").toFloat() / max).coerceAtLeast(0.06f))
                            .graphicsLayer { scaleY = grow.value; transformOrigin = TransformOrigin(0.5f, 1f) }
                            .clip(RoundedCornerShape(topStart = 14.dp, topEnd = 14.dp, bottomStart = 6.dp, bottomEnd = 6.dp))
                            .background(if (m === peak) Ink else Ink.copy(alpha = 0.28f)),
                    )
                    Text(MONTHS[(m.optString("month").takeLast(2).toIntOrNull() ?: 1) - 1], fontFamily = Onest, fontWeight = FontWeight.Bold, fontSize = 13.sp, color = Ink, modifier = Modifier.padding(top = 8.dp))
                }
            }
        }
    }
    Spacer(Modifier.weight(1f))
    d.optJSONObject("first")?.let { f ->
        val at = runCatching { java.time.OffsetDateTime.parse(f.optString("at")) }.getOrNull()
        Row(Modifier.enter(800).fillMaxWidth().clip(RoundedCornerShape(20.dp)).background(Color.White.copy(alpha = 0.45f)).padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Cover(f.optString("cover"), Modifier.size(46.dp).clip(RoundedCornerShape(10.dp)))
            Column(Modifier.padding(start = 12.dp)) {
                Text("С этого всё началось" + (at?.let { " · ${it.dayOfMonth} ${MONTHS_GEN[it.monthValue - 1]}" } ?: ""), fontFamily = Onest, fontWeight = FontWeight.SemiBold, fontSize = 12.sp, color = Ink.copy(alpha = 0.75f))
                Text("${f.optString("title")} — ${f.optString("artist")}", fontFamily = Onest, fontWeight = FontWeight.Bold, fontSize = 15.sp, color = Ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

@Composable
private fun ArtistSlide(d: JSONObject) = Slide(Pink, Ink) {
    val list = d.optJSONArray("topArtists")!!
    val a = list.getJSONObject(0)
    Kicker("Чаще всех у тебя играл", Ink, Modifier.enter(0))
    Big(a.optString("name"), Ink, 34.sp, Modifier.padding(top = 12.dp).enter(80), lines = 2)
    Box(Modifier.padding(top = 20.dp, start = 26.dp, end = 26.dp).weight(1f).fillMaxWidth().pop(200, from = 0.7f)) {
        Cover(a.optString("cover"), Modifier.fillMaxSize().clip(RoundedCornerShape(topStart = 400.dp, topEnd = 400.dp, bottomStart = 28.dp, bottomEnd = 28.dp)))
        Column(
            Modifier.align(Alignment.BottomEnd).offset(x = 18.dp, y = 14.dp).pop(750, from = 1.8f, rotateFrom = 8f, rotateTo = -4f)
                .clip(RoundedCornerShape(20.dp)).background(Color.White).padding(horizontal = 16.dp, vertical = 12.dp),
        ) {
            val m = a.optInt("minutes")
            Count(m, 750, 28.sp, Ink)
            Text("${plural(m, "минута", "минуты", "минут")} вместе", fontFamily = Onest, fontWeight = FontWeight.Bold, fontSize = 13.sp, color = Ink)
        }
    }
    Column(Modifier.padding(top = 30.dp)) {
        (1 until minOf(5, list.length())).forEach { k ->
            Row(Modifier.enter(900 + (k - 1) * 100)) {
                Text("${k + 1}", fontFamily = Unbounded, fontWeight = FontWeight.SemiBold, fontSize = 18.sp, color = Ink.copy(alpha = 0.55f), modifier = Modifier.width(30.dp))
                Text(list.getJSONObject(k).optString("name"), fontFamily = Unbounded, fontWeight = FontWeight.SemiBold, fontSize = 18.sp, lineHeight = 27.sp, color = Ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

@Composable
private fun TracksSlide(d: JSONObject) = Slide(Mint, Ink) {
    val list = d.optJSONArray("topTracks")!!
    val t = list.getJSONObject(0)
    val spin by rememberInfiniteTransition(label = "spin").animateFloat(0f, 360f, infiniteRepeatable(tween(9000, easing = LinearEasing)), label = "deg")
    Kicker("Трек сезона", Ink, Modifier.enter(0))
    Row(Modifier.padding(top = 20.dp).enter(80), verticalAlignment = Alignment.CenterVertically) {
        Cover(t.optString("cover"), Modifier.size(140.dp).rotate(spin).clip(CircleShape))
        Column(Modifier.padding(start = 16.dp)) {
            Big(t.optString("title"), Ink, 24.sp, lines = 3)
            Text(t.optString("artist"), fontFamily = Onest, fontWeight = FontWeight.SemiBold, fontSize = 16.sp, color = Ink, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 6.dp))
            Row(Modifier.padding(top = 10.dp).clip(RoundedCornerShape(14.dp)).background(Ink).padding(horizontal = 12.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                val p = t.optInt("plays")
                Count(p, 300, 15.sp, Mint)
                Text(" ${plural(p, "раз", "раза", "раз")}", fontFamily = Onest, fontWeight = FontWeight.Bold, fontSize = 15.sp, color = Mint)
            }
        }
    }
    Column(Modifier.padding(top = 26.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        (1 until minOf(5, list.length())).forEach { k ->
            val x = list.getJSONObject(k)
            Row(
                Modifier.enter(350 + (k - 1) * 100, dy = 0f, dx = 80f).fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(Color.White.copy(alpha = 0.5f)).padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("${k + 1}", fontFamily = Unbounded, fontWeight = FontWeight.Bold, color = Ink, modifier = Modifier.width(22.dp))
                Cover(x.optString("cover"), Modifier.size(44.dp).clip(RoundedCornerShape(10.dp)))
                Column(Modifier.weight(1f).padding(start = 12.dp)) {
                    Text(x.optString("title"), fontFamily = Onest, fontWeight = FontWeight.Bold, fontSize = 15.sp, color = Ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(x.optString("artist"), fontFamily = Onest, fontSize = 13.sp, color = Ink.copy(alpha = 0.75f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                Text(num(x.optInt("plays")), fontFamily = Onest, fontWeight = FontWeight.Bold, fontSize = 13.sp, color = Ink)
            }
        }
    }
}

@Composable
private fun HoursSlide(d: JSONObject) = Slide(Night, Color.White) {
    val hour = d.optInt("topHour")
    val type = listenerType(hour)
    val hours = d.optJSONArray("hours")?.let { a -> (0 until a.length()).map { a.optInt(it) } }.orEmpty()
    val max = (hours.maxOrNull() ?: 1).coerceAtLeast(1)
    Kicker("Как ты слушаешь", Lav, Modifier.enter(0))
    Big("Ты — ${type?.first ?: "слушатель"}", Color.White, 32.sp, Modifier.padding(top = 12.dp).enter(80))
    Body("${type?.second ?: ""}. Пик — в %02d:00–%02d:00.".format(hour, (hour + 1) % 24), Color(0xFFD8D2E8), Modifier.padding(top = 14.dp).enter(200), FontWeight.Medium)
    Row(Modifier.padding(top = 24.dp).fillMaxWidth().height(110.dp).enter(300), horizontalArrangement = Arrangement.spacedBy(3.dp), verticalAlignment = Alignment.Bottom) {
        hours.forEachIndexed { h, m ->
            val grow = remember { Animatable(0f) }
            LaunchedEffect(Unit) { delay(400L + h * 30L); grow.animateTo(1f, tween(500, easing = androidx.compose.animation.core.CubicBezierEasing(.2f, .9f, .25f, 1.2f))) }
            Box(
                Modifier.weight(1f).fillMaxHeight((m.toFloat() / max).coerceAtLeast(0.04f))
                    .graphicsLayer { scaleY = grow.value; transformOrigin = TransformOrigin(0.5f, 1f) }
                    .clip(RoundedCornerShape(3.dp)).background(if (h == hour) Lav else Color(0xFF3B3360)),
            )
        }
    }
    Row(Modifier.padding(top = 8.dp).fillMaxWidth().enter(300), horizontalArrangement = Arrangement.SpaceBetween) {
        listOf("0:00", "6:00", "12:00", "18:00", "23:00").forEach { Text(it, fontFamily = Onest, fontSize = 12.sp, color = Color(0xFF9C93B5)) }
    }
    Spacer(Modifier.weight(1f))
    val streak = d.optInt("longestStreak")
    val active = d.optInt("activeDays")
    Tiles(
        Triple(streak, "${plural(streak, "день", "дня", "дней")} подряд — самая длинная серия", 1200),
        Triple(active, "${plural(active, "день", "дня", "дней")} с музыкой", 1350),
        bg = Color(0xFF2A2346), numColor = Lav, fg = Color.White,
    )
}

@Composable
private fun SourcesSlide(d: JSONObject) = Slide(Paper, Ink) {
    val src = d.optJSONObject("sources")!!
    val entries = src.keys().asSequence().map { it to src.optInt(it) }.filter { it.second > 0 }.sortedByDescending { it.second }.toList()
    val total = entries.sumOf { it.second }.coerceAtLeast(1)
    Kicker("Откуда музыка", Ink, Modifier.enter(0))
    Big("${SRC[entries.firstOrNull()?.first] ?: "Nyao"}\nвпереди", Ink, 32.sp, Modifier.padding(top = 12.dp).enter(80))
    Row(Modifier.padding(top = 26.dp).fillMaxWidth().height(18.dp).clip(RoundedCornerShape(9.dp)).background(Ink.copy(alpha = 0.08f))) {
        entries.forEachIndexed { n, (k, m) ->
            val grow = remember { Animatable(0f) }
            LaunchedEffect(Unit) { delay(350L + n * 120L); grow.animateTo(1f, tween(700, easing = FastOutSlowInEasing)) }
            Box(Modifier.weight(m.toFloat() / total).fillMaxHeight().graphicsLayer { scaleX = grow.value; transformOrigin = TransformOrigin(0f, 0.5f) }.background(SRC_COLOR[k] ?: Lav))
        }
    }
    Column(Modifier.padding(top = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        entries.forEachIndexed { n, (k, m) ->
            Row(Modifier.fillMaxWidth().enter(500 + n * 80), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(12.dp).clip(RoundedCornerShape(4.dp)).background(SRC_COLOR[k] ?: Lav))
                Text(SRC[k] ?: k, fontFamily = Onest, fontWeight = FontWeight.SemiBold, fontSize = 16.sp, color = Ink, modifier = Modifier.weight(1f).padding(start = 10.dp))
                Text("${Math.round(m * 100f / total)}%", fontFamily = Onest, fontWeight = FontWeight.Bold, fontSize = 16.sp, color = Ink)
            }
        }
    }
    Spacer(Modifier.weight(1f))
    val artists = d.optInt("artistsUnique")
    val tracks = d.optInt("tracksUnique")
    Tiles(
        Triple(artists, "${plural(artists, "исполнитель", "исполнителя", "исполнителей")} за сезон", 1000),
        Triple(tracks, "${plural(tracks, "трек", "трека", "треков")} без повторов", 1150),
        bg = Ink.copy(alpha = 0.08f), numColor = Ink, fg = Ink,
    )
}

@Composable
private fun ShareSlide(d: JSONObject, onAgain: () -> Unit, onClose: () -> Unit) = Slide(Ink, Color.White) {
    val a = d.optJSONArray("topArtists")?.optJSONObject(0)
    val t = d.optJSONArray("topTracks")?.optJSONObject(0)
    val type = listenerType(if (d.has("topHour") && !d.isNull("topHour")) d.optInt("topHour") else null)
    val who = Repo.cloud.user.value?.let { u -> u.username?.takeIf { it.isNotBlank() }?.let { "@$it" } ?: u.name } ?: "Ты"
    val year = 2026
    Column(Modifier.padding(top = 8.dp).clip(RoundedCornerShape(30.dp))) {
        Band(Lav, 50) {
            BandLabel("$who · Итоги Nyao $year")
            Count(d.optInt("minutes"), 100, 50.sp, Ink)
            Text("минут музыки", fontFamily = Onest, fontWeight = FontWeight.Bold, color = Ink)
        }
        if (a != null) Band(Pink, 200) { BandLabel("Исполнитель сезона"); Big(a.optString("name"), Ink, 24.sp, lines = 2) }
        if (t != null) Band(Sun, 350) { BandLabel("Трек сезона"); Big("${t.optString("title")} — ${t.optString("artist")}", Ink, 19.sp, lines = 2) }
        Band(Mint, 500) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
                Column(Modifier.weight(1f)) { BandLabel("Ты"); Big(type?.first ?: "—", Ink, 19.sp, lines = 1) }
                Text("music.withnyao.app", fontFamily = Onest, fontWeight = FontWeight.Bold, fontSize = 12.sp, color = Ink)
            }
        }
    }
    Spacer(Modifier.weight(1f))
    Row(Modifier.enter(800), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Box(Modifier.weight(1f).height(54.dp).clip(RoundedCornerShape(27.dp)).background(Color.White).pointerInput(Unit) { detectTapGestures(onTap = { onAgain() }) }, contentAlignment = Alignment.Center) {
            Text("Посмотреть ещё раз", fontFamily = Onest, fontWeight = FontWeight.Bold, fontSize = 16.sp, color = Ink)
        }
        Box(Modifier.weight(1f).height(54.dp).clip(RoundedCornerShape(27.dp)).background(Color.White.copy(alpha = 0.12f)).pointerInput(Unit) { detectTapGestures(onTap = { onClose() }) }, contentAlignment = Alignment.Center) {
            Text("Закрыть", fontFamily = Onest, fontWeight = FontWeight.Bold, fontSize = 16.sp, color = Color.White)
        }
    }
}

/** Полоса карточки шеринга: падает сверху с лёгким поворотом */
@Composable
private fun Band(bg: Color, delayMs: Int, content: @Composable ColumnScope.() -> Unit) {
    val v = remember { Animatable(0f) }
    LaunchedEffect(Unit) { delay(delayMs.toLong()); v.animateTo(1f, tween(600, easing = androidx.compose.animation.core.CubicBezierEasing(.2f, .9f, .25f, 1.15f))) }
    Column(
        Modifier.fillMaxWidth().graphicsLayer { alpha = v.value.coerceIn(0f, 1f); translationY = (1 - v.value) * -120f; rotationZ = (1 - v.value) * -2f }
            .background(bg).padding(horizontal = 22.dp, vertical = 18.dp),
        content = content,
    )
}

@Composable
private fun BandLabel(text: String) =
    Text(text.uppercase(), fontFamily = Onest, fontWeight = FontWeight.Bold, fontSize = 12.sp, letterSpacing = 0.7.sp, color = Ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
