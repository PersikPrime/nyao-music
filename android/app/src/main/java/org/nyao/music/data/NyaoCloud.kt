package org.nyao.music.data

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/** dev — аккаунт разработчика (Telegram ID в NYAO_DEV_IDS на сервере): в настройках есть раздел «Разработчик» */
data class CloudUser(val name: String, val username: String?, val picture: String?, val dev: Boolean = false, val id: String = "")
data class AccountInfo(val devices: List<CloudDevice>, val googleLinked: Boolean?)
data class CloudDevice(val id: String, val device: String, val platform: String, val current: Boolean, val lastSeen: String)
/** Что играет на другом устройстве — для «Продолжить» */
data class RemoteNow(val deviceId: String, val device: String, val platform: String, val track: Track, val positionSec: Double, val playing: Boolean, val updatedAt: Long, val queue: HandoffQueue? = null)

/** Откуда играл трек на другом устройстве и что дальше — чтобы «Забрать сюда» и «Продолжить» брали весь список */
data class HandoffQueue(val tracks: List<Track>, val index: Int, val label: String, val mode: String)

/**
 * Аккаунт Nyao на своём сервере (api.music.withnyao.app; прежний api.nmusic.bixtl.cc тоже работает): вход через Telegram, история, «сейчас играет».
 * Токены Яндекса, YouTube и SoundCloud сюда не попадают — они остаются только на телефоне.
 * Перенос src/main/cloud.js.
 */
class NyaoCloud(private val prefs: Prefs, private val dir: File) {
    companion object {
        const val BASE = "https://api.music.withnyao.app"
        /** Прежний адрес сервера — запасной, пока новый домен где-то не открывается */
        const val LEGACY_BASE = "https://api.nmusic.bixtl.cc"
        private val JSON_TYPE = "application/json; charset=utf-8".toMediaType()
        private const val HISTORY_MAX = 1500
        private const val DAY = 86_400_000L
    }

    /** Сервер сказал, что эта сборка устарела (426): здесь минимальная сборка, иначе 0 */
    private val _outdated = MutableStateFlow(0)
    val outdated: StateFlow<Int> = _outdated

    private val _user = MutableStateFlow(prefs.nyaoUser?.let { runCatching { parseUser(JSONObject(it)) }.getOrNull() })
    val user: StateFlow<CloudUser?> = _user
    val loggedIn: Boolean get() = prefs.nyaoToken != null

    private val fileLock = Mutex()
    private var remoteRecent: Set<String> = emptySet()
    private var remoteRecentAt = 0L
    private var lastNowKey = ""
    private var lastNowAt = 0L

    private fun parseUser(o: JSONObject) = CloudUser(o.optString("name", "Telegram"), o.str("username"), o.str("picture"), o.optBoolean("dev", false), o.optString("id"))

    /** Адрес сервера: новый домен, а если он не отвечает (сеть, DNS) — прежний */
    @Volatile private var base = BASE

    private suspend fun request(method: String, path: String, body: JSONObject? = null, long: Boolean = false): JSONObject = try {
        requestAt(base, method, path, body, long)
    } catch (e: java.io.IOException) {
        if (e is ApiException || base != BASE) throw e
        base = LEGACY_BASE
        requestAt(base, method, path, body, long)
    }

    private suspend fun requestAt(baseUrl: String, method: String, path: String, body: JSONObject?, long: Boolean): JSONObject {
        val b = Request.Builder().url(baseUrl + path).header("User-Agent", "NyaoMusic-Android")
            .header("X-Nyao-Build", org.nyao.music.BuildConfig.VERSION_CODE.toString())
        prefs.nyaoToken?.let { b.header("Authorization", "Bearer $it") }
        val rb = body?.toString()?.toRequestBody(JSON_TYPE)
        when (method) {
            "GET" -> b.get()
            "DELETE" -> b.delete(rb)
            else -> b.method(method, rb ?: "{}".toRequestBody(JSON_TYPE))
        }
        val (code, text) = if (long) Net.callLong(b.build()) else Net.call(b.build())
        val json = runCatching { JSONObject(text) }.getOrNull() ?: JSONObject()
        if (code == 426) _outdated.value = json.optInt("minBuild", 1).coerceAtLeast(1)
        if (code == 401 && prefs.nyaoToken != null) forget()
        if (code !in 200..299) throw ApiException(json.str("error") ?: "Сервер Nyao ответил $code", code)
        return json
    }

    suspend fun maintenanceAdmin(): Boolean {
        val token = prefs.nyaoToken ?: return false
        val role = request("GET", "/admin/me").str("role")
        return !role.isNullOrBlank() && token == prefs.nyaoToken
    }

    // ---------- Своя волна Nyao (без входа тоже работает) ----------

    /** Похожее по открытым данным: сервер отдаёт «исполнитель — трек — почему», найти трек в сервисах — наша задача */
    suspend fun waveMix(seeds: List<Track>, recent: List<Track>, diversity: String, size: Int): List<Triple<String, String, String>> {
        fun arr(list: List<Track>) = JSONArray().apply { list.forEach { put(JSONObject().put("artist", it.artist).put("title", it.title)) } }
        val r = request("POST", "/wave/mix", JSONObject().put("seeds", arr(seeds.take(40))).put("recent", arr(recent.takeLast(400)))
            .put("diversity", if (diversity in listOf("any", "favorite", "discover", "popular")) diversity else "any").put("size", size))
        val a = r.optJSONArray("tracks") ?: return emptyList()
        return (0 until a.length()).mapNotNull { a.optJSONObject(it) }.mapNotNull { o ->
            val artist = o.optString("artist"); val title = o.optString("title")
            if (artist.isBlank() || title.isBlank()) null else Triple(artist, title, o.optString("reason").ifBlank { "Своя волна Nyao" })
        }
    }

    /** Настроение треков по тегам Last.fm: active | fun | calm | sad | null («не понять») — в том же порядке */
    suspend fun waveMood(tracks: List<Track>): List<String?> {
        val body = JSONObject().put("tracks", JSONArray().apply { tracks.take(80).forEach { put(JSONObject().put("artist", it.artist).put("title", it.title)) } })
        val a = request("POST", "/wave/mood", body).optJSONArray("moods") ?: return tracks.map { null }
        return tracks.indices.map { i -> if (i < a.length() && !a.isNull(i)) a.optString(i).ifBlank { null } else null }
    }

    /** Статус сервиса: техработы и сбои музыкальных сервисов (без входа) */
    suspend fun status(): SvcStatus {
        val o = request("GET", "/status")
        val m = o.optJSONObject("maintenance")
        return SvcStatus(
            maintenance = Maintenance(
                active = m?.optBoolean("active") == true,
                title = m?.optString("title").orEmpty(),
                text = m?.optString("text").orEmpty(),
                until = m?.optString("until").orEmpty(),
            ),
            outages = o.optJSONArray("outages").let { a -> (0 until (a?.length() ?: 0)).mapNotNull { a?.optString(it)?.takeIf { s -> s.isNotBlank() } } },
        )
    }

    private fun forget() {
        org.nyao.music.playback.Friends.forget()
        prefs.nyaoToken = null
        prefs.nyaoUser = null
        _user.value = null
    }

    // ---------- Вход ----------

    suspend fun googleAvailable(): Boolean = request("GET", "/auth/providers").optBoolean("google")
    suspend fun unlinkGoogle() { request("DELETE", "/auth/google/link") }

    suspend fun startGoogle(device: String, link: Boolean): Pair<String, String> {
        val route = if (link) "link" else "start"
        val r = request("POST", "/auth/google/$route", JSONObject().put("device", device).put("platform", "android"))
        val url = r.getString("url")
        val uri = java.net.URI(url)
        if (uri.scheme != "https" || uri.host != "accounts.google.com" || uri.rawUserInfo != null || uri.port !in listOf(-1, 443)) {
            throw ApiException("Неверный адрес входа Google")
        }
        return r.getString("id") to url
    }

    suspend fun pollGoogle(id: String, link: Boolean): Boolean {
        val route = if (link) "link/poll" else "poll"
        val token = prefs.nyaoToken
        val r = request("POST", "/auth/google/$route", JSONObject().put("id", id))
        if (token != prefs.nyaoToken) throw ApiException("Сессия изменилась")
        if (r.optString("status") != "done") return false
        if (!link) acceptSession(r)
        return true
    }

    /** Шаг 1: ссылка на Telegram, которую надо открыть в браузере, и id для опроса */
    suspend fun startLogin(device: String): Pair<String, String> {
        val r = request("POST", "/auth/start", JSONObject().put("device", device).put("platform", "android"))
        return r.getString("id") to r.getString("url")
    }

    /** Шаг 2: спрашиваем сервер, подтвердил ли пользователь вход. null — ещё ждём */
    suspend fun poll(id: String): CloudUser? {
        val r = request("GET", "/auth/poll?id=${java.net.URLEncoder.encode(id, "UTF-8")}")
        if (r.optString("status") != "done") return null
        return acceptSession(r)
    }

    private fun acceptSession(r: JSONObject): CloudUser {
        prefs.nyaoToken = r.getString("token")
        val u = r.getJSONObject("user")
        prefs.nyaoUser = u.toString()
        return parseUser(u).also { _user.value = it }
    }

    suspend fun logout() {
        runCatching { if (loggedIn) request("POST", "/auth/logout") }
        forget()
    }

    /**
     * Подключить Nyao Legacy (Android 4.x) по коду с его экрана. Токены Яндекса и YouTube Music шифруются
     * открытым ключом устройства (RSA-OAEP-SHA1 + AES-256-GCM): сервер только передаёт пакет и прочитать его не может.
     * → имя подключённого устройства
     */
    suspend fun legacyPair(code: String): String {
        val c = code.uppercase().filter { it.isLetterOrDigit() }
        if (c.length != 6) throw ApiException("Код — 6 символов с экрана старого устройства")
        val info = request("GET", "/legacy/pair/code/$c")
        val b64d = { s: String -> android.util.Base64.decode(s, android.util.Base64.DEFAULT) }
        val b64 = { b: ByteArray -> android.util.Base64.encodeToString(b, android.util.Base64.NO_WRAP) }
        val pub = java.security.KeyFactory.getInstance("RSA").generatePublic(java.security.spec.X509EncodedKeySpec(b64d(info.getString("publicKey"))))
        val data = JSONObject().put("v", 1)
        prefs.yandexToken?.takeIf { it.isNotBlank() }?.let { data.put("yandexToken", it) }
        prefs.ytCookie?.takeIf { it.isNotBlank() }?.let { data.put("ytCookie", it) }
        if (!data.has("yandexToken") && !data.has("ytCookie")) throw ApiException("Сначала войди в Яндекс Музыку или YouTube Music здесь")
        val rnd = java.security.SecureRandom()
        val aes = ByteArray(32).also { rnd.nextBytes(it) }
        val iv = ByteArray(12).also { rnd.nextBytes(it) }
        val rsa = javax.crypto.Cipher.getInstance("RSA/ECB/OAEPWithSHA-1AndMGF1Padding").apply { init(javax.crypto.Cipher.ENCRYPT_MODE, pub) }
        val gcm = javax.crypto.Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(javax.crypto.Cipher.ENCRYPT_MODE, javax.crypto.spec.SecretKeySpec(aes, "AES"), javax.crypto.spec.GCMParameterSpec(128, iv))
        }
        val payload = b64(rsa.doFinal(aes)) + "." + b64(iv) + "." + b64(gcm.doFinal(data.toString().toByteArray(Charsets.UTF_8)))
        request("POST", "/legacy/pair/code/$c", JSONObject().put("payload", payload))
        return info.optString("device")
    }

    suspend fun devices(): List<CloudDevice> = accountInfo().devices

    suspend fun accountInfo(): AccountInfo {
        val r = request("GET", "/me")
        r.obj("user")?.let {
            prefs.nyaoUser = it.toString()
            _user.value = parseUser(it)
        }
        val devices = r.arr("devices").objects().map {
            CloudDevice(it.optString("id"), it.optString("device"), it.optString("platform"), it.optBoolean("current"), it.optString("lastSeen"))
        }
        return AccountInfo(devices, r.obj("signIn")?.optBoolean("google"))
    }

    suspend fun removeDevice(id: String) {
        request("DELETE", "/devices/$id")
    }

    // ---------- История ----------

    val historyOwner get() = user.value?.id?.takeIf { loggedIn && it.toLongOrNull() != null } ?: "guest"
    private val historyFile get() = File(dir, "history-$historyOwner.json")
    private val outboxFile get() = File(dir, "cloud-outbox-$historyOwner.json")
    private val flushLock = Mutex()
    private var recentOwner = ""

    private suspend fun prune(owner: String, removed: Set<Pair<String, Long>>) = fileLock.withLock {
        if (removed.isEmpty()) return@withLock
        for (kind in listOf("history", "cloud-outbox")) {
            val file = File(dir, "$kind-$owner.json")
            val old = readArr(file)
            val keep = JSONArray()
            for (p in old.objects()) {
                if ((p.optString("trackId") to p.optLong("playedAt")) !in removed) keep.put(p)
            }
            if (old.length() != keep.length()) file.writeText(keep.toString())
        }
        remoteRecentAt = 0
    }

    suspend fun removePlay(p: Play) {
        check(p.owner == historyOwner) { "Обнови историю" }
        if (p.owner != "guest") request("POST", "/history/remove", JSONObject()
            .put("trackId", p.track.id).put("playedAt", p.at).put("owner", p.owner))
        prune(p.owner, setOf(p.track.id to p.at))
    }

    private fun readArr(f: File): JSONArray = runCatching { JSONArray(f.readText()) }.getOrDefault(JSONArray())

    suspend fun recordPlay(t: Track, listenedSec: Int, skipped: Boolean, owner: String = historyOwner,
                           repeatOne: Boolean = false, actual: Track? = null, reason: String? = null) = fileLock.withLock {
        if (owner != historyOwner) return@withLock
        val play = JSONObject()
            .put("trackId", t.id).put("source", t.source).put("title", t.title).put("artist", t.artist)
            .put("cover", t.cover ?: JSONObject.NULL).put("duration", t.duration)
            .put("listened", listenedSec).put("skipped", skipped).put("playedAt", System.currentTimeMillis())
            .put("repeatOne", repeatOne)
        actual?.let { play.put("actualId", it.id).put("actualArtist", it.artist).put("actualTitle", it.title).put("reason", reason) }
        val histFile = File(dir, "history-$owner.json")
        val pending = File(dir, "cloud-outbox-$owner.json")
        val hist = readArr(histFile)
        val next = JSONArray().put(play)
        for (i in 0 until minOf(hist.length(), HISTORY_MAX - 1)) next.put(hist.get(i))
        histFile.writeText(next.toString())
        if (owner != "guest") {
            val out = readArr(pending).put(play)
            pending.writeText(out.toString())
        }
    }

    /**
     * Прослушивания из истории самого сервиса (Spotify «недавно прослушанное») — сразу на сервер, для итогов.
     * Сервер не дублирует то, что уже записал Nyao или прислало другое устройство
     */
    suspend fun importPlays(plays: List<Pair<Track, Long>>, owner: String = historyOwner) {
        if (owner == "guest" || owner != historyOwner) return
        if (!loggedIn || plays.isEmpty()) return
        plays.chunked(200).forEach { chunk ->
            val arr = JSONArray()
            chunk.forEach { (t, at) ->
                arr.put(
                    JSONObject().put("trackId", t.id).put("source", t.source).put("title", t.title).put("artist", t.artist)
                        .put("cover", t.cover ?: JSONObject.NULL).put("duration", t.duration).put("listened", t.duration)
                        .put("skipped", false).put("playedAt", at).put("imported", true),
                )
            }
            request("POST", "/history", JSONObject().put("owner", owner).put("plays", arr))
        }
    }

    suspend fun flush() = flushLock.withLock { sendPending() }

    private suspend fun sendPending() {
        val owner = historyOwner
        if (owner == "guest") return
        val file = File(dir, "cloud-outbox-$owner.json")
        val out = fileLock.withLock { readArr(file) }
        if (out.length() == 0) return
        var i = 0
        while (i < out.length()) {
            val chunk = JSONArray()
            for (j in i until minOf(i + 200, out.length())) chunk.put(out.get(j))
            request("POST", "/history", JSONObject().put("owner", owner).put("plays", chunk))
            i += 200
        }
        fileLock.withLock {
            val sent = out.objects().map { it.optString("trackId") to it.optLong("playedAt") }.toSet()
            val rest = JSONArray()
            for (p in readArr(file).objects()) {
                if ((p.optString("trackId") to p.optLong("playedAt")) !in sent) rest.put(p)
            }
            file.writeText(rest.toString())
        }
    }

    /** Недавно звучавшее на всех устройствах — волна это пропустит. Пропущенные треки помним дольше */
    suspend fun recentIds(days: Int = 14, skippedDays: Int = 30): Set<String> {
        val now = System.currentTimeMillis()
        val owner = historyOwner
        val ids = HashSet<String>()
        val hist = fileLock.withLock { readArr(historyFile) }
        if (owner != historyOwner) return emptySet()
        for (i in 0 until hist.length()) {
            val p = hist.optJSONObject(i) ?: continue
            val age = now - p.optLong("playedAt")
            if (age < days * DAY || (p.optBoolean("skipped") && age < skippedDays * DAY)) ids += p.optString("trackId")
        }
        if (loggedIn) {
            if (recentOwner != owner || now - remoteRecentAt > 5 * 60_000L) {
                runCatching {
                    val r = request("GET", "/history?days=$skippedDays&limit=2000")
                    val set = HashSet<String>()
                    for (p in r.arr("plays").objects()) {
                        val at = runCatching { java.time.Instant.parse(p.optString("playedAt")).toEpochMilli() }.getOrDefault(0L)
                        if (now - at < days * DAY || p.optBoolean("skipped")) set += p.optString("trackId")
                    }
                    if (owner != historyOwner) return emptySet()
                    recentOwner = owner
                    remoteRecent = set
                    remoteRecentAt = now
                }
            }
            if (owner != historyOwner) return emptySet()
            if (recentOwner == owner) ids += remoteRecent
        }
        return ids
    }

    /** Metadata is needed to suppress the same recording across services. */
    suspend fun waveHistory(): List<Track> {
        val now = System.currentTimeMillis()
        return fileLock.withLock { readArr(historyFile) }.objects()
            .filter { now - it.optLong("playedAt") < (if (it.optBoolean("skipped")) 30 else 14) * DAY }
            .mapNotNull { playToTrack(it) }
    }

    /** Недавно слушал: уникальные треки из своей истории, без пропущенных */
    suspend fun recent(limit: Int = 12): List<Track> {
        val hist = fileLock.withLock { readArr(historyFile) }
        val seen = HashSet<String>()
        val out = ArrayList<Track>()
        for (i in 0 until hist.length()) {
            val p = hist.optJSONObject(i) ?: continue
            if (p.optBoolean("skipped") || !seen.add(p.optString("trackId"))) continue
            playToTrack(p)?.let { out += it }
            if (out.size >= limit) break
        }
        return out
    }

    data class Play(val track: Track, val at: Long, val skipped: Boolean, val owner: String,
                    val listened: Int, val device: String?, val imported: Boolean, val repeatOne: Boolean,
                    val actualId: String?, val actualTitle: String?, val actualArtist: String?, val reason: String?)

    /**
     * История для экрана «История прослушиваний»: своя + с сервера (все устройства, 90 дней).
     * Одно и то же прослушивание не дублируем (тот же трек и точное время)
     */
    suspend fun historyAll(): List<Play> {
        fun at(p: JSONObject): Long = p.optLong("playedAt", 0L).takeIf { it > 0 }
            ?: runCatching { java.time.Instant.parse(p.optString("playedAt")).toEpochMilli() }.getOrDefault(0L)
        val plays = ArrayList<JSONObject>()
        val owner = historyOwner
        if (loggedIn) runCatching {
            val response = request("GET", "/history?days=90&limit=2000&sync=1")
            val removed = response.arr("removed") ?: JSONArray()
            prune(owner, (0 until removed.length()).mapNotNull { i ->
                removed.optJSONArray(i)?.let { it.optString(0) to it.optLong(1) }
            }.toSet())
            response.arr("plays").objects().forEach { plays += it }
        }
        val hist = fileLock.withLock { readArr(historyFile) }
        if (owner != historyOwner) return emptyList()
        hist.objects().forEach { plays += it }
        val sorted = plays.mapNotNull { p -> playToTrack(p)?.let { Play(it, at(p), p.optBoolean("skipped"),
            owner, p.optInt("listened", -1), p.str("device"), p.optBoolean("imported"), p.optBoolean("repeatOne"),
            p.str("actualId"), p.str("actualTitle"), p.str("actualArtist"), p.str("reason")) } }.filter { it.at > 0 }.sortedByDescending { it.at }
        val out = ArrayList<Play>()
        val seen = HashSet<Pair<String, Long>>()
        for (p in sorted) {
            if (!seen.add(p.track.id to p.at)) continue
            out += p
            if (out.size >= 3000) break
        }
        return out
    }

    /**
     * Самое прослушиваемое за days дней: сервер (все устройства) + своё неотправленное,
     * без сервера — своя история. Пропущенное не считается. → пары (трек, сколько раз)
     */
    suspend fun top(days: Int = 30): List<Pair<Track, Int>> {
        val owner = historyOwner
        val since = System.currentTimeMillis() - days * DAY
        val plays = ArrayList<JSONObject>()
        var fromServer = false
        if (loggedIn) {
            runCatching {
                val r = request("GET", "/history?days=${minOf(365, days)}&limit=2000")
                r.arr("plays").objects().forEach { plays += it }
                val out = fileLock.withLock { readArr(outboxFile) }
                for (i in 0 until out.length()) out.optJSONObject(i)?.let { if (it.optLong("playedAt") >= since) plays += it }
                fromServer = true
            }
        }
        if (!fromServer) {
            val hist = fileLock.withLock { readArr(historyFile) }
            for (i in 0 until hist.length()) hist.optJSONObject(i)?.let { if (it.optLong("playedAt") >= since) plays += it }
        }
        if (owner != historyOwner) return emptyList()
        val counts = LinkedHashMap<String, Pair<JSONObject, Int>>()
        for (p in plays) {
            if (p.optBoolean("skipped")) continue
            val id = p.optString("trackId")
            if (id.isEmpty()) continue
            val cur = counts[id]
            counts[id] = (cur?.first ?: p) to ((cur?.second ?: 0) + 1)
        }
        return counts.values.sortedByDescending { it.second }.mapNotNull { (p, n) -> playToTrack(p)?.let { it to n } }
    }

    private fun playToTrack(p: JSONObject): Track? {
        val id = p.optString("trackId")
        val i = id.indexOf(':')
        if (i <= 0) return null
        return Track(id = id, source = p.str("source") ?: id.substring(0, i), srcId = id.substring(i + 1), title = p.optString("title"), artist = p.optString("artist"), duration = p.optInt("duration"), cover = p.str("cover"))
    }

    // ---------- Синхронизация настроек и миксов ----------

    class StateHandler(val get: () -> Any, val set: (Any) -> Unit, val merge: ((Any, Any) -> Any)? = null)

    suspend fun pushState(key: String, data: Any) {
        val at = System.currentTimeMillis()
        prefs.setCloudStamp(key, at)
        if (!loggedIn) return
        request("PUT", "/state/$key", JSONObject().put("data", data).put("updatedAt", at))
    }

    /** Сверка с сервером: где свежее, оттуда и берём. Возвращает ключи, которые поменялись здесь */
    suspend fun syncState(handlers: Map<String, StateHandler>): List<String> {
        if (!loggedIn) return emptyList()
        val remote = request("GET", "/state")
        val changed = ArrayList<String>()
        for ((key, h) in handlers) {
            val r = remote.optJSONObject(key)
            val rAt = r?.optLong("updatedAt") ?: 0L
            val rData = r?.opt("data")
            val localAt = prefs.cloudStamp(key)
            when {
                r != null && rData != null && localAt == 0L && h.merge != null -> {
                    val merged = h.merge.invoke(h.get(), rData)
                    h.set(merged)
                    pushState(key, merged)
                    changed += key
                }
                r != null && rData != null && rAt > localAt -> {
                    h.set(rData)
                    prefs.setCloudStamp(key, rAt)
                    changed += key
                }
                localAt > 0 && (r == null || localAt > rAt) ->
                    request("PUT", "/state/$key", JSONObject().put("data", h.get()).put("updatedAt", localAt))
                r == null && localAt == 0L -> pushState(key, h.get())
            }
        }
        return changed
    }

    // ---------- «Сейчас играет» ----------

    /** Смену трека и паузу шлём сразу, остальное — не чаще раза в 20 секунд */
    suspend fun setNow(t: Track?, positionSec: Double, playing: Boolean, volume: Double? = null, force: Boolean = false, queue: HandoffQueue? = null) {
        if (!loggedIn) return
        val key = "${t?.id ?: "-"}|$playing"
        val now = System.currentTimeMillis()
        if (!force && queue == null && key == lastNowKey && now - lastNowAt < 20_000) return
        lastNowKey = key
        lastNowAt = now
        val body = JSONObject().put("position", positionSec).put("playing", playing).put("context", Repo.mode.value.name.lowercase())
        if (volume != null) body.put("volume", volume)
        if (t != null) body.put("track", trackJson(t))
        if (queue != null) body.put(
            "queue",
            JSONObject().put("tracks", JSONArray().apply { queue.tracks.take(100).forEach { put(trackJson(it)) } })
                .put("index", queue.index).put("label", queue.label).put("mode", queue.mode),
        )
        request("PUT", "/now", body)
    }

    // ---------- Живые события, Nyao Connect, «Слушать вместе», итоги ----------

    /** Длинный опрос: ждёт до 25 секунд, пока для этого устройства что-то появится */
    suspend fun events(cursor: Long): Pair<Long, List<JSONObject>> {
        val r = request("GET", "/events?cursor=$cursor", long = true)
        return r.optLong("cursor", cursor) to r.arr("events").objects()
    }

    suspend fun connectDevices(): List<ConnectDevice> = request("GET", "/connect/devices").arr("devices").objects().map { parseDevice(it) }

    fun parseQueue(q: JSONObject?): HandoffQueue? {
        q ?: return null
        val tracks = q.arr("tracks").objects().mapNotNull { parseTrack(it) }
        if (tracks.isEmpty()) return null
        return HandoffQueue(tracks, q.optInt("index").coerceIn(0, tracks.lastIndex), q.optString("label"), q.optString("mode", "list"))
    }

    fun parseDevice(d: JSONObject) = ConnectDevice(
        deviceId = d.optString("deviceId"), device = d.optString("device"), platform = d.optString("platform"),
        current = d.optBoolean("current"), online = d.optBoolean("online", true),
        track = d.obj("track")?.let { parseTrack(it) }, positionSec = d.optDouble("position", 0.0), playing = d.optBoolean("playing"),
        updatedAt = d.optLong("updatedAt", System.currentTimeMillis()), volume = if (d.has("volume") && !d.isNull("volume")) d.optDouble("volume") else null,
        lastSeen = d.str("lastSeen"),
        queue = parseQueue(d.obj("queue")),
    )

    suspend fun connectCmd(deviceId: String, cmd: String, args: JSONObject = JSONObject()) {
        request("POST", "/connect/$deviceId/cmd", JSONObject().put("cmd", cmd).put("args", args))
    }

    fun trackJson(t: Track): JSONObject = JSONObject().put("id", t.id).put("source", t.source).put("srcId", t.srcId).put("title", t.title).put("artist", t.artist)
        .put("album", t.album).put("albumId", t.albumId ?: JSONObject.NULL).put("duration", t.duration).put("cover", t.cover ?: JSONObject.NULL)

    fun parseTrack(t: JSONObject): Track? {
        val track = Track(
            id = t.optString("id"), source = t.optString("source"), srcId = t.optString("srcId"),
            title = t.optString("title"), artist = t.optString("artist"), album = t.optString("album"),
            albumId = t.str("albumId"), duration = t.optInt("duration"), cover = t.str("cover"),
        )
        return if (track.id.isEmpty() || track.srcId.isEmpty()) null else track
    }

    fun parseRoom(o: JSONObject?, isHost: Boolean? = null): Room? {
        o ?: return null
        val st = o.obj("state")
        return Room(
            code = o.optString("code"),
            hostName = o.obj("host")?.optString("name") ?: "Хост",
            hostPicture = o.obj("host")?.str("picture"),
            members = o.arr("members").objects().map { it.optString("name") },
            isHost = isHost ?: o.optBoolean("isHost"),
            state = st?.let { RoomState(it.obj("track")?.let { t -> parseTrack(t) }, it.optDouble("position", 0.0), it.optBoolean("playing")) },
        )
    }

    suspend fun roomCurrent(): Room? = if (!loggedIn) null else parseRoom(request("GET", "/rooms/current").obj("room"))
    suspend fun roomCreate(): Room = parseRoom(request("POST", "/rooms").obj("room"))!!
    suspend fun roomJoin(code: String): Room = parseRoom(request("POST", "/rooms/$code/join").obj("room"))!!
    suspend fun roomLeave(code: String) {
        runCatching { request("POST", "/rooms/$code/leave") }
    }
    suspend fun roomState(code: String, t: Track?, positionSec: Double, playing: Boolean) {
        val body = JSONObject().put("position", positionSec).put("playing", playing).put("track", t?.let { trackJson(it) } ?: JSONObject.NULL)
        request("PUT", "/rooms/$code/state", body)
    }
    suspend fun roomReact(code: String, emoji: String) {
        request("POST", "/rooms/$code/react", JSONObject().put("emoji", emoji))
    }

    suspend fun recapEnabled(): Boolean {
        val channel = org.nyao.music.BuildConfig.CHANNEL
        return request("GET", "/flags?channel=$channel&platform=android")
            .optJSONObject("flags")?.opt("recap_2026") == true
    }

    suspend fun stats(period: String, year: Int? = null): JSONObject {
        val tz = java.util.TimeZone.getDefault().getOffset(System.currentTimeMillis()) / 60_000
        return request("GET", "/stats?period=$period&tz=$tz" + (year?.let { "&year=$it" } ?: ""))
    }

    // ---------- Мини-соцсеть: профиль, друзья, приглашения, входящие ----------

    fun parseCard(o: JSONObject?): UserCard? {
        o ?: return null
        val id = o.optString("id")
        if (id.isEmpty()) return null
        return UserCard(id, o.optString("nick"), o.optString("name"), o.str("picture"), o.str("shape") ?: o.str("avatarShape"), o.str("color"))
    }

    private fun parseNow(o: JSONObject?): FriendNow? {
        o ?: return null
        val t = parseTrack(o.obj("track") ?: return null) ?: return null
        return FriendNow(t, o.optBoolean("playing"), o.optLong("updatedAt"))
    }

    fun parseFriendNow(o: JSONObject?): FriendNow? = parseNow(o)

    private fun parseProfile(o: JSONObject) = MyProfile(
        nick = o.optString("nick"), nickSet = o.optBoolean("nickSet"), bio = o.optString("bio"),
        visibility = o.optString("visibility", "friends"), showNow = o.optBoolean("showNow", true),
        showStats = o.optBoolean("showStats", true), showLikes = o.optBoolean("showLikes"), invisible = o.optBoolean("invisible"),
        allowDuo = o.optBoolean("allowDuo", true),
        color = o.str("color"), avatarShape = o.optString("avatarShape", "cookie"), banner = o.str("banner"),
        links = parseLinks(o), statusTrack = o.obj("statusTrack")?.let { parseTrack(it) },
    )

    private fun parseLinks(o: JSONObject): List<ProfileLink> =
        o.arr("links").objects().mapNotNull { l -> l.str("url")?.let { ProfileLink(l.optString("kind", "site"), it) } }

    /** Баннер профиля: JPEG в base64 (уже обрезан до 3:1 и сжат) */
    suspend fun uploadBanner(base64: String): MyProfile = parseProfile(request("POST", "/profile/banner", JSONObject().put("image", base64)))

    suspend fun profile(): MyProfile = parseProfile(request("GET", "/profile"))

    suspend fun updateProfile(changes: JSONObject): MyProfile = parseProfile(request("PUT", "/profile", changes))

    /** null — ник свободен, иначе текст ошибки */
    suspend fun checkNick(nick: String): String? {
        val o = request("GET", "/nick/check?nick=" + java.net.URLEncoder.encode(nick, "UTF-8"))
        return if (o.optBoolean("ok")) null else o.optString("error", "Ник не подходит")
    }

    suspend fun searchUsers(q: String): List<SearchUser> =
        request("GET", "/users/search?q=" + java.net.URLEncoder.encode(q, "UTF-8")).arr("users").objects().mapNotNull { o ->
            parseCard(o)?.let { SearchUser(it, o.optString("relation", "none")) }
        }

    suspend fun user(key: String): PublicProfile {
        val o = request("GET", "/users/" + java.net.URLEncoder.encode(key, "UTF-8"))
        val st = o.obj("stats")
        return PublicProfile(
            user = parseCard(o)!!,
            relation = o.optString("relation", "none"),
            private = o.optBoolean("private"),
            bio = o.optString("bio"),
            friends = o.optInt("friends"),
            now = parseNow(o.obj("now")),
            badges = o.arr("badges").objects().map { Badge(it.optString("id"), it.optString("emoji"), it.optString("title"), it.optString("mark"), it.optString("tone")) },
            banner = o.str("banner"),
            links = parseLinks(o),
            statusTrack = o.obj("statusTrack")?.let { parseTrack(it) },
            duo = o.optBoolean("duo", true),
            stats = st?.let { s ->
                UserStats(
                    minutes = s.optInt("minutes"), plays = s.optInt("plays"),
                    topArtists = s.arr("topArtists").objects().map { TopArtist(it.optString("name"), it.optInt("plays")) },
                    topTracks = s.arr("topTracks").objects().mapNotNull { t ->
                        val id = t.optString("trackId")
                        if (id.isBlank()) null
                        else Track(id = id, source = id.substringBefore(':'), srcId = id.substringAfter(':'), title = t.optString("title"), artist = t.optString("artist"), album = "", duration = 0, cover = t.str("cover")) to t.optInt("plays")
                    },
                )
            },
        )
    }

    /** → (друзья, входящие заявки, исходящие) */
    suspend fun friends(): Triple<List<Friend>, List<UserCard>, List<UserCard>> {
        val o = request("GET", "/friends")
        val friends = o.arr("friends").objects().mapNotNull { f -> parseCard(f)?.let { Friend(it, parseNow(f.obj("now")), f.optBoolean("online")) } }
        return Triple(friends, o.arr("incoming").objects().mapNotNull { parseCard(it) }, o.arr("outgoing").objects().mapNotNull { parseCard(it) })
    }

    suspend fun requestFriend(nick: String? = null, userId: String? = null): String =
        request("POST", "/friends/request", JSONObject().apply { nick?.let { put("nick", it) }; userId?.let { put("userId", it) } }).optString("relation")

    suspend fun acceptFriend(id: String): String = request("POST", "/friends/$id/accept").optString("relation")
    suspend fun removeFriend(id: String) { request("DELETE", "/friends/$id") }
    suspend fun block(id: String) { request("POST", "/blocks/$id") }
    suspend fun unblock(id: String) { request("DELETE", "/blocks/$id") }
    suspend fun blocked(): List<UserCard> = request("GET", "/blocks").arr("users").objects().mapNotNull { parseCard(it) }

    suspend fun invite(): Invite {
        val o = request("POST", "/invites")
        return Invite(o.optString("code"), o.optString("url"), o.optLong("expiresAt"))
    }

    /** Кто зовёт по приглашению (ничего не меняет) → (карточка, отношение) */
    suspend fun invitePreview(code: String): Pair<UserCard?, String> {
        val o = request("GET", "/invites/$code")
        return parseCard(o.obj("user")) to o.optString("relation", "none")
    }

    /** Открыть приглашение друга: сразу друзья. → карточка того, кто пригласил */
    suspend fun useInvite(code: String): Pair<String, UserCard?> {
        val o = request("POST", "/invites/$code/use")
        return o.optString("relation") to parseCard(o.obj("user"))
    }

    suspend fun tasteMatch(friendId: String): TasteMatch {
        val o = request("GET", "/friends/$friendId/match")
        return TasteMatch(o.optInt("percent"), o.arr("commonArtists").let { a -> (0 until (a?.length() ?: 0)).map { a!!.optString(it) } }, o.optBoolean("enough"))
    }

    /** «Микс на двоих»: (название, треки) */
    suspend fun duoMix(friendId: String): Pair<String, List<Track>> {
        val o = request("GET", "/friends/$friendId/mix")
        return o.optString("title") to o.arr("tracks").objects().mapNotNull { parseTrack(it) }
    }

    suspend fun shareTrack(to: String, t: Track, emoji: String? = null) {
        request("POST", "/share", JSONObject().put("to", to).put("track", trackJson(t)).apply { emoji?.let { put("emoji", it) } })
    }

    suspend fun inviteToRoom(friendId: String) { request("POST", "/friends/$friendId/invite") }

    suspend fun reactToFriend(friendId: String, emoji: String, t: Track?) {
        request("POST", "/friends/$friendId/react", JSONObject().put("emoji", emoji).apply { t?.let { put("track", trackJson(it)) } })
    }

    fun parseInbox(o: JSONObject): InboxItem? {
        val from = parseCard(o.obj("from")) ?: return null
        return InboxItem(
            id = o.optString("id"), kind = o.optString("kind"), from = from,
            track = o.obj("track")?.let { parseTrack(it) }, emoji = o.str("emoji"), code = o.str("code"),
            createdAt = o.optLong("createdAt", System.currentTimeMillis()), read = o.optBoolean("read"),
        )
    }

    suspend fun inbox(): List<InboxItem> = request("GET", "/inbox").arr("items").objects().mapNotNull { parseInbox(it) }

    suspend fun readInbox() { request("POST", "/inbox/read", JSONObject().put("all", true)) }

    suspend fun setPushToken(token: String?) {
        request("PUT", "/push/token", JSONObject().put("token", token ?: "").put("platform", "android"))
    }

    suspend fun others(): List<RemoteNow> {
        if (!loggedIn) return emptyList()
        return request("GET", "/now").arr("devices").objects().mapNotNull { d ->
            val t = d.obj("track") ?: return@mapNotNull null
            val track = Track(
                id = t.optString("id"), source = t.optString("source"), srcId = t.optString("srcId"),
                title = t.optString("title"), artist = t.optString("artist"), album = t.optString("album"),
                albumId = t.str("albumId"), duration = t.optInt("duration"), cover = t.str("cover"),
            )
            if (track.id.isEmpty() || track.srcId.isEmpty()) return@mapNotNull null
            RemoteNow(d.optString("deviceId"), d.optString("device"), d.optString("platform"), track, d.optDouble("position", 0.0), d.optBoolean("playing"), d.optLong("updatedAt"), parseQueue(d.obj("queue")))
        }
    }
}

/** Устройство для Nyao Connect */
data class ConnectDevice(
    val deviceId: String, val device: String, val platform: String, val current: Boolean, val online: Boolean,
    val track: Track?, val positionSec: Double, val playing: Boolean, val updatedAt: Long, val volume: Double?, val lastSeen: String?,
    val queue: HandoffQueue? = null,
) {
    /** Где сейчас трек: позиция + сколько прошло с последнего сообщения */
    fun livePosition(now: Long = System.currentTimeMillis()): Double {
        val p = positionSec + if (playing) (now - updatedAt) / 1000.0 else 0.0
        val d = track?.duration ?: 0
        return if (d > 0) minOf(p, d.toDouble()) else p
    }
}

data class RoomState(val track: Track?, val positionSec: Double, val playing: Boolean)
data class Room(val code: String, val hostName: String, val hostPicture: String?, val members: List<String>, val isHost: Boolean, val state: RoomState?)

data class Maintenance(val active: Boolean = false, val title: String = "", val text: String = "", val until: String = "")

/** Статус с сервера Nyao: техработы (заглушка) и какие сервисы сейчас лежат (их пропускаем) */
data class SvcStatus(val maintenance: Maintenance = Maintenance(), val outages: List<String> = emptyList())
