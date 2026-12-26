package org.nyao.music.playback

import android.os.SystemClock
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.nyao.music.data.SOURCE_SC
import org.nyao.music.data.SOURCE_SP
import org.nyao.music.spotify.Spotify
import org.nyao.music.spotify.SpotifyEngine

/** Main thread only. Store IDs only for matching an in-flight command. */
object PlaybackPerformance {
    private data class Attempt(val id: String, val start: Long, val warm: Boolean, var ready: Long? = null, var network: Long? = null)
    data class Sample(val source: String, val warm: Boolean, val readyMs: Long?, val ms: Long, val ok: Boolean, val networkMs: Long? = null)
    private var pending: Attempt? = null
    private var scStarted = false
    private val history = MutableStateFlow<List<Sample>>(emptyList())
    val samples = history.asStateFlow()

    fun begin(id: String?) {
        val warm = when (id?.substringBefore(':')) {
            SOURCE_SC -> scStarted
            SOURCE_SP -> Spotify.engine.status.value is SpotifyEngine.Status.Ready
            else -> return cancel()
        }
        pending = Attempt(requireNotNull(id), SystemClock.elapsedRealtime(), warm)
    }

    fun cancel() { pending = null }
    fun clear() { cancel(); history.value = emptyList() }

    fun transition(id: String?, direct: Boolean) {
        if (id != pending?.id || !direct) cancel()
    }

    fun network(id: String, start: Long, elapsed: Long) {
        val p = pending ?: return
        if (id == p.id && start >= p.start && p.network == null) p.network = elapsed
    }

    fun ready(id: String?) {
        val p = pending ?: return
        if (id == p.id && p.ready == null) p.ready = SystemClock.elapsedRealtime() - p.start
    }

    fun spotify(id: String, state: SpotifyEngine.Snapshot) {
        val p = pending ?: return
        if (state.at >= p.start && !state.paused && !state.loading && state.isTrack(id)) finish("$SOURCE_SP:$id")
    }

    fun playing(id: String?) {
        if (id?.startsWith("$SOURCE_SC:") == true) {
            scStarted = true
            finish(id)
        }
    }

    fun finish(id: String?, ok: Boolean = true) {
        val p = pending ?: return
        if (id != p.id) return
        cancel()
        val ms = SystemClock.elapsedRealtime() - p.start
        val row = Sample(p.id.substringBefore(':'), p.warm, p.ready, ms, ok && ms <= 45_000, p.network)
        history.value = (history.value + row).takeLast(200)
    }

    fun report(rows: List<Sample>): String = buildString {
        rows.lastOrNull()?.let {
            val stage = if (it.source == SOURCE_SP) "API Spotify" else "Ссылка HLS"
            if (it.networkMs != null) appendLine("$stage · ${it.networkMs} мс")
            appendLine("Последний · ${it.source} · готовность ${it.readyMs ?: "—"} · ${if (it.ok) "старт" else "ошибка"} ${it.ms} мс")
        }
        for ((key, group) in rows.groupBy { it.source to it.warm }) {
            val (source, warm) = key
            val limit = if (source == SOURCE_SP) 850L else 1000L
            val times = group.filter { it.ok }.map { it.ms }.sorted()
            fun percentile(n: Int) = times.getOrNull((times.size * n + 99) / 100 - 1)?.toString() ?: "—"
            append(if (source == SOURCE_SP) "Spotify" else "SoundCloud")
            appendLine(if (warm) " · тёплый" else " · холодный")
            appendLine("${percentile(50)} / ${percentile(95)} / ${percentile(100)} мс · запусков ${times.size} · ошибок ${group.size - times.size}")
            if (warm) {
                val over = times.count { it > limit }
                val rate = if (times.isEmpty()) "—" else "${100 * (times.size - over) / times.size}% в пределах цели"
                appendLine("Дольше $limit мс · $over · $rate")
            }
        }
    }.trim()
}
