package org.nyao.music.design

import org.json.JSONArray
import org.json.JSONObject
import org.nyao.music.data.Account
import org.nyao.music.data.ArtistPage
import org.nyao.music.data.HomeData
import org.nyao.music.data.HomeSection
import org.nyao.music.data.Playlist
import org.nyao.music.data.SOURCE_SC
import org.nyao.music.data.SOURCE_SP
import org.nyao.music.data.SOURCE_VK
import org.nyao.music.data.SOURCE_YA
import org.nyao.music.data.SOURCE_YT
import org.nyao.music.data.SearchArtist
import org.nyao.music.data.SearchResult
import org.nyao.music.data.Track
import org.nyao.music.data.TrackDetails

/** Выдуманные треки, исполнители и люди — чтобы экраны выглядели «живыми» */
object FakeData {
    const val IMG = "https://img.fake.nyao/"
    fun cover(n: Int) = "${IMG}cover/$n.jpg"
    fun avatar(n: String) = "${IMG}avatar/$n.jpg"

    private val raw = listOf(
        Triple("Лунный кот", "Тёплые провода", 212),
        Triple("Северные огни", "Девятый этаж", 187),
        Triple("Mira Vale", "Glass Weather", 241),
        Triple("Paper Satellites", "Slow Orbit", 198),
        Triple("Тихий берег", "Соль на ладонях", 226),
        Triple("Kintsugi Club", "Golden Seams", 175),
        Triple("Ночной трамвай", "Конечная", 203),
        Triple("Velvet Hours", "Afterglow Avenue", 254),
        Triple("Оранжевое небо", "Мандарины в декабре", 189),
        Triple("Static Bloom", "Neon Moss", 231),
        Triple("Полярный день", "Без теней", 208),
        Triple("Neon Harbor", "Lighthouse FM", 219),
        Triple("Лунный кот", "Мурашки", 196),
        Triple("Mira Vale", "Small Hours", 224),
        Triple("Северные огни", "Кино без звука", 247),
        Triple("Paper Satellites", "Postcards to Mars", 213),
        Triple("Kintsugi Club", "Tea for Thunder", 181),
        Triple("Тихий берег", "Маяк", 239),
        Triple("Velvet Hours", "Satin Rain", 205),
        Triple("Ночной трамвай", "Депо", 222),
        Triple("Static Bloom", "Pixel Garden", 199),
        Triple("Оранжевое небо", "Сигнал", 216),
        Triple("Neon Harbor", "Tidal Code", 237),
        Triple("Полярный день", "Снег идёт вверх", 228),
    )
    private val sources = listOf(SOURCE_YA, SOURCE_YT, SOURCE_YA, SOURCE_SC, SOURCE_YA, SOURCE_VK, SOURCE_YT, SOURCE_SP)

    val tracks: List<Track> = raw.mapIndexed { i, (artist, title, dur) ->
        val src = sources[i % sources.size]
        Track(
            id = "$src:fake$i", source = src, srcId = "fake$i", title = title, artist = artist,
            album = if (i % 3 == 0) title else "Альбом ${i % 5 + 1}", albumId = "al$i", duration = dur,
            cover = cover(i), artistId = "ar${artists.indexOf(artist)}", likedAt = System.currentTimeMillis() - i * 3_600_000L,
        )
    }
    val artists: List<String> get() = raw.map { it.first }.distinct()

    fun t(i: Int) = tracks[i % tracks.size]

    val current: Track get() = t(2)

    val liked: List<Track> get() = tracks.take(18)

    val playlists: List<Playlist> = listOf(
        Playlist("ya:pl1", SOURCE_YA, "Плейлист дня", 30, cover(30), "Яндекс Музыка"),
        Playlist("yt:pl2", SOURCE_YT, "Вечерний чилл", 42, cover(31), "YouTube Music"),
        Playlist("ya:pl3", SOURCE_YA, "В дорогу", 27, cover(32), "Яндекс Музыка"),
        Playlist("sc:pl4", SOURCE_SC, "Найдено на SoundCloud", 15, cover(33), "SoundCloud"),
        Playlist("vk:pl5", SOURCE_VK, "Для работы", 64, cover(34), "VK Музыка"),
        Playlist("sp:pl6", SOURCE_SP, "Discover Weekly", 30, cover(35), "Spotify"),
    )

    val releases: List<Playlist> = listOf(
        Playlist("yaalbum:r1", SOURCE_YA, "Без теней", 9, cover(40), "Полярный день", note = "Альбом · 2 дня назад"),
        Playlist("yaalbum:r2", SOURCE_YA, "Satin Rain", 1, cover(41), "Velvet Hours", note = "Сингл · вчера"),
        Playlist("yaalbum:r3", SOURCE_YA, "Депо", 4, cover(42), "Ночной трамвай", note = "EP · 5 дней назад"),
        Playlist("yaalbum:r4", SOURCE_YA, "Pixel Garden", 1, cover(43), "Static Bloom", note = "Сингл · неделю назад"),
    )

    val home = HomeData(
        yaPlaylists = playlists.take(3),
        ytSections = listOf(
            HomeSection("Быстрый выбор", tracks = tracks.drop(4).take(12)),
            HomeSection("Миксы для тебя", playlists = playlists.drop(1)),
            HomeSection("Слушали недавно", tracks = tracks.drop(10).take(10)),
        ),
    )

    val search = SearchResult(
        ya = tracks.filter { it.artist == "Лунный кот" || it.artist == "Северные огни" },
        yt = tracks.filter { it.artist == "Mira Vale" },
        sc = tracks.take(3).map { it.copy(id = "sc:s${it.srcId}", source = SOURCE_SC) },
        artists = listOf(SearchArtist(SOURCE_YA, "ar0", "Лунный кот", cover(50)), SearchArtist(SOURCE_YT, "ar2", "Mira Vale", cover(51))),
        albums = releases.take(2),
    )

    val accounts = mapOf(
        SOURCE_YA to Account("Jacob", plus = true, uid = "1"),
        SOURCE_YT to Account("Jacob B.", plus = null, uid = "2"),
        SOURCE_SC to Account("persikprime", uid = "3"),
        SOURCE_VK to null,
        SOURCE_SP to null,
    )

    fun artistPage(source: String, id: String?, name: String) = ArtistPage(
        source = source, id = id, name = name, cover = cover(60), listeners = 184_320,
        popular = tracks.filter { it.artist == name }.ifEmpty { tracks.take(5) } + tracks.take(3),
        albums = releases,
    )

    fun details(t: Track) = TrackDetails(year = 2025, genre = "Инди-поп", label = "WithNyao Blue", position = "3 / 11", plays = 1_284_005)

    // ---------- JSON для подставного сервера Nyao ----------

    fun trackJson(t: Track): JSONObject = JSONObject().put("id", t.id).put("source", t.source).put("srcId", t.srcId)
        .put("title", t.title).put("artist", t.artist).put("album", t.album).put("albumId", t.albumId).put("duration", t.duration).put("cover", t.cover)

    val me = JSONObject().put("name", "Jacob").put("username", "persikprime").put("picture", avatar("me")).put("dev", true)

    data class Person(val id: String, val nick: String, val name: String, val shape: String, val color: String)
    val people = listOf(
        Person("u1", "mira", "Мира", "cookie", "#FFB4A8"),
        Person("u2", "lev.k", "Лев", "circle", "#83D5BC"),
        Person("u3", "sasha_night", "Саша", "squircle", "#CBB8FF"),
        Person("u4", "tonya", "Тоня", "cookie", "#F0CC2E"),
        Person("u5", "denchik", "Денис", "circle", "#9AB8FF"),
    )

    fun card(p: Person) = JSONObject().put("id", p.id).put("nick", p.nick).put("name", p.name).put("picture", avatar(p.id))
        .put("shape", p.shape).put("color", p.color)

    fun now(i: Int, playing: Boolean = true) = JSONObject().put("track", trackJson(t(i))).put("playing", playing)
        .put("updatedAt", System.currentTimeMillis() - 60_000L)

    fun profile() = JSONObject().put("nick", "jacob").put("nickSet", true).put("bio", "Делаю Nyao. Слушаю всё подряд, но чаще ночью")
        .put("visibility", "friends").put("showNow", true).put("showStats", true).put("showLikes", true).put("invisible", false)
        .put("allowDuo", true).put("color", "#CBB8FF").put("avatarShape", "cookie").put("banner", "${IMG}banner/me.jpg")
        .put("links", JSONArray().put(JSONObject().put("kind", "telegram").put("url", "https://t.me/nyaomusic"))
            .put(JSONObject().put("kind", "site").put("url", "https://music.withnyao.app")))
        .put("statusTrack", trackJson(t(0)))

    fun friends() = JSONObject()
        .put("friends", JSONArray().apply {
            people.take(4).forEachIndexed { i, p -> put(card(p).put("online", i < 3).put("now", if (i < 3) now(i + 5, i != 1) else JSONObject.NULL)) }
        })
        .put("incoming", JSONArray().put(card(people[4])))
        .put("outgoing", JSONArray())

    fun inbox() = JSONObject().put("items", JSONArray()
        .put(JSONObject().put("id", "i1").put("kind", "track").put("from", card(people[0])).put("track", trackJson(t(9))).put("createdAt", System.currentTimeMillis() - 20 * 60_000L).put("read", false))
        .put(JSONObject().put("id", "i2").put("kind", "react").put("from", card(people[1])).put("emoji", "🔥").put("track", trackJson(t(2))).put("createdAt", System.currentTimeMillis() - 3 * 3_600_000L).put("read", false))
        .put(JSONObject().put("id", "i3").put("kind", "room").put("from", card(people[2])).put("code", "KQ7M").put("createdAt", System.currentTimeMillis() - 26 * 3_600_000L).put("read", true)))

    fun user(key: String): JSONObject {
        val p = people.firstOrNull { it.id == key || it.nick == key } ?: people[0]
        return card(p).put("relation", "friends").put("private", false).put("bio", "Собираю плейлисты под погоду ☁️")
            .put("friends", 23).put("now", now(5)).put("banner", "${IMG}banner/${p.id}.jpg").put("duo", true)
            .put("links", JSONArray().put(JSONObject().put("kind", "telegram").put("url", "https://t.me/${p.nick}")))
            .put("statusTrack", trackJson(t(13)))
            .put("badges", JSONArray()
                .put(JSONObject().put("id", "early").put("emoji", "🌱").put("title", "С первых сборок").put("mark", "β").put("tone", "mint"))
                .put(JSONObject().put("id", "night").put("emoji", "🌙").put("title", "Ночной слушатель").put("mark", "☾").put("tone", "lavender"))
                .put(JSONObject().put("id", "streak").put("emoji", "🔥").put("title", "30 дней подряд").put("mark", "30").put("tone", "coral")))
            .put("stats", JSONObject().put("minutes", 9_420).put("plays", 2_810)
                .put("topArtists", JSONArray().apply { artists.take(6).forEachIndexed { i, a -> put(JSONObject().put("name", a).put("plays", 180 - i * 23)) } })
                .put("topTracks", JSONArray().apply { (0 until 5).forEach { i -> put(JSONObject().put("trackId", t(i + 3).id).put("title", t(i + 3).title).put("artist", t(i + 3).artist).put("cover", t(i + 3).cover).put("plays", 41 - i * 6)) } }))
    }

    fun stats(): JSONObject {
        val tops = JSONArray().apply {
            artists.take(8).forEachIndexed { i, a -> put(JSONObject().put("name", a).put("minutes", 1_480 - i * 160).put("tracks", 34 - i * 3).put("plays", 420 - i * 41).put("cover", cover(70 + i))) }
        }
        val topTracks = JSONArray().apply {
            (0 until 10).forEach { i -> val tr = t(i * 2 + 1); put(JSONObject().put("trackId", tr.id).put("source", tr.source).put("title", tr.title).put("artist", tr.artist).put("cover", tr.cover).put("duration", tr.duration).put("plays", 64 - i * 5)) }
        }
        val hours = JSONArray().apply { listOf(30, 12, 6, 3, 2, 2, 8, 25, 60, 74, 81, 88, 95, 90, 84, 92, 110, 130, 150, 172, 190, 205, 160, 80).forEach { put(it) } }
        val months = JSONArray().apply { listOf("2026-07" to 2100, "2026-08" to 2650, "2026-09" to 3020, "2026-10" to 3440, "2026-11" to 3980, "2026-12" to 1210).forEach { (m, v) -> put(JSONObject().put("month", m).put("minutes", v)) } }
        return JSONObject().put("minutes", 16_380).put("plays", 4_912).put("tracksUnique", 1_204).put("artistsUnique", 318)
            .put("longestStreak", 41).put("activeDays", 152).put("topHour", 21).put("busiestDay", JSONObject().put("minutes", 312).put("date", "2026-11-14"))
            .put("topArtists", tops).put("topTracks", topTracks).put("hours", hours).put("months", months)
            .put("sources", JSONObject().put("ya", 2_410).put("yt", 1_310).put("sc", 520).put("vk", 380).put("sp", 292))
            .put("first", trackJson(t(7)).put("at", "2026-01-03T00:14:00+04:00"))
    }

    fun history(): JSONObject {
        val now = System.currentTimeMillis()
        val arr = JSONArray()
        (0 until 60).forEach { i ->
            val tr = t((i * 7) % tracks.size)
            arr.put(JSONObject().put("trackId", tr.id).put("source", tr.source).put("title", tr.title).put("artist", tr.artist)
                .put("cover", tr.cover).put("duration", tr.duration).put("skipped", i % 9 == 4)
                .put("playedAt", java.time.Instant.ofEpochMilli(now - i * 47 * 60_000L).toString()))
        }
        return JSONObject().put("plays", arr)
    }

    fun nowDevices() = JSONObject().put("devices", JSONArray().put(
        JSONObject().put("deviceId", "pc1").put("device", "ПК · Windows").put("platform", "win32").put("track", trackJson(t(11)))
            .put("position", 84.0).put("playing", false).put("updatedAt", System.currentTimeMillis() - 25 * 60_000L),
    ))

    fun connectDevices() = JSONObject().put("devices", JSONArray()
        .put(JSONObject().put("deviceId", "me").put("device", "Galaxy Z Fold").put("platform", "android").put("current", true).put("track", trackJson(current)).put("position", 71.0).put("playing", true).put("volume", 0.7))
        .put(JSONObject().put("deviceId", "pc1").put("device", "ПК · Windows").put("platform", "win32").put("online", true).put("track", trackJson(t(11))).put("position", 84.0).put("playing", false).put("volume", 0.4))
        .put(JSONObject().put("deviceId", "mac").put("device", "MacBook Air").put("platform", "darwin").put("online", false).put("lastSeen", "2026-12-06T22:10:00Z")))

    fun room() = JSONObject().put("room", JSONObject().put("code", "KQ7M").put("isHost", true)
        .put("host", JSONObject().put("name", "Jacob").put("picture", avatar("me")))
        .put("members", JSONArray().put("Jacob").put("Мира").put("Лев"))
        .put("state", JSONObject().put("track", trackJson(current)).put("position", 71.0).put("playing", true)))

    fun devices() = JSONObject().put("user", me).put("devices", JSONArray()
        .put(JSONObject().put("id", "d1").put("device", "Samsung Galaxy Z Fold").put("platform", "android").put("current", true).put("lastSeen", "2026-12-07T14:20:00Z"))
        .put(JSONObject().put("id", "d2").put("device", "ПК · Windows").put("platform", "win32").put("lastSeen", "2026-12-07T13:58:00Z"))
        .put(JSONObject().put("id", "d3").put("device", "MacBook Air").put("platform", "darwin").put("lastSeen", "2026-12-06T22:10:00Z")))

    const val LRC = """[00:00.50]Тёплый свет на проводах
[00:04.80]Город спит, а мы не спим
[00:09.20]Каждый шаг звучит как такт
[00:13.60]Под окном горит один фонарь
[00:18.00]Я держу твою волну
[00:22.40]Ровно в полночь, ровно в такт
[00:26.80]Пусть играет до утра
[00:31.20]Тёплый свет на проводах
[00:35.60]Тихо-тихо, не дыши
[00:40.00]Слышишь, это наш припев
[00:44.40]Всё, что было — в голове
[00:48.80]Всё, что будет — в тишине"""

    fun lyrics() = JSONObject().put("syncedLyrics", LRC).put("plainLyrics", LRC.lines().joinToString("\n") { it.substringAfter("]") })

    // ---------- Яндекс Радио ----------
    private val stations = listOf(
        Triple("nyao-fm", "Nyao FM", "#CBB8FF"), Triple("night-tram", "Ночной трамвай", "#1F2A44"), Triple("lofi-cat", "Lo-fi Кот", "#F0CC2E"),
        Triple("north", "Северное радио", "#83D5BC"), Triple("retro-wave", "Ретро Волна", "#FF6A5C"), Triple("jazz-corner", "Джаз на углу", "#6B2A20"),
        Triple("indie-lab", "Indie Lab", "#4F378B"), Triple("rain", "Дождь за окном", "#2B2930"),
    )

    fun radioStations() = JSONObject().put("hasNext", false).put("stations", JSONArray().apply {
        stations.forEachIndexed { i, (slug, name, color) ->
            put(JSONObject().put("slug", slug).put("name", name)
                .put("cardInfo", JSONObject().put("shortDescription", listOf("Музыка без пауз", "Хиты и новинки", "Для учёбы и работы", "Свежий инди")[i % 4])
                    .put("logo", "img.fake.nyao/station/$slug/%%").put("logoBackgroundColor", color))
                .put("genres", JSONArray().put(JSONObject().put("slug", listOf("pop", "rock", "chill", "indie")[i % 4])))
                .put("listeners", JSONObject().put("count", 9_800 - i * 1_100))
                .put("streams", JSONArray().put(JSONObject().put("slug", "main").put("name", "Основной")).put(JSONObject().put("slug", "hits").put("compactName", "Хиты")))
                .put("userDefaultStreamSlug", "main"))
        }
    })

    fun radioGenres() = JSONObject().put("genres", JSONArray().apply {
        listOf("pop" to "Поп", "rock" to "Рок", "chill" to "Чилл", "indie" to "Инди").forEach { (s, n) -> put(JSONObject().put("slug", s).put("name", n)) }
    })

    fun radioRecent() = JSONObject().put("tracks", JSONArray().apply {
        (0 until 6).forEach { i -> val tr = t(i + 8); put(JSONObject().put("timestamp", System.currentTimeMillis() / 1000 - i * 200).put("track", JSONObject().put("title", tr.title).put("artist", tr.artist).put("yandexCover", "img.fake.nyao/cover/${i + 8}/%%"))) }
    })
}
