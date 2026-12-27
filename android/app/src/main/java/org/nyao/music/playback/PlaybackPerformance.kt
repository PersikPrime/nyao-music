package org.nyao.music.playback

import android.os.SystemClock
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONArray
import org.json.JSONObject
import org.nyao.music.data.ALL_SOURCES
import org.nyao.music.data.SOURCE_SC
import org.nyao.music.data.SOURCE_SP
import org.nyao.music.data.sourceName
import org.nyao.music.spotify.Spotify
import org.nyao.music.spotify.SpotifyEngine

/** One recorder per player. IDs live only until completion or cancellation. */
internal class StartRecorder(
    private val automatic: Boolean,
    private val listenMs: Long? = null,
    private val now: () -> Long = { SystemClock.elapsedRealtime() },
) {
    private class Attempt(val id: String, val start: Long, val warm: Boolean) {
        var previous: String? = null
        var command: Long? = null
        var action: String? = null
        var ready: Long? = null
        var network: Long? = null
        var age: Long? = null
        var pause: Long? = null
        var sdk: Long? = null
    }
    private var pending: Attempt? = null

    fun begin(id: String?, previous: String? = null) {
        cancel()
        val source = id?.substringBefore(':') ?: return
        if (source !in ALL_SOURCES && source != SOURCE_SP) return
        pending = Attempt(id, now(), PlaybackPerformance.warm(source)).also {
            if (source == SOURCE_SP && it.warm) it.pause = Spotify.engine.pauseClock.elapsed(it.start)
            it.previous = previous?.takeIf { key -> key in CheckPlan.sources }
        }
    }

    fun command(id: String, next: Boolean = false) {
        val p = pending ?: return
        if (p.id == id) {
            p.sdk = null
            p.command = now() - p.start
            p.action = if (next) "next" else "play"
        }
    }

    fun cancel() { pending = null }
    fun transition(id: String?, direct: Boolean) {
        if (id != pending?.id || !direct) cancel()
    }

    fun network(id: String, start: Long, elapsed: Long, age: Long? = null) {
        val p = pending ?: return
        if (id == p.id && start >= p.start && p.network == null) {
            p.network = elapsed
            p.age = age
        }
    }

    fun ready(id: String?) {
        val p = pending ?: return
        if (id == p.id && p.ready == null) p.ready = now() - p.start
    }

    fun sdkConfirmed(id: String, at: Long) {
        val p = pending ?: return
        val command = p.command ?: return
        if (p.id == id && at >= p.start + command) p.sdk = at - p.start
    }

    fun spotify(id: String, state: SpotifyEngine.Snapshot) {
        val p = pending ?: return
        if (state.at >= p.start + (p.command ?: 0L) && !state.paused && !state.loading && state.isTrack(id)) {
            sdkConfirmed("$SOURCE_SP:$id", state.at)
            finish("$SOURCE_SP:$id")
        }
    }

    fun playing(id: String?) {
        if (id?.substringBefore(':') in ALL_SOURCES) finish(id)
    }

    fun finish(id: String?, ok: Boolean = true, timeout: Boolean = false) {
        val p = pending ?: return
        if (id != p.id) return
        cancel()
        val ms = now() - p.start
        val late = timeout || ms > 45_000
        PlaybackPerformance.add(PlaybackPerformance.Sample(p.id.substringBefore(':'), p.warm, p.ready, ms,
            ok && !late, p.network, automatic, late, p.age, p.previous, p.command, p.action, p.pause, p.sdk, listenMs))
    }
}

/** Main thread only. Keep the report local and free of account and track metadata. */
object PlaybackPerformance {
    data class Sample(
        val source: String, val warm: Boolean, val readyMs: Long?, val ms: Long, val ok: Boolean,
        val networkMs: Long? = null, val automatic: Boolean = false, val timeout: Boolean = false,
        val linkAgeMs: Long? = null,
        val previous: String? = null, val commandMs: Long? = null, val action: String? = null,
        val pauseMs: Long? = null, val sdkMs: Long? = null, val listenMs: Long? = null,
    ) {
        val origin get() = if (automatic) "check" else "input"
        val limit get() = if (!warm) null else when (source) {
            SOURCE_SP -> 850L
            SOURCE_SC -> 1000L
            else -> null
        }
    }

    internal val manual = StartRecorder(false)
    private val started = mutableSetOf<String>()
    private val history = MutableStateFlow<List<Sample>>(emptyList())
    val samples = history.asStateFlow()

    internal fun warm(source: String) = if (source == SOURCE_SP)
        Spotify.engine.status.value is SpotifyEngine.Status.Ready else source in started

    internal fun add(sample: Sample) {
        if (sample.ok) started += sample.source
        history.value = (history.value + sample).takeLast(200)
    }

    fun clear() { manual.cancel(); history.value = emptyList() }

    class Group(val rows: List<Sample>) {
        val first = rows.first()
        val times = rows.filter { it.ok }.map { it.ms }.sorted()
        val failures = rows.size - times.size
        val over = first.limit?.let { limit -> times.count { it > limit } }
        val within = over?.takeIf { times.isNotEmpty() }?.let { (100 * (times.size - it) + times.size / 2) / times.size }
        fun percentile(n: Int) = times.getOrNull((times.size * n + 99) / 100 - 1)
        val title get() = sourceName(first.source) + (if (first.warm) " · тёплый" else " · холодный") +
            (if (first.automatic) " · проверка" else " · вручную")
        val transitionTitle get() = "${sourceName(requireNotNull(first.previous))} → $title" +
            (first.action?.let { " · $it" } ?: "") +
            (first.listenMs?.let { if (it < 1000) " · быстро" else " · ${it / 1000} с" } ?: "")
        val pauses = rows.filter { it.ok }.mapNotNull { it.pauseMs }.sorted()
        val medianPause get() = pauses.getOrNull((pauses.size + 1) / 2 - 1)
        fun transitionDetails() = buildString {
            append(details())
            medianPause?.let { append("\nПауза Spotify · P50 $it мс · замеров ${pauses.size}") }
        }
        fun details() = buildString {
            appendLine("${percentile(50) ?: "—"} / ${percentile(95) ?: "—"} / ${percentile(100) ?: "—"} мс · запусков ${times.size} · ошибок $failures")
            if (over != null) appendLine("Дольше ${first.limit} мс · $over · ${within?.let { "$it%" } ?: "—"} в пределах цели")
        }.trim()
    }

    fun groups(rows: List<Sample>) = rows.groupBy { Triple(it.source, it.warm, it.automatic) }.values.map(::Group)

    fun transitions(rows: List<Sample>) = rows.filter { it.previous != null }
        .groupBy { listOf(it.previous, it.source, it.warm, it.automatic, it.action, it.listenMs) }
        .values.map(::Group)

    fun last(row: Sample) = buildString {
        row.previous?.let { append("${sourceName(it)} → ") }
        append("${sourceName(row.source)} · ${if (row.ok) "старт" else if (row.timeout) "таймаут" else "ошибка"} ${row.ms} мс")
        row.pauseMs?.let { append(" · пауза Spotify $it мс") }
        row.sdkMs?.let { append(" · SDK $it мс") }
        row.commandMs?.let { append(" · ${row.action} $it мс") }
        row.readyMs?.let { append(" · готовность $it мс") }
        row.networkMs?.let { append(" · ${if (row.source == SOURCE_SP) "API" else "ссылка"} $it мс") }
        row.linkAgeMs?.let { append(" · ссылка из кэша, возраст $it мс") }
    }

    fun report(rows: List<Sample>) = buildString {
        rows.lastOrNull()?.let { appendLine(last(it)) }
        for (group in groups(rows)) {
            appendLine(group.title)
            appendLine(group.details())
        }
        for (group in transitions(rows)) {
            appendLine(group.transitionTitle)
            appendLine(group.transitionDetails())
        }
    }.trim()

    fun json(rows: List<Sample>): String {
        fun base(s: Sample) = JSONObject().put("source", s.source).put("warm", s.warm).put("origin", s.origin)
        fun stats(g: Group) = base(g.first).put("failures", g.failures).put("count", g.times.size)
            .put("p50", g.percentile(50)).put("p95", g.percentile(95)).put("max", g.percentile(100))
            .put("limit", g.first.limit).put("over", g.over).put("within", g.within)
        val summary = JSONArray()
        for (g in groups(rows)) summary.put(stats(g))
        val routes = JSONArray()
        for (g in transitions(rows)) {
            val route = stats(g).put("previous", g.first.previous).put("action", g.first.action)
                .put("listenMs", g.first.listenMs)
            g.medianPause?.let { route.put("pauseP50", it).put("pauseCount", g.pauses.size) }
            routes.put(route)
        }
        val samples = JSONArray()
        for (s in rows) {
            val result = when {
                s.timeout -> "timeout"
                !s.ok -> "error"
                s.source == SOURCE_SP -> "sdk"
                else -> "playing"
            }
            val row = base(s).put("ms", s.ms).put("result", result).put("previous", s.previous)
                .put("action", s.action).put("listenMs", s.listenMs).put("pauseMs", s.pauseMs)
                .put("stages", JSONObject().put("ready", s.readyMs).put("command", s.commandMs).put("sdk", s.sdkMs))
            s.networkMs?.let {
                val network = JSONObject().put(if (s.source == SOURCE_SP) "api" else "resolve", it)
                if (s.source == SOURCE_SC) network.put("format", "hls-media3")
                    .put("cache", if (s.linkAgeMs == null) "miss" else "hit").put("linkAge", s.linkAgeMs)
                row.put("network", network)
            }
            samples.put(row)
        }
        return JSONObject().put("unit", "ms").put("summary", summary).put("transitions", routes).put("samples", samples).toString(2)
    }
}
