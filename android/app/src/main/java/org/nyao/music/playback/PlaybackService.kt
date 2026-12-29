package org.nyao.music.playback

import android.app.PendingIntent
import android.content.Intent
import coil3.request.allowHardware
import coil3.toBitmap
import android.net.Uri
import android.util.Log
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.HttpDataSource
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.datasource.cache.CacheDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.session.DefaultMediaNotificationProvider
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.isActive
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.nyao.music.MainActivity
import org.nyao.music.R
import org.nyao.music.data.Net
import org.nyao.music.data.Repo
import org.nyao.music.data.StreamPolicy

/** Сообщения от плеера для интерфейса (ошибки потока и т. п.) */
object PlaybackEvents {
    private val _messages = MutableSharedFlow<String>(extraBufferCapacity = 8)
    val messages: SharedFlow<String> = _messages
    fun emit(msg: String) {
        _messages.tryEmit(msg)
    }
}

/**
 * Фоновое воспроизведение: ExoPlayer + MediaSession (уведомление, шторка, гарнитура, Android Auto-кнопки).
 * В режиме «Моя волна» сервис сам догружает треки, даже когда приложение закрыто.
 */
@OptIn(UnstableApi::class)
class PlaybackService : MediaSessionService() {

    private var session: MediaSession? = null
    private lateinit var player: ExoPlayer
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    private val equalizer = NyaoEqualizer()
    // выравнивание громкости и плавные переходы: итоговая громкость плеера = norm × fade
    private var normVol = 1f
    private var fadeVol = 1f
    private var enhancer: android.media.audiofx.LoudnessEnhancer? = null
    private var enhancerSession = 0
    private var loadingMore = false
    private var lastId: String? = null
    private var lastPos = 0L
    private var retryStartedAt = 0L
    private var retries = 0
    private var errorsInRow = 0
    private var spotify: org.nyao.music.spotify.SpotifySync? = null

    private var checker: PlaybackCheck? = null

    private fun newPlayer(recorder: StartRecorder): ExoPlayer {
        val http = DefaultHttpDataSource.Factory()
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(15_000)
            .setReadTimeoutMs(30_000)
        val chunked = DataSource.Factory { ChunkedDataSource(http.createDataSource()) }
        val resolving = ResolvingDataSource.Factory(chunked) { spec -> resolve(spec, recorder) }
        // Кэш сверху: если трек уже на диске, ссылка у сервиса даже не запрашивается
        val cached = CacheDataSource.Factory()
            .setCache(PlaybackCache.get(this))
            .setUpstreamDataSourceFactory(resolving)
            .setCacheKeyFactory { spec -> spec.uri.toString() }
            .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR)
        // Скачанное (без автоудаления) — самым верхним слоем, только чтение: такие треки играют без сети
        val offline = CacheDataSource.Factory()
            .setCache(Offline.cache(this))
            .setUpstreamDataSourceFactory(cached)
            .setCacheKeyFactory { spec -> spec.uri.toString() }
            .setCacheWriteDataSinkFactory(null)
            .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR)
        val routed = DataSource.Factory { RoutingDataSource(offline.createDataSource(), resolving.createDataSource()) }

        return ExoPlayer.Builder(this)
            .setLoadControl(PlaybackLoadControl())
            .setMediaSourceFactory(DefaultMediaSourceFactory(routed))
            .setAudioAttributes(
                AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(),
                true,
            )
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .build()
    }

    override fun onCreate() {
        super.onCreate()
        Repo.init(this)
        // пока играет музыка, телефоном можно управлять с компьютера (Nyao Connect)
        Live.hold(this, "service")

        player = newPlayer(PlaybackPerformance.manual)
        player.addListener(listener)
        // треки Spotify: ExoPlayer ведёт очередь, звук — устройство Spotify
        val sync = org.nyao.music.spotify.SpotifySync(player, scope).also { it.start() }
        spotify = sync
        checker = PlaybackCheck(player, sync, ::newPlayer, scope, ::prepareUpcoming).also { it.attach() }
        scope.launch {
            combine(Repo.prefs.settings, Net.metered) { settings, metered ->
                StreamPolicy.saving(settings.saveData, metered)
            }.distinctUntilChanged().collect { saving ->
                if (saving) {
                    preparation?.cancel()
                    checker?.stop()
                } else if (player.isPlaying) prepareNext()
            }
        }
        // плавные переходы: каждые 200 мс считаем, насколько приглушить начало и конец трека
        scope.launch {
            while (isActive) {
                val fade = Repo.prefs.settings.value.fade
                val f = if (fade <= 0 || !player.isPlaying) 1f else {
                    val pos = player.currentPosition
                    val dur = player.duration
                    val inMs = minOf(2000L, fade * 1000L)
                    val fin = (pos.toFloat() / inMs).coerceIn(0f, 1f)
                    val fout = if (dur > 0 && player.repeatMode != Player.REPEAT_MODE_ONE) ((dur - pos).toFloat() / (fade * 1000L)).coerceIn(0f, 1f) else 1f
                    minOf(fin, fout)
                }
                if (f != fadeVol) {
                    fadeVol = f
                    applyVolume()
                }
                delay(200)
            }
        }
        // выравнивание громкости — при смене настройки
        scope.launch { Repo.prefs.settings.collect { applyNorm() } }
        // эквалайзер из настроек: следим за изменениями и за сменой звуковой сессии
        scope.launch {
            Repo.prefs.settings.collect { s -> equalizer.attach(player.audioSessionId, s.eqOn, s.eqGains) }
        }

        val open = PendingIntent.getActivity(
            this, 0,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        session = MediaSession.Builder(this, player)
            .setCallback(callback)
            .setSessionActivity(open)
            .build()

        // эфир Яндекс Радио: что звучит — опрашиваем отсюда (работает и при выключенном экране) и показываем в шторке,
        // на часах и в машине: название трека, «исполнитель · станция», обложка трека вместо логотипа станции
        scope.launch {
            var polling: Job? = null
            var pollingId: String? = null
            while (isActive) {
                val t = currentTrack()?.takeIf { it.source == org.nyao.music.data.SOURCE_LIVE }
                if (t?.id != pollingId) {
                    polling?.cancel()
                    pollingId = t?.id
                    polling = t?.let { live ->
                        launch(Dispatchers.IO) {
                            while (isActive) {
                                runCatching { org.nyao.music.data.YandexRadio.refreshRecent(live.srcId.substringBefore('/'), live.srcId.substringAfter('/')) }
                                delay(20_000)
                            }
                        }
                    }
                }
                delay(2_000)
            }
        }
        scope.launch { org.nyao.music.data.YandexRadio.recent.collect { applyLiveMeta() } }
        // место в длинных треках (подкасты, миксы, сеты от 15 минут): раз в 10 секунд запоминаем
        scope.launch {
            while (isActive) {
                delay(10_000)
                saveLong()
            }
        }

        val notifications = DefaultMediaNotificationProvider.Builder(this).build()
        notifications.setSmallIcon(R.drawable.ic_notification)
        setMediaNotificationProvider(notifications)

        scope.launch {
            while (isActive) {
                if (player.isPlaying) lastPos = player.currentPosition
                widgetTick()
                delay(1000)
            }
        }
        // лайк поменялся в приложении или сменились стиль виджетов и акцент — перерисовать виджеты
        scope.launch { Repo.liked.collect { updateWidget() } }
        scope.launch {
            var prev: Pair<String, String>? = null
            Repo.prefs.settings.collect { st ->
                val key = st.widgetStyle to st.accent + st.theme
                if (prev != null && prev != key) updateWidget()
                prev = key
            }
        }
    }

    /** nyao://… → настоящая ссылка сервиса + нужный User-Agent */
    private fun resolve(spec: DataSpec, recorder: StartRecorder): DataSpec {
        if (spec.uri.scheme != "nyao") return spec
        val start = android.os.SystemClock.elapsedRealtime()
        val r = Repo.resolve(spec.uri)
        val id = "${spec.uri.host}:${spec.uri.pathSegments.firstOrNull()}"
        val took = android.os.SystemClock.elapsedRealtime() - start
        scope.launch { recorder.network(id, start, took, r.linkAgeMs) }
        val headers = HashMap(spec.httpRequestHeaders)
        r.userAgent?.let { headers["User-Agent"] = it }
        return spec.buildUpon().setUri(Uri.parse(r.url)).setHttpRequestHeaders(headers).build()
    }

    private val callback = object : MediaSession.Callback {
        // Контроллер передаёт в сервис элементы без ссылки — собираем их заново по id трека
        override fun onAddMediaItems(
            mediaSession: MediaSession,
            controller: MediaSession.ControllerInfo,
            mediaItems: MutableList<MediaItem>,
        ): ListenableFuture<MutableList<MediaItem>> =
            Futures.immediateFuture(mediaItems.map { Repo.mediaItemById(it.mediaId) ?: it }.toMutableList())
    }

    private val playbackFlags by lazy { getSharedPreferences("playback-experiments", MODE_PRIVATE) }
    private var recovery: Job? = null
    private var preparation: Job? = null
    private suspend fun prepareUpcoming(ids: List<String>) = coroutineScope {
        val fast = playbackFlags.getBoolean("fast", true)
        val count = StreamPolicy.lookAhead(playbackFlags.getBoolean("smart", true), false, savingData())
        val upcoming = ids.take(count).distinct()
        if (upcoming.any { it.startsWith("sp:") } && Repo.spotifyPlayable()) {
            launch {
                if (fast && !savingData()) runCatching { org.nyao.music.spotify.Spotify.auth.accessToken() }
                if (isActive && !savingData()) runCatching { org.nyao.music.spotify.Spotify.engine.awaitReady() }
            }
        }
        for (id in upcoming) {
            if (!isActive || savingData()) break
            if (id.startsWith("sc:")) withContext(Dispatchers.IO) {
                runCatching { Repo.sc.prepareHls(id.substringAfter(':')) }
            }
        }
    }

    private fun prepareNext() {
        preparation?.cancel()
        preparation = scope.launch {
            delay(120)
            if (!player.isPlaying || player.repeatMode == Player.REPEAT_MODE_ONE) return@launch
            val smart = playbackFlags.getBoolean("smart", true)
            val count = StreamPolicy.lookAhead(smart, player.shuffleModeEnabled, savingData())
            val items = mutableListOf<MediaItem>()
            val timeline = player.currentTimeline
            var index = player.currentMediaItemIndex
            for (step in 0 until count) {
                if (index !in 0 until timeline.windowCount) break
                index = timeline.getNextWindowIndex(index, player.repeatMode, player.shuffleModeEnabled)
                if (index == player.currentMediaItemIndex || index !in 0 until player.mediaItemCount) break
                items += player.getMediaItemAt(index)
            }
            prepareUpcoming(items.map { it.mediaId })
        }
    }

    private val listener = object : Player.Listener {
        // Edits can change the next item without a media transition. Coalesce
        // timeline, shuffle and repeat changes through the same preparation job.
        override fun onEvents(player: Player, events: Player.Events) {
            if (events.containsAny(Player.EVENT_TIMELINE_CHANGED,
                    Player.EVENT_SHUFFLE_MODE_ENABLED_CHANGED, Player.EVENT_REPEAT_MODE_CHANGED)) {
                if (player.isPlaying) prepareNext() else preparation?.cancel()
            }
        }

        override fun onIsPlayingChanged(isPlaying: Boolean) {
            if (!isPlaying) preparation?.cancel()
            if (isPlaying) {
                PlaybackPerformance.manual.playing(player.currentMediaItem?.mediaId)
                prepareNext()
            }
            updateWidget()
        }

        override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
            if (!playWhenReady) {
                preparation?.cancel()
                recovery?.cancel()
                PlaybackPerformance.manual.cancel()
            }
        }

        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
            recovery?.cancel()
            preparation?.cancel()
            PlaybackPerformance.manual.transition(mediaItem?.mediaId,
                mediaItem?.localConfiguration?.uri?.host != org.nyao.music.data.SOURCE_SPX)
            if (player.isPlaying) prepareNext()
            applyNorm()
            updateWidget()
            resumeLong(mediaItem)
            val prev = lastId?.let { Repo.track(it) }
            val wave = Repo.mode.value == Repo.Mode.WAVE
            if (wave && prev != null && prev.id != mediaItem?.mediaId) {
                val played = (lastPos / 1000).toInt()
                val type = if (reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO) "trackFinished" else "skip"
                scope.launch(Dispatchers.IO) { Repo.wave.feedback(type, prev, played) }
            }
            lastId = mediaItem?.mediaId
            lastPos = 0
            retries = 0
            retryStartedAt = 0L
            val cur = mediaItem?.mediaId?.let { Repo.track(it) }
            if (wave && cur != null) scope.launch(Dispatchers.IO) { Repo.wave.feedback("trackStarted", cur, 0) }
            maybeMore()
        }

        override fun onPlaybackStateChanged(playbackState: Int) {
            if (playbackState == Player.STATE_READY) {
                PlaybackPerformance.manual.ready(player.currentMediaItem?.mediaId)
                errorsInRow = 0
                applyNorm() // громкость YouTube известна только после получения ссылки
            }
            if (playbackState == Player.STATE_ENDED) {
                maybeMore()
                maybeContinueSimilar()
            }
        }

        override fun onPlayerError(error: PlaybackException) {
            handleError(error)
        }

        override fun onAudioSessionIdChanged(audioSessionId: Int) {
            val s = Repo.prefs.settings.value
            equalizer.attach(audioSessionId, s.eqOn, s.eqGains)
        }
    }

    // ---------- Место в длинных треках ----------
    private val positions by lazy { getSharedPreferences("positions", MODE_PRIVATE) }
    private val longSec = 15 * 60

    private fun saveLong() {
        val item = player.currentMediaItem ?: return
        val dur = player.duration
        if (!player.isPlaying || dur <= 0 || dur < longSec * 1000L) return
        val t = Repo.track(item.mediaId) ?: return
        if (t.source == org.nyao.music.data.SOURCE_LIVE) return
        val pos = player.currentPosition
        positions.edit().apply {
            // дослушал почти до конца — забываем место
            if (pos > dur - 60_000) remove(t.id) else putLong(t.id, pos)
        }.apply()
        // не копим бесконечно: больше 60 — чистим всё, кроме текущего
        if (positions.all.size > 60) positions.edit().clear().putLong(t.id, pos).apply()
    }

    private fun resumeLong(item: MediaItem?) {
        item ?: return
        val t = Repo.track(item.mediaId) ?: return
        if (t.duration < longSec || t.source == org.nyao.music.data.SOURCE_LIVE) return
        val saved = positions.getLong(t.id, 0L)
        if (saved > 60_000 && saved < t.duration * 1000L - 60_000) {
            player.seekTo(saved)
            org.nyao.music.playback.PlaybackEvents.emit("Продолжаем с ${org.nyao.music.data.formatTime((saved / 1000).toInt())}")
        }
    }

    /** Метаданные эфира в MediaItem: тот же адрес и настройки — ExoPlayer меняет только описание, поток не прерывается */
    private fun applyLiveMeta() {
        val item = player.currentMediaItem ?: return
        val station = Repo.track(item.mediaId)?.takeIf { it.source == org.nyao.music.data.SOURCE_LIVE } ?: return
        val now = org.nyao.music.data.YandexRadio.nowOf(org.nyao.music.data.YandexRadio.recent.value)
        val title = now?.title ?: station.title
        val artist = now?.let { if (it.artist.isBlank()) station.title else "${it.artist} · ${station.title}" } ?: station.artist
        val art = (now?.cover ?: station.cover)?.let { Uri.parse(it) }
        val old = item.mediaMetadata
        if (old.title?.toString() == title && old.artist?.toString() == artist && old.artworkUri == art) return
        val meta = old.buildUpon().setTitle(title).setArtist(artist).setAlbumTitle(station.title).setStation(station.title).setArtworkUri(art).build()
        player.replaceMediaItem(player.currentMediaItemIndex, item.buildUpon().setMediaMetadata(meta).build())
        updateWidget()
    }

    // ---------- Виджет ----------
    private var widgetCoverUrl: String? = null
    private var widgetCover: android.graphics.Bitmap? = null
    // текст песни для виджета 4×3: ищется, только если такой виджет стоит на рабочем столе
    private var widgetLyricsFor: String? = null
    private var widgetLyrics: org.nyao.music.data.Lyrics? = null
    private var widgetLine = -2
    private var widgetPushedAt = 0L

    private fun currentTrack() = player.currentMediaItem?.mediaId?.let { Repo.track(it) }

    private fun widgetState(): WidgetState {
        val item = player.currentMediaItem
        val t = item?.mediaId?.let { Repo.track(it) }
        val dur = player.duration
        return WidgetState(
            // эфир: в метаданных — что звучит сейчас (applyLiveMeta), у «трека» — только станция
            title = (if (t?.source == org.nyao.music.data.SOURCE_LIVE) item?.mediaMetadata?.title?.toString() else null) ?: t?.title ?: item?.mediaMetadata?.title?.toString() ?: "Nyao Music",
            artist = (if (t?.source == org.nyao.music.data.SOURCE_LIVE) item?.mediaMetadata?.artist?.toString() else null) ?: t?.artist ?: item?.mediaMetadata?.artist?.toString() ?: "",
            playing = player.isPlaying,
            cover = widgetCover.takeIf { t?.cover == widgetCoverUrl },
            live = true,
            liked = t != null && t.id in Repo.liked.value,
            progress = if (dur > 0) (player.currentPosition.toFloat() / dur).coerceIn(0f, 1f) else null,
            lines = lyricLines(),
        )
    }

    /** Индекс строки текста, которая звучит сейчас (-1 — ещё до первой) */
    private fun lineIndex(): Int {
        val l = widgetLyrics ?: return -2
        if (!l.synced) return -2
        val pos = player.currentPosition / 1000.0
        return l.lines.indexOfLast { it.time != null && it.time <= pos + 0.15 }
    }

    private fun lyricLines(): Triple<String?, String, String?>? {
        val l = widgetLyrics ?: return null
        val lines = l.lines.filter { it.text.isNotBlank() || it.time != null }
        if (lines.isEmpty()) return null
        if (!l.synced) {
            // текст без времени — первые строки, просто чтобы виджет не пустовал
            val plain = lines.map { it.text }.filter { it.isNotBlank() }
            return Triple(null, plain.getOrElse(0) { "" }, plain.getOrNull(1))
        }
        val i = lineIndex()
        val all = l.lines
        fun text(k: Int) = all.getOrNull(k)?.text?.takeIf { it.isNotBlank() }
        if (i < 0) return Triple(null, text(all.indexOfFirst { it.text.isNotBlank() }) ?: "♪", null)
        return Triple(text(i - 1), text(i) ?: "♪", text(i + 1))
    }

    private fun updateWidget() {
        if (!NyaoWidget.hasAny(this)) return
        val t = currentTrack()
        val cover = t?.cover
        widgetPushedAt = System.currentTimeMillis()
        widgetLine = lineIndex()
        NyaoWidget.push(this, widgetState())
        if (cover != null && cover != widgetCoverUrl) {
            widgetCoverUrl = cover
            scope.launch {
                val bmp = withContext(Dispatchers.IO) {
                    runCatching {
                        val req = coil3.request.ImageRequest.Builder(this@PlaybackService).data(cover).size(360).allowHardware(false).build()
                        (coil3.SingletonImageLoader.get(this@PlaybackService).execute(req) as? coil3.request.SuccessResult)?.image?.toBitmap()
                    }.getOrNull()
                }
                if (widgetCoverUrl == cover) {
                    widgetCover = bmp
                    NyaoWidget.push(this@PlaybackService, widgetState())
                }
            }
        }
        if (t != null && t.id != widgetLyricsFor && NyaoWidget.wantsLyrics(this)) {
            widgetLyricsFor = t.id
            widgetLyrics = null
            scope.launch {
                val found = withContext(Dispatchers.IO) { runCatching { org.nyao.music.data.LyricsApi.find(t) }.getOrNull() }
                if (widgetLyricsFor == t.id) {
                    widgetLyrics = found
                    widgetLine = lineIndex()
                    NyaoWidget.push(this@PlaybackService, widgetState(), onlyLyrics = true)
                }
            }
        }
    }

    /** Пока играет: новая строка текста — сразу в виджет 4×3, прогресс — раз в 15 секунд */
    private fun widgetTick() {
        if (!player.isPlaying || !NyaoWidget.hasAny(this)) return
        val now = System.currentTimeMillis()
        val line = lineIndex()
        when {
            now - widgetPushedAt > 15_000 -> updateWidget()
            line != widgetLine -> {
                widgetLine = line
                NyaoWidget.push(this, widgetState(), onlyLyrics = true)
            }
        }
    }

    /** «Моя волна» из виджета: волна уже играет — пауза/продолжить, иначе запуск */
    private fun widgetWave() {
        if (Repo.mode.value == Repo.Mode.WAVE && player.currentMediaItem != null) {
            if (player.isPlaying) player.pause() else player.play()
            return
        }
        scope.launch {
            val tracks = runCatching { withContext(Dispatchers.IO) { Repo.waveStart() } }.getOrElse {
                PlaybackEvents.emit(it.message ?: "Волна не запустилась")
                return@launch
            }
            if (tracks.isEmpty()) return@launch
            Repo.mode.value = Repo.Mode.WAVE
            Repo.queueLabel.value = "Моя волна"
            player.shuffleModeEnabled = false
            if (player.repeatMode == Player.REPEAT_MODE_ALL) player.repeatMode = Player.REPEAT_MODE_OFF
            player.setMediaItems(tracks.map { Repo.mediaItem(it) }, 0, 0L)
            player.prepare()
            player.play()
        }
    }

    private fun widgetLike() {
        val t = currentTrack() ?: return
        val on = t.id !in Repo.liked.value
        scope.launch {
            runCatching { withContext(Dispatchers.IO) { Repo.like(t, on) } }
                .onSuccess { updateWidget() }
                .onFailure { PlaybackEvents.emit(it.message ?: "Не получилось") }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            NyaoWidget.ACTION_TOGGLE -> if (player.isPlaying) player.pause() else {
                if (player.playbackState == Player.STATE_IDLE) player.prepare()
                player.play()
            }
            NyaoWidget.ACTION_NEXT -> if (player.hasNextMediaItem()) player.seekToNextMediaItem()
            NyaoWidget.ACTION_PREV -> player.seekToPrevious()
            NyaoWidget.ACTION_LIKE -> widgetLike()
            NyaoWidget.ACTION_WAVE -> widgetWave()
            NyaoWidget.ACTION_REFRESH -> updateWidget()
        }
        return super.onStartCommand(intent, flags, startId)
    }

    private fun applyVolume() {
        player.volume = (normVol * fadeVol).coerceIn(0f, 1f)
    }

    /**
     * Выравнивание громкости: Яндекс даёт громкость трека в LUFS, YouTube — насколько трек громче своего эталона.
     * Цель -14 LUFS. Тише — громкостью плеера, громче (до +6 дБ) — системным LoudnessEnhancer.
     */
    private fun applyNorm() {
        val t = player.currentMediaItem?.mediaId?.let { Repo.track(it) }
        val db = if (!Repo.prefs.settings.value.normalize || t == null) 0.0 else {
            val raw = t.loud?.let { -14 - it } ?: if (t.source == org.nyao.music.data.SOURCE_YT) Repo.ytStreams.loudness(t.srcId)?.let { -it } else null
            (raw ?: 0.0).coerceIn(-12.0, 6.0)
        }
        normVol = if (db < 0) Math.pow(10.0, db / 20).toFloat() else 1f
        runCatching {
            val session = player.audioSessionId
            if (session != 0 && session != enhancerSession) {
                enhancer?.release()
                enhancer = android.media.audiofx.LoudnessEnhancer(session)
                enhancerSession = session
            }
            enhancer?.setTargetGain(if (db > 0) (db * 100).toInt() else 0)
            enhancer?.enabled = db > 0
        }
        applyVolume()
    }

    private fun maybeMore() {
        if ((Repo.mode.value != Repo.Mode.WAVE && Repo.mode.value != Repo.Mode.RADIO) || loadingMore) return
        val left = player.mediaItemCount - player.currentMediaItemIndex - 1
        if (left > 2) return
        loadingMore = true
        scope.launch {
            try {
                val ids = (0 until player.mediaItemCount).map { player.getMediaItemAt(it).mediaId }
                val radio = Repo.mode.value == Repo.Mode.RADIO
                val generation = Repo.wave.generation.let { if (it == 0) 1 else it }
                val mode = Repo.mode.value
                val more = withContext(Dispatchers.IO) { if (radio) Repo.radioMore(ids) else Repo.waveMore(ids) }
                if (Repo.mode.value == mode && (radio || Repo.wave.generation == generation) && more.isNotEmpty()) {
                    val wasEnded = player.playbackState == Player.STATE_ENDED
                    player.addMediaItems(more.map { Repo.mediaItem(it) })
                    if (wasEnded) {
                        player.seekToNextMediaItem()
                        player.prepare()
                        player.play()
                    }
                }
            } catch (e: Exception) {
                Log.w("Nyao", "волна: ${e.message}")
                PlaybackEvents.emit(e.message ?: "Не удалось догрузить волну")
            } finally {
                loadingMore = false
            }
        }
    }

    /** Список доиграл (повтор выключен) — дальше «похожее» на последний трек, прошлые треки остаются в очереди */
    private fun maybeContinueSimilar() {
        if (Repo.mode.value != Repo.Mode.LIST || player.repeatMode != Player.REPEAT_MODE_OFF || loadingMore) return
        if (!Repo.prefs.settings.value.continueSimilar && !Repo.forceContinue) return
        val last = player.currentMediaItem?.mediaId?.let { Repo.track(it) } ?: return
        loadingMore = true
        scope.launch {
            try {
                val have = (0 until player.mediaItemCount).map { player.getMediaItemAt(it).mediaId }.toSet()
                val more = withContext(Dispatchers.IO) { Repo.radioStart(last) }.filter { it.id !in have }
                if (more.isNotEmpty() && player.playbackState == Player.STATE_ENDED && player.currentMediaItem?.mediaId == last.id) {
                    Repo.forceContinue = false
                    Repo.mode.value = Repo.Mode.RADIO
                    Repo.queueLabel.value = "Похожее на «${last.title}»"
                    player.addMediaItems(more.map { Repo.mediaItem(it) })
                    player.seekToNextMediaItem()
                    player.prepare()
                    player.play()
                }
            } catch (e: Exception) {
                Log.w("Nyao", "продолжение похожим: ${e.message}")
            } finally {
                loadingMore = false
            }
        }
    }

    private fun handleError(error: PlaybackException) {
        val item = player.currentMediaItem ?: return
        val uri = item.localConfiguration?.uri
        val http = generateSequence(error.cause) { it.cause }
            .filterIsInstance<HttpDataSource.InvalidResponseCodeException>()
            .firstOrNull()
        Log.w("Nyao", org.nyao.music.data.Diagnostics.safe("ошибка ${item.mediaId}: ${error.errorCodeName} ${http?.responseCode ?: ""} ${error.cause?.message}"))
        val api = generateSequence<Throwable>(error) { it.cause }.filterIsInstance<org.nyao.music.data.ApiException>().firstOrNull()
        val code = http?.responseCode ?: api?.code ?: 0
        if (uri != null && (http != null || api != null)) Repo.forgetStream(uri, blocked = code == 403)
        // 403 от googlevideo — берём ссылку у другого клиента; 404 от SoundCloud — берём трек заново.
        // Продолжаем с того же места.
        val now = android.os.SystemClock.elapsedRealtime()
        if (retryStartedAt == 0L) retryStartedAt = now
        // эфир станции: отстали от живого окна или оборвалась сеть — подключаемся заново к живому краю
        if (item.mediaId.startsWith("${org.nyao.music.data.SOURCE_LIVE}:") && retries < 4 && now - retryStartedAt < 60_000) {
            retries++
            player.seekToDefaultPosition()
            player.prepare()
            player.play()
            return
        }
        if ((code == 403 || code == 410 || code == 404) && retries < 4 && now - retryStartedAt < 30_000) {
            retries++
            val pos = player.currentPosition
            player.prepare()
            player.seekTo(pos)
            player.play()
            return
        }
        if (code == 0 && player.playWhenReady && !org.nyao.music.data.Net.isOnline &&
            retries < 3 && !item.mediaId.startsWith("sp:")) {
            retries++
            val pos = player.currentPosition
            recovery?.cancel()
            recovery = scope.launch {
                org.nyao.music.data.Net.online.first { it }
                delay(400)
                if (player.currentMediaItem == item && player.playWhenReady && player.playerError != null) {
                    player.seekTo(pos)
                    player.prepare()
                }
            }
            return
        }
        PlaybackPerformance.manual.finish(item.mediaId, false)
        errorsInRow++
        val track = Repo.track(item.mediaId)
        val reason = generateSequence<Throwable>(error) { it.cause }.mapNotNull { it.message }.lastOrNull() ?: error.errorCodeName
        PlaybackEvents.emit("Не играет «${track?.title ?: item.mediaId}»: ${org.nyao.music.data.Diagnostics.safe(reason)}")
        if (errorsInRow >= 3) {
            player.pause()
            PlaybackEvents.emit("Три трека подряд не загрузились — остановил воспроизведение")
            errorsInRow = 0
            return
        }
        if (player.hasNextMediaItem()) {
            player.seekToNextMediaItem()
            player.prepare()
            player.play()
        }
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? = session

    override fun onTaskRemoved(rootIntent: Intent?) {
        val p = session?.player
        if (p == null || !p.playWhenReady || p.mediaItemCount == 0) stopSelf()
    }

    override fun onDestroy() {
        PlaybackPerformance.manual.cancel()
        Live.release("service")
        NyaoWidget.push(this, WidgetState())
        checker?.detach()
        checker = null
        spotify?.release()
        spotify = null
        scope.cancel()
        equalizer.release()
        runCatching { enhancer?.release() }
        session?.run {
            player.release()
            release()
        }
        session = null
        super.onDestroy()
    }
}
