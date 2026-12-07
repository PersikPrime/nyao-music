package org.nyao.music.design

import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.json.JSONObject

/** Подставной интернет: сервер Nyao, тексты и Яндекс Радио отвечают тестовыми данными, остальное — 404 без сети */
class FakeServer : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val req = chain.request()
        val url = req.url
        val host = url.host
        val path = url.encodedPath
        val (code, body) = try {
            when {
                host.contains("withnyao.app") && host.startsWith("api.corrode") -> 200 to FakeData.lyrics().toString()
                host.contains("lrclib") -> 200 to FakeData.lyrics().toString()
                host.contains("withnyao.app") || host.contains("bixtl.cc") -> nyao(req.method, path, url.queryParameter("period"))
                host.contains("radio.api.music.yandex") -> radio(path)
                else -> 404 to "{}"
            }
        } catch (e: Exception) {
            500 to JSONObject().put("error", e.toString()).toString()
        }
        return Response.Builder().request(req).protocol(Protocol.HTTP_1_1).code(code).message(if (code in 200..299) "OK" else "ERR")
            .body(body.toResponseBody("application/json; charset=utf-8".toMediaType())).build()
    }

    private fun ok(o: Any) = 200 to o.toString()

    private fun nyao(method: String, path: String, period: String?): Pair<Int, String> = when {
        path == "/status" -> ok(JSONObject().put("maintenance", JSONObject().put("active", false)).put("outages", org.json.JSONArray()))
        path == "/me" -> ok(FakeData.devices())
        path.startsWith("/profile") -> ok(FakeData.profile())
        path == "/friends" -> ok(FakeData.friends())
        path.matches(Regex("/friends/[^/]+/match")) -> ok(JSONObject().put("percent", 72).put("enough", true)
            .put("commonArtists", org.json.JSONArray().put("Лунный кот").put("Mira Vale").put("Kintsugi Club")))
        path.matches(Regex("/friends/[^/]+/mix")) -> ok(JSONObject().put("title", "Микс на двоих")
            .put("tracks", org.json.JSONArray().apply { (0 until 8).forEach { put(FakeData.trackJson(FakeData.t(it * 3))) } }))
        path == "/inbox" -> ok(FakeData.inbox())
        path.startsWith("/users/search") -> ok(JSONObject().put("users", org.json.JSONArray().put(FakeData.card(FakeData.people[3]).put("relation", "none"))))
        path.startsWith("/users/") -> ok(FakeData.user(java.net.URLDecoder.decode(path.removePrefix("/users/"), "UTF-8")))
        path == "/stats" -> ok(FakeData.stats())
        path == "/history" && method == "GET" -> ok(FakeData.history())
        path == "/now" && method == "GET" -> ok(FakeData.nowDevices())
        path == "/connect/devices" -> ok(FakeData.connectDevices())
        path == "/rooms/current" -> ok(FakeData.room())
        path == "/invites" -> ok(JSONObject().put("code", "NYAO42").put("url", "https://music.withnyao.app/add/NYAO42").put("expiresAt", System.currentTimeMillis() + 86_400_000L))
        path == "/blocks" -> ok(JSONObject().put("users", org.json.JSONArray()))
        path.startsWith("/nick/check") -> ok(JSONObject().put("ok", true))
        path.startsWith("/events") -> { Thread.sleep(1500); ok(JSONObject().put("cursor", 1).put("events", org.json.JSONArray())) }
        path.startsWith("/wave") -> ok(JSONObject().put("tracks", org.json.JSONArray()).put("moods", org.json.JSONArray()))
        else -> ok(JSONObject())
    }

    private fun radio(path: String): Pair<Int, String> = when {
        path.endsWith("/recently-played") -> ok(FakeData.radioRecent())
        path.endsWith("/stations") -> ok(FakeData.radioStations())
        path.endsWith("/genres") -> ok(FakeData.radioGenres())
        else -> 404 to "{}"
    }
}
