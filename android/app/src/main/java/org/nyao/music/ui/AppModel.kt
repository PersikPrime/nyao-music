package org.nyao.music.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import org.nyao.music.data.HomeData
import org.nyao.music.data.Playlist
import org.nyao.music.data.RemoteNow
import org.nyao.music.data.Repo
import org.nyao.music.data.SearchResult
import org.nyao.music.data.Track
import org.nyao.music.playback.PlaybackEvents
import org.nyao.music.playback.PlayerConnection

sealed interface Route {
    data object Home : Route
    data object Wave : Route
    data object Radio : Route
    data object Search : Route
    data object Library : Route
    /** Профиль: аккаунт и все настройки (раньше — вкладка «Настройки») */
    data object Settings : Route
    /** Отдельная страница «Настройки» — когда она вынесена из профиля кнопкой в панели */
    data object AppSettings : Route
    /** Раздел настроек, открытый из профиля: "sound", "svc:ya", "lastfm"… */
    data class SettingsPage(val section: String) : Route
    data class PlaylistPage(val playlist: Playlist) : Route
    data class ArtistPage(val source: String, val id: String?, val name: String) : Route
    data object Together : Route
    data object Stats : Route
    data object History : Route
    /** Профиль пользователя: ник или id. "" — свой */
    data class UserPage(val key: String) : Route
}

/** Состояние экранов: живёт, пока живёт окно, чтобы вкладки не грузились заново при каждом переходе. */
class AppModel(private val scope: CoroutineScope, val library: LibraryState) {

    // ---- навигация ----
    val stack = mutableStateListOf<Route>(Route.Home)
    val route: Route get() = stack.last()
    var nowPlayingOpen by mutableStateOf(false)
    var openingSc by mutableStateOf(false)
        private set

    fun connectSc(context: android.content.Context) {
        if (openingSc) return
        openingSc = true
        scope.launch {
            try {
                val url = Repo.sc.oauth.begin()
                androidx.browser.customtabs.CustomTabsIntent.Builder().build()
                    .launchUrl(context, android.net.Uri.parse(url))
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (_: Exception) {
                message("Вход через браузер недоступен. Открываю встроенное окно.")
                loginFor = org.nyao.music.data.SOURCE_SC
            } finally {
                openingSc = false
            }
        }
    }

    var loginFor by mutableStateOf<String?>(null)
    /** Шторка Nyao Connect и перенос плейлиста */
    var connectOpen by mutableStateOf(false)
    /** Спотлайт-поиск: открывается свайпом вниз от верха списка */
    var recapEnabled by mutableStateOf(false)
    var recapOpen by mutableStateOf(false)
    var spotlightOpen by mutableStateOf(false)
    var transferFor by mutableStateOf<Pair<Playlist, List<Track>>?>(null)

    private var playlistsJob: Job? = null

    fun invalidatePlaylists() {
        playlistsJob?.cancel()
        playlists = null
    }

    fun openArtist(t: Track) {
        nowPlayingOpen = false
        go(Route.ArtistPage(t.source, t.artistId, t.artist.substringBefore(",").trim()))
    }

    /** Альбом трека как плейлист (Яндекс и YouTube Music знают альбом) */
    fun albumOf(t: Track): Playlist? = when {
        t.source == org.nyao.music.data.SOURCE_YA && t.albumId != null -> Playlist("yaalbum:${t.albumId}", t.source, t.album.ifBlank { "Альбом" }, cover = t.cover, subtitle = t.artist)
        t.source == org.nyao.music.data.SOURCE_YT && t.albumId?.startsWith("MPRE") == true -> Playlist("yt:${t.albumId}", t.source, t.album.ifBlank { "Альбом" }, cover = t.cover, subtitle = t.artist)
        else -> null
    }

    /** Запустить фоновую работу экрана (сеть и т. п.) в области модели */
    fun launch(block: suspend CoroutineScope.() -> Unit): Job = scope.launch(block = block)

    fun go(r: Route) {
        // любой переход закрывает плеер и спотлайт — иначе новый экран остаётся под ними
        nowPlayingOpen = false
        spotlightOpen = false
        if (r is Route.PlaylistPage || r is Route.ArtistPage || r is Route.SettingsPage || r is Route.UserPage || r == Route.Stats) {
            stack.add(r)
        }
        else {
            // вкладки верхнего уровня не копятся в истории
            stack.clear()
            stack.add(r)
        }
    }

    fun back(): Boolean {
        if (loginFor != null) {
            loginFor = null
            return true
        }
        if (nowPlayingOpen) {
            nowPlayingOpen = false
            return true
        }
        if (stack.size > 1) {
            stack.removeAt(stack.lastIndex)
            return true
        }
        if (route != Route.Home) {
            go(Route.Home)
            return true
        }
        return false
    }

    // ---- данные ----
    var home by mutableStateOf<HomeData?>(null)
    var homeLoading by mutableStateOf(false)
    var liked by mutableStateOf<List<Track>?>(null)
    var playlists by mutableStateOf<List<Playlist>?>(null)
    var playlistTracks by mutableStateOf<Map<String, List<Track>>>(emptyMap())

    var searchQuery by mutableStateOf("")
    var search by mutableStateOf<SearchResult?>(null)
    var searching by mutableStateOf(false)
    private var searchJob: Job? = null

    var waveStarting by mutableStateOf(false)

    fun message(text: String) = PlaybackEvents.emit(text)

    var releases by mutableStateOf<List<org.nyao.music.data.Playlist>?>(null)

    fun loadHome(force: Boolean = false) {
        if (homeLoading || (home != null && !force)) return
        homeLoading = true
        scope.launch {
            releases = runCatching { Repo.newReleases(force) }.getOrNull() ?: releases
        }
        scope.launch {
            try {
                home = Repo.home()
            } catch (e: Exception) {
                message(e.message ?: "Не удалось загрузить главную")
            } finally {
                homeLoading = false
            }
        }
    }

    init {
        // интернет вернулся, а медиатека показана из кэша — перечитываем списки, экран сам снимет «без интернета»
        scope.launch {
            org.nyao.music.data.Net.online.collect { on ->
                if (on && Repo.libraryCached.value) refreshLibrary()
            }
        }
    }

    /** Заново загрузить медиатеку: после появления сети — то, что уже открыто; по кнопке «Повторить» (all) — всё */
    fun refreshLibrary(all: Boolean = false) {
        Repo.libraryCached.value = false
        playlistTracks = emptyMap()
        if (all || liked != null) loadLiked(force = true)
        if (all || playlists != null) loadPlaylists(force = true)
    }

    fun loadLiked(force: Boolean = false) {
        if (liked != null && !force) return
        scope.launch {
            liked = try {
                Repo.likedTracks()
            } catch (e: Exception) {
                message(e.message ?: "Не удалось загрузить «Мне нравится»")
                emptyList()
            }
        }
    }

    fun loadPlaylists(force: Boolean = false) {
        // A quick swipe can compose the playlists page several times during a single load.
        if (!force && (playlists != null || playlistsJob?.isActive == true)) return
        playlistsJob?.cancel()
        playlistsJob = scope.launch {
            playlists = try {
                Repo.playlists()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                message(e.message ?: "Не удалось загрузить плейлисты")
                emptyList()
            }
        }
    }

    fun loadPlaylist(id: String) {
        // свои миксы меняются на лету — их перечитываем всегда
        if (playlistTracks.containsKey(id) && !id.startsWith("mix:")) return
        scope.launch {
            val list = try {
                Repo.playlistTracks(id)
            } catch (e: Exception) {
                message(e.message ?: "Не удалось открыть плейлист")
                emptyList()
            }
            playlistTracks = playlistTracks + (id to list)
        }
    }

    fun runSearch(q: String) {
        val query = q.trim()
        if (query.isEmpty()) return
        searchJob?.cancel()
        searching = true
        search = null
        searchJob = scope.launch {
            try {
                search = Repo.search(query)
            } catch (e: Exception) {
                message(e.message ?: "Поиск не удался")
            } finally {
                searching = false
            }
        }
    }

    /** После входа/выхода всё перезагружаем */
    fun accountsChanged() {
        library.likedQuery = ""
        library.filter = "all"
        home = null
        releases = null
        liked = null
        invalidatePlaylists()
        playlistTracks = emptyMap()
        scope.launch {
            Repo.refreshAccounts()
            loadHome(force = true)
        }
    }

    fun like(track: Track, on: Boolean) {
        if (on) Haptics.confirm() else Haptics.tick()
        scope.launch {
            try {
                Repo.like(track, on)
                message(if (on) "Добавлено в «Мне нравится»" else "Убрано из «Мне нравится»")
            } catch (e: Exception) {
                message(e.message ?: "Не получилось")
            }
        }
    }

    fun startWave() {
        if (waveStarting) return
        waveStarting = true
        scope.launch {
            try {
                PlayerConnection.startWave()
            } catch (e: Exception) {
                message(e.message ?: "Волна не запустилась")
            } finally {
                waveStarting = false
            }
        }
    }

    /** «Похожее на этот трек» — волна от одного трека */
    fun startSimilar(t: Track) {
        if (waveStarting) return
        waveStarting = true
        message("Собираю похожее на «${t.title}»…")
        scope.launch {
            try {
                PlayerConnection.startSimilar(t)
            } catch (e: Exception) {
                message(e.message ?: "Не нашлось похожего")
            } finally {
                waveStarting = false
            }
        }
    }

    /** Кнопка волны: если волна уже играет — пауза/продолжить, иначе запуск */
    fun waveButton() {
        if (Repo.mode.value == Repo.Mode.WAVE && PlayerConnection.current.value != null) PlayerConnection.toggle()
        else startWave()
    }

    fun refreshWave() {
        scope.launch {
            try {
                PlayerConnection.refreshWave()
            } catch (e: Exception) {
                message(e.message ?: "Не удалось перенастроить волну")
            }
        }
    }

    fun dislike() {
        scope.launch { PlayerConnection.dislike() }
    }

    // ---- режим «Плеер»: история и миксы ----
    var recent by mutableStateOf<List<Track>?>(null)
    var top by mutableStateOf<List<Pair<Track, Int>>?>(null)
    var mixBuilderOpen by mutableStateOf(false)

    /** Идёт первая загрузка истории — на главной силуэт полки (только с аккаунтом Nyao: история живёт там) */
    var recentLoading by mutableStateOf(Repo.cloud.user.value != null)

    fun loadRecent() {
        scope.launch {
            if (recent == null) recentLoading = Repo.cloud.user.value != null
            recent = runCatching { kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { Repo.cloud.recent() } }.getOrNull()
            recentLoading = false
            recent?.forEach { Repo.rememberTrack(it) }
            top = runCatching { kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { Repo.cloud.top(30) } }.getOrNull()?.filter { it.second >= 2 }
            top?.forEach { Repo.rememberTrack(it.first) }
        }
    }

    // ---- аккаунт Nyao ----
    var cloudLogging by mutableStateOf(false)
    var cloudSignInOpen by mutableStateOf(false)
        private set

    fun openCloudSignIn() {
        if (!Repo.cloud.loggedIn && !cloudLogging) cloudSignInOpen = true
    }

    fun closeCloudSignIn() {
        cloudSignInOpen = false
    }

    var others by mutableStateOf<List<RemoteNow>>(emptyList())
    private var loginJob: Job? = null

    /** Вход через Telegram: открываем браузер и опрашиваем сервер, пока пользователь не подтвердит */
    fun cloudLogin(context: android.content.Context) {
        if (cloudLogging) return
        cloudLogging = true
        loginJob = scope.launch {
            try {
                val device = listOf(android.os.Build.MANUFACTURER.replaceFirstChar { it.uppercase() }, android.os.Build.MODEL)
                    .distinct().joinToString(" ").take(60)
                val (id, url) = org.nyao.music.data.Repo.cloud.startLogin(device)
                context.startActivity(
                    android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(url))
                        .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK),
                )
                val until = System.currentTimeMillis() + 10 * 60_000L
                var user: org.nyao.music.data.CloudUser? = null
                while (user == null && System.currentTimeMillis() < until) {
                    kotlinx.coroutines.delay(2000)
                    user = try {
                        org.nyao.music.data.Repo.cloud.poll(id)
                    } catch (e: org.nyao.music.data.ApiException) {
                        if (e.code == 400 || e.code == 410) throw e
                        null
                    } catch (e: java.io.IOException) {
                        null // сеть моргнула — ждём дальше
                    }
                }
                if (user == null) throw org.nyao.music.data.ApiException("Время входа вышло — попробуй ещё раз")
                message("Привет, ${user.name}! Синхронизация включена")
                loadOthers()
                runCatching { kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { Repo.syncCloud() } }
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                message(e.message ?: "Вход не удался")
            } finally {
                cloudLogging = false
            }
        }
    }

    var googleChanged by mutableStateOf(0)
        private set

    fun cloudGoogle(context: android.content.Context, link: Boolean) {
        if (cloudLogging || Repo.cloud.loggedIn != link) return
        cloudLogging = true
        loginJob = scope.launch {
            try {
                val (id, url) = Repo.cloud.startGoogle(android.os.Build.MODEL, link)
                context.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(url))
                    .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK))
                val deadline = android.os.SystemClock.elapsedRealtime() + 10 * 60_000L
                while (android.os.SystemClock.elapsedRealtime() < deadline) {
                    kotlinx.coroutines.delay(2000)
                    val done = try {
                        Repo.cloud.pollGoogle(id, link)
                    } catch (e: org.nyao.music.data.ApiException) {
                        if (e.code in listOf(400, 401, 403, 409, 410, 426)) throw e
                        false
                    } catch (_: java.io.IOException) { false }
                    if (done) {
                        googleChanged++
                        message(if (link) "Google привязан" else "Вход через Google выполнен")
                        if (!link) loadOthers()
                        return@launch
                    }
                }
                message("Время входа вышло — попробуй ещё раз")
            } catch (e: kotlinx.coroutines.CancellationException) { throw e }
            catch (e: Exception) { message(e.message ?: "Вход не удался") }
            finally { cloudLogging = false }
        }
    }

    fun cancelCloudLogin() {
        loginJob?.cancel()
        cloudLogging = false
    }

    fun cloudLogout() {
        cancelCloudLogin()
        scope.launch {
            org.nyao.music.data.Repo.cloud.logout()
            others = emptyList()
            message("Вышел из аккаунта Nyao")
            openCloudSignIn()
        }
    }

    /** Что недавно играло на других устройствах (для карточки «Продолжить») */
    fun loadOthers() {
        if (!org.nyao.music.data.Repo.cloud.loggedIn) return
        scope.launch {
            others = try {
                val cur = PlayerConnection.current.value?.id
                org.nyao.music.data.Repo.cloud.others()
                    .filter { System.currentTimeMillis() - it.updatedAt < 12 * 3600_000L && it.track.id != cur }
                    .take(1)
            } catch (_: Exception) {
                emptyList()
            }
        }
    }

    fun resume(r: RemoteNow) {
        val pos = if (r.playing) r.positionSec + (System.currentTimeMillis() - r.updatedAt) / 1000.0 else r.positionSec
        if (org.nyao.music.playback.Together.room.value?.isHost == false) org.nyao.music.playback.Together.leave(silent = true)
        PlayerConnection.handoff(r.track, pos, r.queue, "С устройства «${r.device}»")
        others = others - r
    }

    fun dismissOther(r: RemoteNow) {
        others = others - r
    }
}
