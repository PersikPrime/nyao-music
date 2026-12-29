package org.nyao.music.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64

/** Browser OAuth. The client secret stays on the same server as for desktop. */
internal class ScOAuth(private val prefs: Prefs) {
    companion object {
        const val REDIRECT = "nyao://soundcloud/callback"
        private const val API = "https://api.soundcloud.com"
        private val client by lazy { Net.client.newBuilder().followRedirects(false).retryOnConnectionFailure(false).build() }
        private fun encode(bytes: ByteArray) = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
        private fun random() = encode(ByteArray(48).also { SecureRandom().nextBytes(it) })
        fun challenge(verifier: String) = encode(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray()))
        fun apiUrl(path: String) = (if (path.startsWith("/") && !path.startsWith("//")) API + path else path)
            .toHttpUrl().also {
                require(it.isHttps && it.host == "api.soundcloud.com" && it.port == 443 &&
                    it.username.isEmpty() && it.password.isEmpty())
            }
        fun valid(p: JSONObject, state: String, now: Long) =
            state.isNotEmpty() && p.optString("state") == state && now - p.getLong("created") in 0..180_000L

        fun normalize(item: JSONObject): JSONObject? {
            val id = item.str("id") ?: item.str("urn")?.substringAfterLast(':') ?: return null
            return if (id.toLongOrNull() != null) item.put("id", id) else null
        }
    }

    private val refresh = Mutex()
    private var generation = 0L
    @Volatile private var expired = false
    @Volatile private var session = prefs.scOAuth?.let { runCatching { JSONObject(it) }.getOrNull() }
    val account: Account? get() = session?.let { Account(it.getString("name"), uid = it.getString("uid")) }

    @Synchronized fun clear(token: String?) {
        generation++
        prefs.scPending = null
        prefs.replaceSc(null, token)
        expired = false
        session = null
    }

    private suspend fun send(req: Request): String = withContext(Dispatchers.IO) {
        client.newCall(req).execute().use {
            if (!it.isSuccessful) throw ApiException("SoundCloud · HTTP ${it.code}", it.code)
            it.body?.string().orEmpty()
        }
    }

    private suspend fun broker(body: JSONObject? = null): JSONObject {
        val path = if (body == null) "config" else "token"
        val req = Request.Builder().url("${NyaoCloud.BASE}/auth/soundcloud/$path")
        if (body != null) req.post(body.toString().toRequestBody("application/json".toMediaType()))
        return JSONObject(send(req.build()))
    }

    suspend fun begin(): String {
        val attempt = synchronized(this) { prefs.scPending = null; ++generation }
        val config = broker()
        val id = config.str("clientId") ?: throw ApiException("Вход через браузер пока недоступен")
        require(config.getString("redirectUri") == REDIRECT)
        val state = random()
        val verifier = random()
        synchronized(this) {
            check(attempt == generation)
            prefs.scPending = JSONObject().put("created", System.currentTimeMillis())
                .put("state", state).put("verifier", verifier).toString()
        }
        return "https://secure.soundcloud.com/authorize".toHttpUrl().newBuilder()
            .addQueryParameter("client_id", id).addQueryParameter("redirect_uri", REDIRECT)
            .addQueryParameter("response_type", "code").addQueryParameter("state", state)
            .addQueryParameter("code_challenge_method", "S256").addQueryParameter("code_challenge", challenge(verifier))
            .build().toString()
    }

    private fun tokens(data: JSONObject): JSONObject {
        require(data.str("access_token") != null && data.str("refresh_token") != null)
        val ttl = data.getLong("expires_in")
        require(ttl in 1..31_536_000L)
        return data.put("expires", System.currentTimeMillis() + ttl * 1000)
    }

    suspend fun finish(state: String, code: String?) {
        val (attempt, verifier) = synchronized(this) {
            val p = JSONObject(requireNotNull(prefs.scPending))
            require(valid(p, state, System.currentTimeMillis()))
            prefs.scPending = null
            generation to p.getString("verifier")
        }
        require(!code.isNullOrBlank() && code.length <= 4096)
        val data = tokens(broker(JSONObject().put("grant_type", "authorization_code")
            .put("code", code).put("code_verifier", verifier)))
        val me = requireNotNull(normalize(JSONObject(send(request("/me", "GET", data.getString("access_token"))))))
        data.put("uid", me.getString("id")).put("name", me.str("username") ?: "SoundCloud")
        synchronized(this) {
            check(attempt == generation)
            prefs.replaceSc(data.toString(), null)
            expired = false
            session = data
            generation++
        }
    }

    private fun request(path: String, method: String, access: String) = Request.Builder().url(apiUrl(path))
        .header("Authorization", "OAuth $access").header("Accept", "application/json; charset=utf-8")
        .method(method, if (method == "POST") ByteArray(0).toRequestBody() else null).build()

    private fun current(uid: String) = session?.takeIf { it.getString("uid") == uid }
        ?: throw ApiException("Сменился аккаунт SoundCloud")

    private suspend fun access(uid: String, rejected: String?): String = refresh.withLock {
        val old = current(uid)
        if (expired) throw ApiException("Переподключи SoundCloud в настройках", 401)
        val token = old.getString("access_token")
        if (token != rejected && old.getLong("expires") > System.currentTimeMillis() + 60_000) return@withLock token
        // Refresh tokens rotate. Persist the response even if the screen was closed.
        withContext(NonCancellable + Dispatchers.IO) {
            val data = try {
                tokens(broker(JSONObject().put("grant_type", "refresh_token")
                    .put("refresh_token", old.getString("refresh_token"))))
                    .put("uid", uid).put("name", old.getString("name"))
            } catch (e: ApiException) {
                synchronized(this@ScOAuth) {
                    if (session === old && e.code in listOf(400, 401)) {
                        expired = true
                        org.nyao.music.playback.PlaybackEvents.emit("Сессия истекла. Переподключи SoundCloud в настройках")
                    }
                }
                throw e
            }
            synchronized(this@ScOAuth) {
                check(session === old)
                prefs.replaceSc(data.toString(), null)
                session = data
            }
            data.getString("access_token")
        }
    }

    private suspend fun api(uid: String, path: String, method: String = "GET"): String {
        val token = access(uid, null)
        val result = try { send(request(path, method, token)) } catch (e: ApiException) {
            if (e.code != 401) throw e
            send(request(path, method, access(uid, token)))
        }
        current(uid)
        return result
    }

    suspend fun pages(uid: String, path: String, limit: Int): List<JSONObject> {
        val out = mutableListOf<JSONObject>()
        val seen = hashSetOf<String>()
        var next: String? = "$path?linked_partitioning=true&limit=200"
        while (next != null && seen.size < 50 && seen.add(next) && out.size < limit) {
            val text = api(uid, next).trim()
            val page = if (text.startsWith("[")) JSONObject().put("collection", JSONArray(text)) else JSONObject(text)
            out += page.arr("collection").objects().mapNotNull { normalize(it) }
            next = page.str("next_href")
        }
        return out.take(limit)
    }

    suspend fun like(uid: String, id: String, on: Boolean) {
        api(uid, "/likes/tracks/soundcloud%3Atracks%3A${id.toLong()}", if (on) "POST" else "DELETE")
    }
}
