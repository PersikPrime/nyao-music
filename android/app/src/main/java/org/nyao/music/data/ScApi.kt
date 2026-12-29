package org.nyao.music.data

import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap

/**
 * SoundCloud через внутреннее API сайта (api-v2.soundcloud.com) — перенос providers/soundcloud.js.
 * client_id берётся из скриптов soundcloud.com, вход — OAuth-токен из cookie oauth_token.
 * Звук на Android всегда идёт через HLS — ExoPlayer умеет его сам, вместе с перемоткой.
 */
class ScApi(private val prefs: Prefs) {

    companion object {
        private const val API = "https://api-v2.soundcloud.com"
        /** Тот же User-Agent, что у окна входа: cookie защиты DataDome привязана к нему */
        const val LOGIN_UA = "Mozilla/5.0 (Android 14; Mobile; rv:140.0) Gecko/140.0 Firefox/140.0"
        const val UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36"

        fun bigArtwork(url: String?): String? = url?.replace(Regex("-(large|t\\d+x\\d+|small|tiny|badge|crop)\\."), "-t500x500.")

        fun mapTrack(t: JSONObject?): Track? {
            if (t == null || !t.has("id")) return null
            if (t.str("kind")?.let { it != "track" } == true) return null
            val user = t.obj("user")
            val id = t.opt("id").toString()
            val policy = t.str("policy")
            return Track(
                id = "sc:$id",
                source = SOURCE_SC,
                srcId = id,
                title = t.str("title") ?: "Без названия",
                artist = t.obj("publisher_metadata")?.str("artist") ?: user?.str("username") ?: "SoundCloud",
                duration = ((if (t.has("full_duration")) t.optLong("full_duration") else t.optLong("duration")) / 1000).toInt(),
                cover = bigArtwork(t.str("artwork_url") ?: user?.str("avatar_url")),
                // BLOCK — недоступен в стране, SNIP — только отрывок (нужен Go+)
                available = policy != "BLOCK" && policy != "SNIP" && t.optBoolean("streamable", true),
            )
        }
    }

    internal val oauth = ScOAuth(prefs)
    internal val connected = kotlinx.coroutines.flow.MutableStateFlow(false)
    internal val sessionKey get() = oauth.account?.uid?.let { "uid:$it" } ?: prefs.scToken
    val loggedIn: Boolean get() = !sessionKey.isNullOrBlank()

    /** Ссылка на проверку DataDome, если SoundCloud её попросил (окно показывает NyaoRoot) */
    val captcha = kotlinx.coroutines.flow.MutableStateFlow<String?>(null)
    @Volatile private var captchaShownAt = 0L

    @Volatile private var clientId: String? = null
    @Volatile private var account: Pair<String?, Account>? = null
    var onAccount: (String, String?) -> Unit = { _, _ -> }
    private val raw = ConcurrentHashMap<String, JSONObject>()

    private val clientLock = Mutex()
    private data class Prepared(val url: String, val created: Long, val expires: Long)
    data class Link(val url: String, val ageMs: Long? = null)
    private val prepared = object : LinkedHashMap<String, Prepared>() {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Prepared>?): Boolean = size > 3
    }
    private val locks = Array(16) { Mutex() }

    fun reset() {
        synchronized(prepared) { prepared.clear() }
        raw.clear()
        account = null
    }

    private suspend fun getText(url: String): String {
        val (code, text) = Net.call(Request.Builder().url(url).header("User-Agent", UA).build())
        if (code !in 200..299) throw ApiException("SoundCloud: $code", code)
        return text
    }

    /** client_id из JS-бандлов soundcloud.com */
    private suspend fun clientId(force: Boolean = false): String {
        val prior = clientId
        if (!force && prior != null) return prior
        return clientLock.withLock {
            clientId?.takeIf { !force || it != prior } ?: loadClientId()
        }
    }

    private suspend fun loadClientId(): String {
        val page = getText("https://soundcloud.com/")
        val scripts = Regex("<script[^>]+src=\"(https://a-v2\\.sndcdn\\.com/assets/[^\"]+\\.js)\"").findAll(page).map { it.groupValues[1] }.toList().reversed()
        for (src in scripts) {
            val js = runCatching { getText(src) }.getOrNull() ?: continue
            val m = Regex("client_id\\s*[:=]\\s*\"([A-Za-z0-9]{32})\"").find(js) ?: Regex("client_id=([A-Za-z0-9]{32})").find(js)
            if (m != null) return m.groupValues[1].also { clientId = it }
        }
        throw ApiException("SoundCloud: не удалось получить client_id")
    }

    private suspend fun request(method: String, path: String, query: Map<String, String> = emptyMap(), retry: Boolean = true, interactive: Boolean = false, expectedToken: String? = prefs.scToken): Any? {
        val token = expectedToken
        val base = if (path.startsWith("http")) path else API + path
        val url = base.toHttpUrl().newBuilder().apply {
            setQueryParameter("client_id", clientId())
            query.forEach { (k, v) -> setQueryParameter(k, v) }
        }.build()
        val body = if (method == "PUT" || method == "POST") ByteArray(0).toRequestBody(null) else null
        val rb = Request.Builder().url(url).method(method, body)
            .header("User-Agent", UA)
            .header("Accept", "application/json")
            .header("Origin", "https://soundcloud.com")
            .header("Referer", "https://soundcloud.com/")
        if (token != prefs.scToken) throw ApiException("Аккаунт SoundCloud изменился — повтори запрос")
        token?.let { rb.header("Authorization", "OAuth $it") }
        if (method != "GET") {
            // Запись (лайки) проверяет защита DataDome: отправляем cookie из окна входа и его же User-Agent
            runCatching { android.webkit.CookieManager.getInstance().getCookie("https://soundcloud.com") }.getOrNull()?.let { rb.header("Cookie", it) }
            rb.header("User-Agent", LOGIN_UA)
        }
        val (code, text) = Net.call(rb.build())
        if ((code == 401 || code == 403) && retry && !loggedIn) {
            if (clientId == url.queryParameter("client_id")) clientId(force = true)
            return request(method, path, query, retry = false, interactive = interactive, expectedToken = token)
        }
        if (code == 403 && text.contains("captcha-delivery.com")) {
            // ссылка на проверку DataDome — окно с ней откроется в приложении
            Regex("https://[a-z.]*captcha-delivery\\.com/[^\"\\s]+").find(text)?.value?.replace("\\u0026", "&")?.let {
                // не чаще раза в полчаса, чтобы фоновые попытки не выдёргивали окно снова и снова
                if (interactive && System.currentTimeMillis() - captchaShownAt > 30 * 60_000L) {
                    captchaShownAt = System.currentTimeMillis()
                    captcha.value = it
                }
            }
            throw ApiException("SoundCloud просит пройти проверку (капчу)", 403)
        }
        if (code !in 200..299) throw ApiException("SoundCloud $method ${url.encodedPath}: $code", code)
        val t = text.trim()
        if (t.isEmpty()) return null
        return if (t.startsWith("[")) JSONArray(t) else JSONObject(t)
    }

    private suspend fun obj(path: String, query: Map<String, String> = emptyMap()) = request("GET", path, query) as? JSONObject ?: JSONObject()

    private fun remember(list: List<JSONObject>): List<Track> {
        list.forEach { raw[it.opt("id").toString()] = it }
        return list.mapNotNull { mapTrack(it) }
    }

    suspend fun account(): Account {
        oauth.account?.let { return it }
        val token = prefs.scToken
        account?.takeIf { it.first == token }?.let { return it.second }
        val me = obj("/me")
        if (token != prefs.scToken) throw ApiException("Аккаунт SoundCloud изменился — повтори запрос")
        return Account(me.str("username") ?: "SoundCloud", uid = me.opt("id")?.toString()).also { account = token to it; it.uid?.let { uid -> onAccount(uid, token) } }
    }

    private suspend fun uid(): String = account().uid ?: throw ApiException("SoundCloud не вернул id пользователя")

    /** Добирает треки, у которых пришёл только id */
    private suspend fun fullTracks(items: List<JSONObject>): List<JSONObject> {
        val full = HashMap<String, JSONObject>()
        items.filter { it.has("title") }.forEach { full[it.opt("id").toString()] = it }
        val missing = items.filter { !it.has("title") }.map { it.opt("id").toString() }
        missing.chunked(50).forEach { chunk ->
            (request("GET", "/tracks", mapOf("ids" to chunk.joinToString(","))) as? JSONArray).objects().forEach { full[it.opt("id").toString()] = it }
        }
        return items.mapNotNull { full[it.opt("id").toString()] }
    }

    suspend fun likedTracks(limit: Int = 5000): List<Track> {
        oauth.account?.uid?.let { return oauth.pages(it, "/me/likes/tracks", limit).mapNotNull { t -> mapTrack(t) } }
        val out = ArrayList<JSONObject>()
        val dates = HashMap<String, Long>()
        var res = obj("/users/${uid()}/track_likes", mapOf("limit" to "200"))
        for (page in 0 until 30) {
            res.arr("collection").objects().forEach { item ->
                item.obj("track")?.let { track ->
                    out += track
                    dates[track.opt("id").toString()] = runCatching { java.time.Instant.parse(item.optString("created_at")).toEpochMilli() }.getOrDefault(0L)
                }
            }
            val next = res.str("next_href")
            if (out.size >= limit || next == null) break
            res = obj(next)
        }
        return remember(out.take(limit)).map { it.copy(likedAt = dates[it.srcId] ?: 0L) }
    }

    suspend fun playlists(): List<Playlist> {
        val lists = oauth.account?.uid?.let { oauth.pages(it, "/me/playlists", 500) }
            ?: obj("/users/${uid()}/playlists", mapOf("limit" to "50")).arr("collection").objects()
        return lists.map { p ->
            Playlist(
                id = "sc:${p.opt("id")}",
                source = SOURCE_SC,
                title = p.optString("title"),
                count = p.optInt("track_count"),
                cover = bigArtwork(p.str("artwork_url") ?: p.arr("tracks").objects().firstOrNull()?.str("artwork_url")),
            )
        }

    }

    suspend fun playlistTracks(id: String): List<Track> {
        oauth.account?.uid?.let {
            val key = id.removePrefix("sc:").toLong()
            return oauth.pages(it, "/playlists/soundcloud%3Aplaylists%3A$key/tracks", 5000).mapNotNull { t -> mapTrack(t) }
        }
        val p = obj("/playlists/${id.removePrefix("sc:")}")
        return remember(fullTracks(p.arr("tracks").objects()))
    }

    suspend fun search(q: String): List<Track> = remember(obj("/search/tracks", mapOf("q" to q, "limit" to "30")).arr("collection").objects())

    suspend fun related(srcId: String): List<Track> = remember(obj("/tracks/$srcId/related", mapOf("limit" to "30")).arr("collection").objects())

    suspend fun like(srcId: String, on: Boolean, interactive: Boolean = false, expectedToken: String? = sessionKey) {
        val token = expectedToken
        if (token != sessionKey) throw ApiException("Аккаунт SoundCloud изменился — повтори запрос")
        oauth.account?.uid?.let {
            if (token != "uid:$it") throw ApiException("Сменился аккаунт SoundCloud")
            return oauth.like(it, srcId, on)
        }
        val me = uid()
        if (token != sessionKey) throw ApiException("Аккаунт SoundCloud изменился — повтори запрос")
        request(if (on) "PUT" else "DELETE", "/users/$me/track_likes/$srcId", interactive = interactive, expectedToken = token)
    }

    /** Пул для «Моей волны»: «похожие» на случайные лайки */
    suspend fun wavePool(diversity: String, exclude: Set<String>, size: Int = 20, fresh: Int = 60): List<Track> {
        val liked = runCatching { likedTracks(200) }.getOrDefault(emptyList()).filter { it.available }
        val likedIds = liked.map { it.id }.toSet()
        val pool = LinkedHashMap<String, Track>()
        for (seed in Freshness.recencyPick(liked, 3, fresh)) {
            runCatching { related(seed.srcId) }.getOrDefault(emptyList()).forEach { t ->
                if (!t.available || t.id in exclude) return@forEach
                if (diversity == "discover" && t.id in likedIds) return@forEach
                pool.putIfAbsent(t.id, t)
            }
            if (pool.size >= size) break
        }
        if (diversity == "favorite") Freshness.recencyPick(liked.filter { it.id !in exclude }, (size + 2) / 3, fresh).forEach { pool.putIfAbsent(it.id, it) }
        return pool.values.shuffled().take(size)
    }

    /** Подробности трека: жанр, год, лейбл, прослушивания */
    suspend fun trackDetails(srcId: String): TrackDetails {
        val t = raw[srcId]?.takeIf { it.has("created_at") } ?: freshTrack(srcId)
        val pm = t.obj("publisher_metadata")
        return TrackDetails(
            year = (t.str("release_date") ?: t.str("created_at"))?.take(4)?.toIntOrNull(),
            genre = t.str("genre"),
            label = t.str("label_name") ?: pm?.str("publisher"),
            plays = if (t.has("playback_count")) t.optLong("playback_count") else null,
            explicit = pm?.optBoolean("explicit") == true,
        )
    }

    /** Забыть сохранённый трек: при следующем запросе возьмём свежий (с новым track_authorization) */
    fun forget(srcId: String) {
        synchronized(prepared) { prepared.remove(srcId) }
        raw.remove(srcId)
    }

    private suspend fun freshTrack(srcId: String): JSONObject =
        (request("GET", "/tracks", mapOf("ids" to srcId)) as? JSONArray).objects().firstOrNull()?.also { raw[srcId] = it }
            ?: throw ApiException("SoundCloud не нашёл трек")

    /**
     * Ссылка на HLS-плейлист трека (mp3-куски, если есть, иначе AAC). Блокирующий — из потока загрузки.
     * SoundCloud время от времени отвечает 404 на рабочие треки (протухший track_authorization, сбой CDN) —
     * тогда берём трек заново, пробуем другие форматы, обновляем client_id и пробуем ещё раз.
     */
    fun hlsUrl(srcId: String): String = hlsLink(srcId).url
    fun hlsLink(srcId: String): Link = kotlinx.coroutines.runBlocking { resolveHls(srcId, false) }

    suspend fun prepareHls(srcId: String) { resolveHls(srcId, true) }

    private suspend fun resolveHls(srcId: String, ahead: Boolean): Link =
        locks[srcId.hashCode() and 15].withLock {
            val now = android.os.SystemClock.elapsedRealtime()
            val cached = synchronized(prepared) {
                prepared.values.removeAll { it.expires <= now }
                if (ahead) prepared[srcId] else prepared.remove(srcId)
            }
            if (cached != null) return@withLock Link(cached.url, now - cached.created)
            val token = sessionKey
            val url = loadHls(srcId, ahead)
            if (token != sessionKey) throw ApiException("Аккаунт SoundCloud изменился — повтори запрос")
            if (ahead) {
                val created = android.os.SystemClock.elapsedRealtime()
                val ttl = StreamPolicy.lifetimeMs(url, System.currentTimeMillis())
                if (ttl > 0) synchronized(prepared) {
                    if (token == sessionKey) prepared[srcId] = Prepared(url, created, created + ttl)
                }
            }
            Link(url)
        }

    private suspend fun loadHls(srcId: String, ahead: Boolean): String {
        var last: Exception = ApiException("SoundCloud не отдал ссылку")
        for (round in 0 until (if (ahead) 1 else 4)) {
            if (round > 0) {
                raw.remove(srcId)
                kotlinx.coroutines.delay(300L * round)
            }
            if (round == 2) runCatching { clientId(force = true) }
            val t = try {
                raw[srcId]?.takeIf { it.obj("media") != null } ?: freshTrack(srcId)
            } catch (e: ApiException) {
                last = e
                if (e.code == 0) throw e
                continue
            }
            val list = t.obj("media")?.arr("transcodings").objects().filter {
                val f = it.obj("format")
                f?.optString("protocol") == "hls" && !it.optBoolean("snipped", false) &&
                    f.optString("mime_type").let { m -> m.contains("mpeg") || m.contains("mp4") || m.contains("aac") }
            }.sortedBy { if (it.obj("format")?.optString("mime_type")?.contains("mpeg") == true) 0 else 1 }
            if (list.isEmpty()) throw ApiException(if (t.str("policy") == "SNIP") "Трек только для SoundCloud Go+" else "У трека нет доступного потока")
            val q = t.str("track_authorization")?.let { mapOf("track_authorization" to it) } ?: emptyMap()
            for (tr in list) {
                try {
                    val url = (request("GET", tr.optString("url"), q) as? JSONObject)?.str("url")
                    if (url != null) return url
                } catch (e: ApiException) {
                    last = e
                    // 404/401/403/429/5xx — повторяем, остальное (капча и т.п.) сразу наверх
                    if (e.code != 404 && e.code != 401 && e.code != 403 && e.code != 429 && e.code < 500) throw e
                    if (e.message?.contains("капч") == true) throw e
                }
            }
        }
        throw last
    }
}
