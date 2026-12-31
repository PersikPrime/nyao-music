package org.nyao.music.playback

import android.content.ComponentName
import android.content.Context
import androidx.core.content.ContextCompat
import androidx.media3.common.C
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import com.google.common.util.concurrent.ListenableFuture
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.withContext
import org.nyao.music.data.Repo
import org.nyao.music.data.Track

/** Связь интерфейса с фоновым плеером через MediaController. */
object PlayerConnection {
    private var queueGeneration = 0
    private var controller: MediaController? = null
    private var future: ListenableFuture<MediaController>? = null
    private val pending = ArrayList<(MediaController) -> Unit>()

    private val _current = MutableStateFlow<Track?>(null)
    val current: StateFlow<Track?> = _current
    private val _playing = MutableStateFlow(false)
    val playing: StateFlow<Boolean> = _playing
    private val _buffering = MutableStateFlow(false)
    val buffering: StateFlow<Boolean> = _buffering
    private val _queue = MutableStateFlow<List<Track>>(emptyList())
    val queue: StateFlow<List<Track>> = _queue
    private val _repeat = MutableStateFlow(Player.REPEAT_MODE_OFF)
    /** Player.REPEAT_MODE_OFF / ALL / ONE */
    val repeat: StateFlow<Int> = _repeat
    private val _shuffle = MutableStateFlow(false)
    val shuffle: StateFlow<Boolean> = _shuffle
    private val _upNext = MutableStateFlow<List<Pair<Int, Track>>>(emptyList())
    /** Что заиграет дальше — с учётом перемешивания: пары (индекс в очереди, трек) */
    val upNext: StateFlow<List<Pair<Int, Track>>> = _upNext
    private val _played = MutableStateFlow<List<Track>>(emptyList())
    /** Настоящая история: треки, с которых плеер действительно ушёл (доиграл или переключили), новые сверху */
    val played: StateFlow<List<Track>> = _played
    private val _index = MutableStateFlow(-1)
    val index: StateFlow<Int> = _index

    // ---------- Запоминание сессии: трек, место и очередь переживают закрытие приложения ----------
    private var sessionFile: java.io.File? = null
    private var lastSaveKey = ""

    /**
     * Сохраняет, что играло. В волне — только уже сыгранное и текущий трек: дальше при следующем запуске
     * волна подберёт свежие треки, а не повторит те, что стояли в очереди.
     */
    private fun saveSession(force: Boolean = false) {
        val c = controller ?: return
        val file = sessionFile ?: return
        val cur = c.currentMediaItemIndex
        if (c.mediaItemCount == 0 || cur < 0) return
        val mode = Repo.mode.value
        val from = maxOf(0, cur - 100)
        val to = if (mode == Repo.Mode.WAVE) cur else minOf(c.mediaItemCount - 1, cur + 300)
        val tracks = (from..to).mapNotNull { Repo.track(c.getMediaItemAt(it).mediaId) }
        val idx = (from..to).count { it < cur && Repo.track(c.getMediaItemAt(it).mediaId) != null }
        if (tracks.isEmpty()) return
        val pos = c.currentPosition
        val key = "${tracks.size}|$idx|${tracks[idx.coerceAtMost(tracks.lastIndex)].id}|${pos / 5000}|$mode|${c.shuffleModeEnabled}|${c.repeatMode}"
        if (!force && key == lastSaveKey) return
        lastSaveKey = key
        val o = org.json.JSONObject()
            .put("tracks", org.json.JSONArray().apply { tracks.forEach { put(org.nyao.music.data.trackToJson(it)) } })
            .put("index", idx)
            .put("position", pos)
            .put("label", Repo.queueLabel.value)
            .put("mode", when (mode) { Repo.Mode.WAVE -> "wave"; Repo.Mode.RADIO -> "radio"; else -> "list" })
            .put("shuffle", c.shuffleModeEnabled)
            .put("repeat", c.repeatMode)
            .put("at", System.currentTimeMillis())
        ioScope.launch { runCatching { file.writeText(o.toString()) } }
    }

    /** После запуска: если плеер пустой — ставим прошлый трек на то же место, на паузе */
    private fun restoreSession(c: MediaController) {
        if (c.mediaItemCount > 0) return
        val file = sessionFile ?: return
        ioScope.launch {
            val o = runCatching { org.json.JSONObject(file.readText()) }.getOrNull() ?: return@launch
            val arr = o.optJSONArray("tracks") ?: return@launch
            val tracks = (0 until arr.length()).mapNotNull { arr.optJSONObject(it)?.let { j -> org.nyao.music.data.trackFromJson(j) } }
            if (tracks.isEmpty()) return@launch
            val idx = o.optInt("index").coerceIn(0, tracks.lastIndex)
            withContext(Dispatchers.Main) {
                if (c.mediaItemCount > 0) return@withContext
                tracks.forEach { Repo.rememberTrack(it) }
                // волна продолжится свежими треками, радио по треку — как обычный список (с «дальше похожее»)
                Repo.mode.value = if (o.optString("mode") == "wave") Repo.Mode.WAVE else Repo.Mode.LIST
                Repo.queueLabel.value = o.optString("label")
                c.shuffleModeEnabled = o.optBoolean("shuffle")
                c.repeatMode = o.optInt("repeat", Player.REPEAT_MODE_OFF)
                c.setMediaItems(tracks.map { Repo.mediaItem(it) }, idx, o.optLong("position").coerceAtLeast(0L))
                c.pause()
            }
        }
    }

    fun connect(context: Context) {
        if (future != null) return
        val app = context.applicationContext
        sessionFile = java.io.File(app.filesDir, "session.json")
        val token = SessionToken(app, ComponentName(app, PlaybackService::class.java))
        val f = MediaController.Builder(app, token).buildAsync()
        future = f
        f.addListener({
            val c = runCatching { f.get() }.getOrNull() ?: run {
                future = null
                return@addListener
            }
            controller = c
            c.addListener(listener)
            restoreSession(c)
            sync()
            startTicker()
            pending.forEach { it(c) }
            pending.clear()
        }, ContextCompat.getMainExecutor(app))
    }

    private fun withController(block: (MediaController) -> Unit) {
        val c = controller
        if (c != null) block(c) else pending += block
    }

    private val listener = object : Player.Listener {
        override fun onMediaItemTransition(mediaItem: androidx.media3.common.MediaItem?, reason: Int) {
            if (reason == Player.MEDIA_ITEM_TRANSITION_REASON_REPEAT && mediaItem?.mediaId == lastId) {
                lastId?.let { Repo.track(it) }?.let { reportLeave(it, lastPosMs, lastDurMs) }
                resetHistorySample()
            }
        }
        override fun onEvents(player: Player, events: Player.Events) = sync()
    }

    private fun sync() {
        val c = controller ?: return
        // смена трека → предыдущий в историю (для волны без повторов и синхронизации)
        val newId = c.currentMediaItem?.mediaId
        if (newId != lastId) {
            lastId?.let { Repo.track(it) }?.let {
                reportLeave(it, lastPosMs, lastDurMs)
                _played.value = (listOf(it) + _played.value.filter { p -> p.id != it.id }).take(50)
            }
            lastId = newId
            resetHistorySample()
            saveSession()
        }
        if (!c.isPlaying && _playing.value) saveSession(force = true)
        if (newId != lastNowId || c.isPlaying != lastNowPlaying) {
            lastNowId = newId
            lastNowPlaying = c.isPlaying
            pushNowMain()
        }
        _queue.value = (0 until c.mediaItemCount).mapNotNull { Repo.track(c.getMediaItemAt(it).mediaId) }
        _index.value = c.currentMediaItemIndex
        _current.value = c.currentMediaItem?.mediaId?.let { Repo.track(it) }
        _playing.value = c.isPlaying
        _buffering.value = c.playbackState == Player.STATE_BUFFERING
        _repeat.value = c.repeatMode
        val tl = c.currentTimeline
        val next = ArrayList<Pair<Int, Track>>()
        var i = c.currentMediaItemIndex
        if (!tl.isEmpty && i >= 0) {
            while (next.size < 50) {
                i = tl.getNextWindowIndex(i, Player.REPEAT_MODE_OFF, c.shuffleModeEnabled)
                if (i == C.INDEX_UNSET) break
                Repo.track(c.getMediaItemAt(i).mediaId)?.let { next += i to it }
            }
        }
        _upNext.value = next
        _shuffle.value = c.shuffleModeEnabled
    }

    // ---------- История и «сейчас играет» для аккаунта Nyao ----------
    private val ioScope = CoroutineScope(Dispatchers.IO)
    private var lastId: String? = null
    private var heardOwner: String? = null
    private var heardCopy: Track? = null
    private var copyReason: String? = null
    private fun resetHistorySample() {
        lastPosMs = 0L
        lastDurMs = 0L
        heardOwner = null
        heardCopy = null
        copyReason = null
    }
    private var lastPosMs = 0L
    private var lastDurMs = 0L
    private var lastNowId: String? = null
    private var lastNowPlaying = false
    private var ticker: Job? = null

    private fun reportLeave(t: Track, posMs: Long, durMs: Long) {
        if (t.source == org.nyao.music.data.SOURCE_LIVE) return // эфир станции — не трек, в историю и Last.fm не пишем
        val owner = heardOwner ?: return
        val copy = heardCopy
        val reason = copyReason
        val one = _repeat.value == Player.REPEAT_MODE_ONE
        val listened = (posMs / 1000).toInt()
        val dur = if (durMs > 0) (durMs / 1000).toInt() else t.duration
        // «пропущен» — переключили в первые полминуты (или до середины короткого трека)
        val skipped = listened < minOf(30, dur / 2)
        if (listened < 5 && !skipped) return
        ioScope.launch { runCatching { Repo.cloud.recordPlay(t, listened, skipped, owner, one, copy, reason) } }
        ioScope.launch { runCatching { Repo.lastfm.scrobble(if (t.duration > 0) t else t.copy(duration = dur), listened) } }
    }

    /** «Сейчас играет» на сервер (пульт на других устройствах) и, если ведём комнату, — в неё */
    fun pushNow(force: Boolean = false) {
        mainScope.launch { pushNowMain(force) }
    }

    private var lastQueueKey = ""

    private fun pushNowMain(force: Boolean = false) {
        val c = controller ?: return
        val t = c.currentMediaItem?.mediaId?.let { Repo.track(it) }
        val pos = c.currentPosition / 1000.0
        val playing = c.isPlaying
        Together.push()
        // очередь «откуда играет и что дальше» — только когда она поменялась (в порядке воспроизведения, с учётом перемешивания)
        val next = _upNext.value
        val key = "${t?.id}|${c.currentMediaItemIndex}|${c.mediaItemCount}|${Repo.mode.value}|${Repo.queueLabel.value}|${c.shuffleModeEnabled}"
        val queue = if (t != null && key != lastQueueKey) org.nyao.music.data.HandoffQueue(
            listOf(t) + next.map { it.second }.take(99), 0, Repo.queueLabel.value,
            when (Repo.mode.value) { Repo.Mode.WAVE -> "wave"; Repo.Mode.RADIO -> "radio"; else -> "list" },
        ) else null
        lastQueueKey = key
        ioScope.launch { runCatching { Repo.cloud.setNow(t, pos, playing, Live.volume(), force, queue) } }
        if (playing && t != null) ioScope.launch { runCatching { Repo.lastfm.nowPlaying(t) } }
    }

    /** Раз в 2 секунды запоминаем позицию (для истории), раз в 30 секунд — «сейчас играет» на сервер */
    private fun startTicker() {
        if (ticker?.isActive == true) return
        ticker = mainScope.launch {
            var n = 0
            while (true) {
                delay(2000)
                val c = controller ?: continue
                val id = c.currentMediaItem?.mediaId
                if (c.isPlaying && id != null && id == lastId) {
                    val copy = if (Repo.copyPlayingId == id) Repo.substitutes.value[id] else null
                    if (!id.startsWith("sp:") || copy != null || Repo.verifiedSpotifyId == id.substringAfter(':')) {
                        if (heardOwner == null) heardOwner = Repo.cloud.historyOwner
                        heardCopy = copy
                        copyReason = copy?.let { Repo.copyReason() }
                        lastPosMs = c.currentPosition
                        if (c.duration > 0) lastDurMs = c.duration
                    }
                }
                if (c.isPlaying) saveSession()
                if (++n % 15 == 0 && c.isPlaying) pushNowMain()
                if (n % 150 == 0) ioScope.launch { runCatching { Repo.cloud.flush() } }
            }
        }
    }

    /** Список с нужного трека и места (команда с другого устройства, «Слушать вместе») */
    fun playListAt(list: List<Track>, index: Int, label: String, positionMs: Long, play: Boolean = true) {
        queueGeneration++
        if (list.isEmpty()) return
        list.forEach { Repo.rememberTrack(it) }
        Repo.mode.value = Repo.Mode.LIST
        Repo.queueLabel.value = label
        withController { c ->
            c.setMediaItems(list.map { Repo.mediaItem(it) }, index.coerceIn(0, list.lastIndex), positionMs.coerceAtLeast(0L))
            c.prepare()
            if (play) c.play() else c.pause()
        }
    }

    /** Весь список (результаты поиска) — сразу после текущего трека или в конец очереди. Ничего не играет — просто включает */
    fun enqueueAll(list: List<Track>, next: Boolean, label: String) {
        val playable = list.filter { it.available }
        if (playable.isEmpty()) return
        if (_current.value == null) return playList(playable, 0, label)
        val cur = _current.value?.id
        val items = playable.filter { it.id != cur }
        items.forEach { Repo.rememberTrack(it) }
        withController { c ->
            val at = if (next) c.currentMediaItemIndex + 1 else c.mediaItemCount
            c.addMediaItems(at.coerceIn(0, c.mediaItemCount), items.map { Repo.mediaItem(it) })
        }
    }

    /** Забрать музыку с другого устройства: весь его список (или волну) с того же трека и места */
    fun handoff(track: Track, positionSec: Double, queue: org.nyao.music.data.HandoffQueue?, fallbackLabel: String) {
        val ms = if (track.duration > 0 && positionSec > track.duration - 5) 0L else (positionSec * 1000).toLong()
        if (queue == null) return resume(track, ms, fallbackLabel)
        var list = queue.tracks
        var i = list.indexOfFirst { it.id == track.id }
        if (i < 0) {
            list = listOf(track) + list
            i = 0
        }
        playListAt(list, i, queue.label.ifBlank { fallbackLabel }, ms)
        if (queue.mode == "wave") Repo.mode.value = Repo.Mode.WAVE
    }

    /** «Продолжить с другого устройства»: включает трек с нужного места */
    fun resume(t: Track, positionMs: Long, label: String) {
        queueGeneration++
        Repo.rememberTrack(t)
        Repo.mode.value = Repo.Mode.LIST
        Repo.queueLabel.value = label
        withController { c ->
            c.setMediaItems(listOf(Repo.mediaItem(t)), 0, positionMs.coerceAtLeast(0L))
            c.prepare()
            c.play()
        }
    }

    // ---------- Таймер сна ----------
    private val _sleep = MutableStateFlow(false)
    val sleep: StateFlow<Boolean> = _sleep
    private var sleepJob: Job? = null
    private val mainScope = CoroutineScope(Dispatchers.Main)

    private val _sleepLabel = MutableStateFlow("")
    /** «через 12 мин» / «после этого трека» — для подписи у кнопки */
    val sleepLabel: StateFlow<String> = _sleepLabel

    /**
     * Таймер сна: пауза через [minutes] минут (за последние 30 секунд громкость плавно затихает)
     * или, если minutes = 0, — когда доиграет текущий трек.
     */
    fun startSleep(minutes: Int) {
        stopSleep()
        _sleep.value = true
        val startId = _current.value?.id
        sleepJob = mainScope.launch {
            try {
                if (minutes <= 0) {
                    _sleepLabel.value = "после этого трека"
                    while (true) {
                        delay(500)
                        if (_current.value?.id != startId) { withController { it.pause() }; break }
                    }
                } else {
                    val until = System.currentTimeMillis() + minutes * 60_000L
                    while (true) {
                        val left = until - System.currentTimeMillis()
                        if (left <= 0) { withController { it.pause() }; break }
                        _sleepLabel.value = "через ${(left + 59_999) / 60_000} мин"
                        if (left < 30_000) withController { it.volume = (left / 30_000f).coerceIn(0f, 1f) }
                        delay(if (left < 30_000) 250 else 1000)
                    }
                }
            } finally {
                withController { it.volume = 1f }
                _sleep.value = false
                _sleepLabel.value = ""
            }
        }
    }

    fun stopSleep() {
        sleepJob?.cancel()
        sleepJob = null
        withController { it.volume = 1f }
        _sleep.value = false
        _sleepLabel.value = ""
    }

    // ---------- Положение ----------

    fun positionMs(): Long = controller?.currentPosition ?: 0L

    fun durationMs(): Long {
        val d = controller?.duration ?: 0L
        return if (d > 0) d else (_current.value?.duration ?: 0) * 1000L
    }

    // ---------- Команды ----------

    /** Эфир Яндекс Радио: очередь — станции (‹ › листают их), играет выбранная */
    fun playLive(stations: List<org.nyao.music.data.YandexRadio.Station>, index: Int) {
        if (stations.isEmpty()) return
        queueGeneration++
        val list = stations.map { org.nyao.music.data.YandexRadio.track(it) }
        list.forEach { Repo.rememberTrack(it) }
        Repo.mode.value = Repo.Mode.LIVE
        Repo.queueLabel.value = "Радио"
        org.nyao.music.data.YandexRadio.clearRecent()
        withController { c ->
            c.setMediaItems(list.map { Repo.mediaItem(it) }, index.coerceIn(0, list.lastIndex), 0L)
            c.prepare()
            c.play()
        }
    }

    /** Другой поток той же станции (Москва / Россия / регион) */
    fun switchLiveStream(st: org.nyao.music.data.YandexRadio.Station, stream: String) {
        val t = org.nyao.music.data.YandexRadio.track(st, stream)
        Repo.rememberTrack(t)
        org.nyao.music.data.YandexRadio.clearRecent()
        withController { c ->
            val i = c.currentMediaItemIndex
            if (i < 0) return@withController
            c.replaceMediaItem(i, Repo.mediaItem(t))
            c.prepare()
            c.play()
        }
    }

    fun playList(list: List<Track>, start: Int, label: String) {
        PlaybackPerformance.manual.begin(list.getOrNull(start)?.takeIf { it.available }?.id, current.value?.source)
        val playable = list.filter { it.available }
        if (playable.isEmpty()) return
        Repo.forceContinue = false
        val startIndex = playable.indexOf(list.getOrNull(start)).coerceAtLeast(0)
        // Keep the existing timeline and buffered data on a tap in the same list.
        val existing = controller
        if (existing != null && Repo.mode.value == Repo.Mode.LIST && Repo.queueLabel.value == label &&
            existing.playbackState == Player.STATE_READY && existing.currentMediaItemIndex != startIndex &&
            existing.mediaItemCount == playable.size && playable == queue.value &&
            playable.indices.all { existing.getMediaItemAt(it).mediaId == playable[it].id }) {
            existing.seekTo(startIndex, 0L)
            existing.play()
            return
        }
        Repo.mode.value = Repo.Mode.LIST
        Repo.queueLabel.value = label
        withController { c ->
            c.setMediaItems(playable.map { Repo.mediaItem(it) }, startIndex, 0L)
            c.prepare()
            c.play()
        }
    }

    /** Радио по треку: сам трек и бесконечное «похожее» */
    fun startRadio(t: Track) {
        ioScope.launch {
            try {
                val tracks = Repo.radioStart(t)
                withContext(Dispatchers.Main) {
                    Repo.mode.value = Repo.Mode.RADIO
                    Repo.queueLabel.value = "Радио: ${t.title}"
                    withController { c ->
                        c.shuffleModeEnabled = false
                        if (c.repeatMode == Player.REPEAT_MODE_ALL) c.repeatMode = Player.REPEAT_MODE_OFF
                        c.setMediaItems(tracks.map { Repo.mediaItem(it) }, 0, 0L)
                        c.prepare()
                        c.play()
                    }
                }
            } catch (e: Exception) {
                PlaybackEvents.emit(e.message ?: "Не удалось запустить радио")
            }
        }
    }

    /** В конец очереди */
    fun addToQueue(t: Track) = withController { c ->
        c.addMediaItem(Repo.mediaItem(t))
        if (c.mediaItemCount == 1) {
            c.prepare()
            c.play()
        }
    }

    /** Убрать из очереди (играющий не трогаем) */
    fun removeAt(index: Int) = withController { c ->
        if (index != c.currentMediaItemIndex && index in 0 until c.mediaItemCount) c.removeMediaItem(index)
    }

    /** Вернуть трек в очередь на прежнее место (отмена «Убрать») */
    fun insertAt(index: Int, t: Track) = withController { c ->
        c.addMediaItem(index.coerceIn(0, c.mediaItemCount), Repo.mediaItem(t))
    }

    /** Переставить трек в очереди */
    fun move(from: Int, to: Int) = withController { c ->
        if (from in 0 until c.mediaItemCount && to in 0 until c.mediaItemCount && from != to) c.moveMediaItem(from, to)
    }

    suspend fun startWave() {
        val generation = ++queueGeneration
        val tracks = withContext(Dispatchers.IO) { Repo.waveStart() }
        if (queueGeneration != generation) return
        Repo.mode.value = Repo.Mode.WAVE
        Repo.queueLabel.value = "Моя волна"
        withController { c ->
            c.shuffleModeEnabled = false
            if (c.repeatMode == Player.REPEAT_MODE_ALL) c.repeatMode = Player.REPEAT_MODE_OFF
            c.setMediaItems(tracks.map { Repo.mediaItem(it) }, 0, 0L)
            c.prepare()
            c.play()
        }
    }

    /** «Похожее на этот трек»: трек остаётся (или включается), дальше — волна похожего на него */
    suspend fun startSimilar(seed: org.nyao.music.data.Track) {
        val generation = ++queueGeneration
        val tracks = withContext(Dispatchers.IO) { Repo.waveFrom(seed) }
        if (queueGeneration != generation) return
        Repo.mode.value = Repo.Mode.WAVE
        Repo.queueLabel.value = "Похоже на «${seed.title}»"
        withController { c ->
            c.shuffleModeEnabled = false
            if (c.repeatMode == Player.REPEAT_MODE_ALL) c.repeatMode = Player.REPEAT_MODE_OFF
            val cur = c.currentMediaItem
            if (cur?.mediaId == seed.id) {
                // тот же трек играет — не прерываем, заменяем всё вокруг него
                val i = c.currentMediaItemIndex
                if (c.mediaItemCount > i + 1) c.removeMediaItems(i + 1, c.mediaItemCount)
                if (i > 0) c.removeMediaItems(0, i)
                c.addMediaItems(tracks.map { Repo.mediaItem(it) })
            } else {
                c.setMediaItems((listOf(seed) + tracks).map { Repo.mediaItem(it) }, 0, 0L)
                c.prepare()
                c.play()
            }
        }
    }

    /** Настройки волны поменялись — заменяем всё, что после текущего трека */
    suspend fun refreshWave() {
        if (Repo.mode.value != Repo.Mode.WAVE) return
        val generation = ++queueGeneration
        val tracks = withContext(Dispatchers.IO) { Repo.waveStart() }
        if (queueGeneration != generation || Repo.mode.value != Repo.Mode.WAVE) return
        withController { c ->
            val i = c.currentMediaItemIndex
            if (c.mediaItemCount > i + 1) c.removeMediaItems(i + 1, c.mediaItemCount)
            c.addMediaItems(tracks.map { Repo.mediaItem(it) })
        }
    }

    /** Пауза, если играет (техработы) */
    fun pauseIfPlaying() = withController { c -> if (c.isPlaying) c.pause() }

    fun toggle() = withController { c ->
        if (c.isPlaying) c.pause() else {
            if (c.playbackState == Player.STATE_IDLE) c.prepare()
            c.play()
        }
    }

    /** Выкл → повтор плейлиста → повтор трека. В волне плейлист бесконечный, поэтому там только выкл ↔ трек */
    fun cycleRepeat() = withController { c ->
        val wave = Repo.mode.value == Repo.Mode.WAVE
        c.repeatMode = when (c.repeatMode) {
            Player.REPEAT_MODE_OFF -> if (wave) Player.REPEAT_MODE_ONE else Player.REPEAT_MODE_ALL
            Player.REPEAT_MODE_ALL -> Player.REPEAT_MODE_ONE
            else -> Player.REPEAT_MODE_OFF
        }
    }

    fun toggleShuffle() = withController { it.shuffleModeEnabled = !it.shuffleModeEnabled }

    fun next() = withController { c ->
        val i = c.nextMediaItemIndex
        if (i in 0 until c.mediaItemCount) PlaybackPerformance.manual.begin(c.getMediaItemAt(i).mediaId, current.value?.source)
        c.seekToNextMediaItem()
    }

    fun prev() = withController { c ->
        if (c.currentPosition > 3000 || !c.hasPreviousMediaItem()) c.seekTo(0) else c.seekToPreviousMediaItem()
    }

    /** Скорость и высота звука (приколы «Бурундук» и «Дарт Вейдер»); 1, 1 — как обычно */
    fun setSpeed(speed: Float, pitch: Float) = withController {
        it.playbackParameters = androidx.media3.common.PlaybackParameters(speed, pitch)
    }

    fun seekTo(ms: Long) = withController {
        it.seekTo(ms)
        Together.push()
    }

    fun playAt(index: Int) = withController { c ->
        if (index in 0 until c.mediaItemCount) PlaybackPerformance.manual.begin(c.getMediaItemAt(index).mediaId, current.value?.source)
        c.seekTo(index, 0L)
        c.play()
    }

    /** Сыграть трек из истории: если он ещё в очереди — перейти к нему, иначе вставить следующим и включить */
    fun replay(t: Track) = withController { c ->
        val at = (0 until c.mediaItemCount).firstOrNull { c.getMediaItemAt(it).mediaId == t.id }
        if (at != null) {
            c.seekToDefaultPosition(at)
            c.play()
        } else {
            val pos = if (c.mediaItemCount == 0) 0 else c.currentMediaItemIndex + 1
            c.addMediaItem(pos, Repo.mediaItem(t))
            if (c.mediaItemCount == 1) c.prepare()
            c.seekToDefaultPosition(pos)
            c.play()
        }
    }

    fun playNext(t: Track) = withController { c ->
        val at = if (c.mediaItemCount == 0) 0 else c.currentMediaItemIndex + 1
        c.addMediaItem(at, Repo.mediaItem(t))
        if (c.mediaItemCount == 1) {
            c.prepare()
            c.play()
        }
    }

    /** «Не нравится»: в волне — сигнал Яндексу, и сразу следующий трек */
    suspend fun dislike() {
        val t = _current.value ?: return
        val played = (positionMs() / 1000).toInt()
        next()
        when (Repo.mode.value) {
            Repo.Mode.WAVE -> withContext(Dispatchers.IO) { Repo.wave.feedback("dislike", t, played) }
            // радио по треку: Яндекс учитывает «не нравится» в станции, а сам трек больше не вернётся в это радио
            Repo.Mode.RADIO -> withContext(Dispatchers.IO) {
                Repo.radio.ban(t)
                if (t.isYa) Repo.ya.radioFeedback("dislike", t, played)
            }
            else -> {}
        }
    }
}
