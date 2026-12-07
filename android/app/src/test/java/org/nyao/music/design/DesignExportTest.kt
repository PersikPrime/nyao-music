package org.nyao.music.design

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import com.github.takahirom.roborazzi.captureScreenRoboImage
import org.json.JSONArray
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.nyao.music.DesignHook
import org.nyao.music.data.Maintenance
import org.nyao.music.data.Mix
import org.nyao.music.data.Repo
import org.nyao.music.data.SvcStatus
import org.nyao.music.data.Track
import org.nyao.music.playback.PlayerConnection
import org.nyao.music.ui.AppModel
import org.nyao.music.ui.NyaoRoot
import org.nyao.music.ui.Route
import org.nyao.music.ui.theme.AccentSync
import org.nyao.music.ui.theme.NyaoTheme
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * Рендер всех экранов на тестовых данных: PNG + дерево семантики (тексты со стилями, кнопки, картинки).
 * Из этого scripts/figma-export собирает SVG для Figma. Живёт только в ветке design/figma-export.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w412dp-h915dp-xxhdpi")
class DesignExportTest {
    @get:Rule
    val rule = createAndroidComposeRule<ComponentActivity>()

    @Test fun mono() = export("mono")

    @Test fun expressive() = export("expressive")

    private val out = File("build/design")
    private val log = StringBuilder()

    private fun setField(target: Any, name: String, value: Any?) {
        val f = target.javaClass.getDeclaredField(name)
        f.isAccessible = true
        @Suppress("UNCHECKED_CAST")
        (f.get(target) as kotlinx.coroutines.flow.MutableStateFlow<Any?>).value = value
    }

    private fun settle(ms: Long = 1800) {
        var left = ms
        while (left > 0) {
            Thread.sleep(40)
            rule.mainClock.advanceTimeBy(100)
            left -= 100
        }
        runCatching { rule.waitForIdle() }
    }

    private fun seedState() {
        val cur = FakeData.current
        val queue = FakeData.tracks.take(16)
        setField(PlayerConnection, "_current", cur)
        setField(PlayerConnection, "_playing", true)
        setField(PlayerConnection, "_queue", queue)
        setField(PlayerConnection, "_index", 2)
        setField(PlayerConnection, "_upNext", queue.drop(3).mapIndexed { i, t -> (i + 3) to t })
        setField(PlayerConnection, "_played", queue.take(2))
        Repo.queueLabel.value = "Мне нравится"
        Repo.mode.value = Repo.Mode.LIST
        setField(Repo, "_accounts", FakeData.accounts)
        setField(Repo, "_liked", FakeData.liked.map { it.id }.toSet())
        runCatching {
            val fav = Class.forName("org.nyao.music.data.FavArtist").constructors.first { it.parameterCount == 6 }
            setField(Repo, "_favArtists", FakeData.artists.take(6).mapIndexed { i, a -> fav.newInstance("ya:ar$i", "ar$i", null, a, FakeData.cover(80 + i), System.currentTimeMillis()) })
        }.onFailure { log.append("favArtists: $it\n") }
        runCatching {
            setField(Repo.mixStore, "_mixes", listOf(
                Mix("mix:1", "Ночной вайб", FakeData.tracks.filterIndexed { i, _ -> i % 2 == 0 }.take(10)),
                Mix("mix:2", "Бодрое утро", FakeData.tracks.filterIndexed { i, _ -> i % 3 == 0 }.take(8)),
            ))
        }.onFailure { log.append("mixes: $it\n") }
        setField(Repo.cloud, "_user", Repo.cloud.javaClass.getDeclaredMethod("parseUser", org.json.JSONObject::class.java).let { m ->
            m.isAccessible = true; m.invoke(Repo.cloud, FakeData.me)
        })
    }

    private fun seedModel(m: AppModel) {
        m.home = FakeData.home
        m.releases = FakeData.releases
        m.liked = FakeData.liked
        m.playlists = FakeData.playlists
        m.playlistTracks = (FakeData.playlists + FakeData.releases).associate { p -> p.id to FakeData.tracks.shuffled(java.util.Random(p.id.hashCode().toLong())).take(14) }
        m.recent = FakeData.tracks.drop(5).take(10)
        m.top = FakeData.tracks.take(10).mapIndexed { i, t -> t to (40 - i * 3) }
        m.recentLoading = false
        m.searchQuery = "лунный кот"
        m.search = FakeData.search
    }

    private fun writeHistory() {
        val ctx = ApplicationProvider.getApplicationContext<android.app.Application>()
        val arr = JSONArray()
        val now = System.currentTimeMillis()
        FakeData.tracks.forEachIndexed { i, t ->
            arr.put(org.json.JSONObject().put("trackId", t.id).put("source", t.source).put("title", t.title).put("artist", t.artist)
                .put("cover", t.cover).put("duration", t.duration).put("listened", t.duration).put("skipped", false).put("playedAt", now - i * 40 * 60_000L))
        }
        File(ctx.filesDir, "history.json").writeText(arr.toString())
    }

    private fun capture(theme: String, name: String) {
        val dir = File(out, theme).apply { mkdirs() }
        try {
            settle()
            captureScreenRoboImage(File(dir, "$name.png").path)
            val roots = rule.onAllNodes(isRoot(), useUnmergedTree = true).fetchSemanticsNodes(atLeastOneRootRequired = false)
            val act = rule.activity
            val dm = act.resources.displayMetrics
            File(dir, "$name.json").writeText(SemDump.root(roots, dm.widthPixels, dm.heightPixels, dm.density).toString())
            log.append("ok $theme/$name\n")
        } catch (e: Throwable) {
            log.append("FAIL $theme/$name: $e\n")
            e.printStackTrace()
        }
    }

    private fun click(label: String): Boolean = runCatching {
        val nodes = rule.onAllNodes(hasText(label) or hasContentDescription(label), useUnmergedTree = true)
        nodes[0].performClick()
        true
    }.getOrElse { log.append("no click '$label': ${it.message?.take(120)}\n"); false }

    private fun step(theme: String, name: String, before: (AppModel) -> Unit, after: (AppModel) -> Unit = {}) {
        val m = DesignHook.model ?: return
        try {
            rule.runOnIdle { before(m) }
            capture(theme, name)
            rule.runOnIdle { after(m) }
            settle(600)
        } catch (e: Throwable) {
            log.append("FAIL step $theme/$name: $e\n")
            e.printStackTrace()
        }
    }

    private fun export(theme: String) {
        val ctx = ApplicationProvider.getApplicationContext<android.app.Application>()
        DesignHook.active = true
        DesignHook.http = FakeServer()
        DesignHook.posMs = 71_000L
        DesignHook.artist = { s, id, n -> FakeData.artistPage(s, id, n) }
        DesignHook.details = { t: Track -> FakeData.details(t) }
        coil3.SingletonImageLoader.setUnsafe(coil3.ImageLoader.Builder(ctx).components { add(FakeImages()) }.build())

        val prefs = Repo.prefs
        prefs.nyaoToken = "design-export"
        prefs.nyaoUser = FakeData.me.toString()
        prefs.setOnboarded(false)
        prefs.setLayout("player")
        prefs.setTheme(theme)
        prefs.setAccent("lavender")
        org.nyao.music.ui.theme.applyLookNow(prefs.settings.value)
        writeHistory()
        seedState()

        rule.mainClock.autoAdvance = false
        rule.setContent { AccentSync(); NyaoTheme { NyaoRoot() } }
        settle(300)
        val model = DesignHook.model
        if (model == null) { log.append("no model\n"); flush(theme); return }
        rule.runOnIdle { seedModel(model); seedState() }

        capture(theme, "01_onboarding")
        rule.runOnIdle { prefs.setOnboarded(true) }
        settle(1500)
        rule.runOnIdle { seedState(); seedModel(model) }

        step(theme, "02_home", { it.go(Route.Home) })
        step(theme, "03_home_wave_layout", { prefs.setLayout("wave"); it.go(Route.Home) }, { prefs.setLayout("player") })
        step(theme, "04_wave", { it.go(Route.Wave) })
        step(theme, "05_radio", { it.go(Route.Radio) })
        step(theme, "06_search", { it.searchQuery = "лунный кот"; it.search = FakeData.search; it.go(Route.Search) })
        step(theme, "07_library_liked", { it.go(Route.Library) })
        if (click("Плейлисты")) capture(theme, "08_library_playlists")
        if (click("Исполнители")) capture(theme, "09_library_artists")
        click("Мне нравится")
        step(theme, "10_playlist", { it.go(Route.PlaylistPage(FakeData.playlists[1])) })
        step(theme, "11_artist", { it.go(Route.ArtistPage("ya", "ar0", "Лунный кот")) })

        step(theme, "12_now_playing", { it.nowPlayingOpen = true })
        if (click("Текст")) { capture(theme, "13_now_playing_lyrics"); click("Текст") }
        if (click("Очередь")) capture(theme, "14_now_playing_queue")
        rule.runOnIdle { model.nowPlayingOpen = false }
        settle(800)

        step(theme, "15_profile", { it.go(Route.Settings) })
        listOf("profile", "account", "sound", "wave", "view", "theme", "widgets", "lyrics", "cache", "lastfm", "updates", "about", "svc:ya", "dev")
            .forEachIndexed { i, s -> step(theme, "%02d_settings_%s".format(16 + i, s.replace(':', '_')), { it.go(Route.SettingsPage(s)) }) }

        step(theme, "30_together", { it.go(Route.Together) })
        step(theme, "31_stats", { it.go(Route.Stats) })
        step(theme, "32_history", { it.go(Route.History) })
        step(theme, "33_user", { it.go(Route.UserPage("u1")) })
        step(theme, "34_spotlight", { it.go(Route.Home); it.spotlightOpen = true }, { it.spotlightOpen = false })
        step(theme, "35_connect", { it.connectOpen = true }, { it.connectOpen = false })
        step(theme, "36_mix_builder", { it.mixBuilderOpen = true }, { it.mixBuilderOpen = false })
        step(theme, "37_maintenance", {
            Repo.status.value = SvcStatus(Maintenance(true, "Техработы", "Обновляем сервер Nyao — вернёмся минут через пятнадцать. Скачанные треки играют как обычно.", "18:30"))
        }, { Repo.status.value = SvcStatus() })
        flush(theme)
    }

    private fun flush(theme: String) {
        File(out, theme).mkdirs()
        File(out, "$theme/_log.txt").writeText(log.toString())
        println(log)
    }
}
