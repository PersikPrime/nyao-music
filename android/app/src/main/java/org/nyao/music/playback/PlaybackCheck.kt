package org.nyao.music.playback

import android.net.TrafficStats
import android.os.Process
import android.os.SystemClock
import androidx.annotation.OptIn
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.HttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import org.nyao.music.data.Repo
import org.nyao.music.data.SOURCE_SC
import org.nyao.music.data.SOURCE_SP
import org.nyao.music.data.Track
import org.nyao.music.data.sourceName
import org.nyao.music.spotify.Spotify
import org.nyao.music.spotify.SpotifySync

/** Foreground developer check. The session, queue, wave feedback and history stay on the main player. */
@OptIn(UnstableApi::class)
internal class PlaybackCheck(
    private val player: ExoPlayer,
    private val sync: SpotifySync,
    private val createPlayer: (StartRecorder) -> ExoPlayer,
    private val scope: CoroutineScope,
    private val prepareUpcoming: suspend (List<String>) -> Unit,
) {
    data class Progress(val running: Boolean = false, val label: String = "", val received: Long? = null, val track: Track? = null, val playing: Boolean = false)
    companion object {
        private val host = MutableStateFlow<PlaybackCheck?>(null)
        val current = host.asStateFlow()
        private val state = MutableStateFlow(Progress())
        val progress = state.asStateFlow()
    }

    private var job: Job? = null
    private var resume = false

    fun attach() { host.value = this }
    fun detach() {
        if (host.value === this) host.value = null
        stop(restore = false)
    }

    fun stop(restore: Boolean = true) {
        if (!restore) resume = false
        job?.cancel()
    }

    fun start(plan: List<Track>, duration: Long) {
        if (duration !in CheckPlan.durations) return
        if (job != null || plan.isEmpty() || host.value !== this || savingData() || Repo.cloud.user.value?.dev != true) return
        job = scope.launch(start = CoroutineStart.LAZY) { runPlan(plan, duration) }
        job?.start()
    }

    private suspend fun CoroutineScope.runPlan(plan: List<Track>, duration: Long) {
        val before = TrafficStats.getUidRxBytes(Process.myUid())
        fun received() = if (before < 0) null else (TrafficStats.getUidRxBytes(Process.myUid()) - before).takeIf { it >= 0 }
        val original = player.currentMediaItem
        resume = player.isPlaying || (player.playWhenReady && player.playbackState == Player.STATE_BUFFERING)
        val guard = object : Player.Listener {
            override fun onEvents(player: Player, events: Player.Events) {
                if (player.playWhenReady || events.containsAny(Player.EVENT_MEDIA_ITEM_TRANSITION,
                        Player.EVENT_POSITION_DISCONTINUITY, Player.EVENT_PLAYER_ERROR)) stop(restore = false)
            }
        }
        val recorder = StartRecorder(true, listenMs = duration)
        var probe: ExoPlayer? = null
        var preparation: Job? = null
        var completed = 0
        var result = "Остановлено"
        try {
            state.value = Progress(true, "Подготовка…")
            player.pause()
            player.addListener(guard)
            if (plan.any { it.source != SOURCE_SP }) {
                probe = createPlayer(recorder)
                probe.addListener(object : Player.Listener {
                    override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
                        if (!playWhenReady) stop(restore = false)
                    }
                })
            }
            val fast = duration == 350L
            var previous: String? = null
            var queued = emptyList<String>()
            var failures = 0
            for (track in plan) {
                currentCoroutineContext().ensureActive()
                if (savingData() || Repo.cloud.user.value?.dev != true) break
                state.value = Progress(true, "${sourceName(track.source)} · ${completed + 1} из ${plan.size}", received(), track)
                val spotify = track.source == SOURCE_SP
                recorder.begin(track.id, previous)
                if (previous == SOURCE_SP && !spotify && !fast) sync.endCheck()
                if (previous != null && previous != SOURCE_SP && !fast) probe?.stop()
                val success = try {
                    withTimeoutOrNull(15_000L) {
                        when {
                            !Repo.canCheck(track.source) -> false
                            spotify -> {
                                val next = queued.firstOrNull() == track.srcId
                                val batch = when {
                                    fast -> listOf(track.srcId)
                                    next -> queued
                                    else -> CheckPlan.spotifyBatch(plan, completed)
                                }
                                checkSpotify(track, recorder, batch, next)
                                queued = batch.drop(1)
                                true
                            }
                            else -> checkMedia(requireNotNull(probe), track, recorder)
                        }
                    }
                } catch (e: CancellationException) {
                    currentCoroutineContext().ensureActive()
                    false
                } catch (_: Exception) {
                    false
                }
                recorder.finish(track.id, success == true, timeout = success == null)
                previous = track.source.takeIf { success == true }
                completed++
                failures = if (success == true) 0 else failures + 1
                if (success == true) {
                    preparation?.cancel()
                    if (completed < plan.size) {
                        val upcoming = plan.subList(completed, minOf(completed + 3, plan.size)).map { it.id }
                        preparation = launch {
                            delay(120)
                            prepareUpcoming(upcoming)
                        }
                    }
                    state.value = state.value.copy(playing = true, received = received())
                    delay(duration)
                }
                if (fast || success != true) {
                    queued = emptyList()
                    if (spotify) sync.endCheck() else probe?.stop()
                }
                if (failures >= 3) {
                    result = "Три ошибки подряд"
                    break
                }
                if (fast && completed < plan.size) delay(400)
            }
            if (completed == plan.size) result = "Готово"
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            result = "Не удалось запустить проверку"
        } finally {
            preparation?.cancel()
            recorder.cancel()
            probe?.release()
            if (host.value === this@PlaybackCheck) {
                player.removeListener(guard)
                sync.endCheck()
                if (resume && !player.playWhenReady && original == player.currentMediaItem) player.play()
            }
            job = null
            state.value = Progress(false, "$result · $completed из ${plan.size}", received())
        }
    }

    private suspend fun checkMedia(probe: ExoPlayer, track: Track, recorder: StartRecorder): Boolean {
        var result = CompletableDeferred<Boolean>()
        var rejected = false
        val listener = object : Player.Listener {
            override fun onPlaybackStateChanged(playbackState: Int) {
                if (playbackState == Player.STATE_READY) recorder.ready(track.id)
                if (playbackState == Player.STATE_ENDED) result.complete(false)
            }
            override fun onIsPlayingChanged(isPlaying: Boolean) {
                if (isPlaying && probe.currentMediaItem?.mediaId == track.id) result.complete(true)
            }
            override fun onPlayerError(error: PlaybackException) {
                val code = generateSequence(error.cause) { it.cause }
                    .filterIsInstance<HttpDataSource.InvalidResponseCodeException>().firstOrNull()?.responseCode
                rejected = track.source == SOURCE_SC && code in listOf(403, 404, 410)
                if (code != null) probe.currentMediaItem?.localConfiguration?.uri?.let { Repo.forgetStream(it, blocked = code == 403) }
                result.complete(false)
            }
        }
        probe.addListener(listener)
        return try {
            probe.setMediaItem(Repo.mediaItem(track))
            probe.prepare()
            probe.play()
            val started = result.await()
            if (!started && rejected) {
                // Retry a rejected SC link once, inside the original measurement and timeout.
                result = CompletableDeferred()
                probe.prepare()
                probe.play()
                result.await()
            } else started
        } finally {
            probe.removeListener(listener)
        }
    }

    private suspend fun checkSpotify(track: Track, recorder: StartRecorder, batch: List<String>, next: Boolean) {
        sync.beginCheck()
        val engine = Spotify.engine
        val device = engine.awaitReady()
        currentCoroutineContext().ensureActive()
        suspend fun confirmed(since: Long) = engine.playback.filterNotNull().first {
            it.at >= since && it.isTrack(track.srcId) && !it.paused && !it.loading
        }.also { recorder.sdkConfirmed(track.id, it.at) }
        if (next) {
            val advanced = withTimeoutOrNull(2000L) {
                val sent = SystemClock.elapsedRealtime()
                recorder.command(track.id, next = true)
                engine.nextTrack()
                confirmed(sent)
            }
            if (advanced != null) return
        }
        val sent = SystemClock.elapsedRealtime()
        recorder.command(track.id)
        Spotify.api.playUris(device, batch.map { "spotify:track:$it" }, 0L)
        recorder.network(track.id, sent, SystemClock.elapsedRealtime() - sent)
        confirmed(sent)
    }
}
