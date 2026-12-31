package org.nyao.music.ui.screens

import android.app.Activity
import android.content.Intent
import android.nfc.NfcAdapter
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.layout.widthIn
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material3.ButtonDefaults
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import org.nyao.music.data.Friend
import org.nyao.music.data.InboxItem
import org.nyao.music.data.PublicProfile
import org.nyao.music.data.Repo
import org.nyao.music.data.SearchUser
import org.nyao.music.data.Track
import org.nyao.music.data.UserCard
import org.nyao.music.playback.Friends
import org.nyao.music.playback.NfcShare
import org.nyao.music.playback.PlayerConnection
import org.nyao.music.playback.SocialBanner
import org.nyao.music.playback.Together
import org.nyao.music.ui.AppModel
import org.nyao.music.ui.Route
import org.nyao.music.ui.components.Cover
import org.nyao.music.ui.components.Hint
import org.nyao.music.ui.components.NyaoIcons
import org.nyao.music.ui.components.SourceTag
import org.nyao.music.ui.components.appear
import org.nyao.music.ui.components.bouncy
import org.nyao.music.ui.theme.NyaoColors

private val REACTIONS = listOf("🔥", "❤️", "😂", "😮", "👏", "🎶")

/** Аватар любого пользователя: в форме и цвете его профиля (см. ProfileParts.kt) */
@Composable
fun UserAvatar(user: UserCard?, size: Int, modifier: Modifier = Modifier) = ShapedAvatar(user, size, modifier = modifier)

/** Моя карточка для своих аватаров: имя и фото из Telegram, форма и цвет — из профиля */
@Composable
fun myCard(): UserCard {
    val u by Repo.cloud.user.collectAsState()
    val p by Friends.profile.collectAsState()
    return UserCard("me", p?.nick ?: "", u?.name ?: "", u?.picture, p?.avatarShape, p?.color)
}

private fun ago(at: Long): String {
    val m = ((System.currentTimeMillis() - at) / 60_000).coerceAtLeast(0)
    return when {
        m < 1 -> "только что"
        m < 60 -> "$m мин назад"
        m < 24 * 60 -> "${m / 60} ч назад"
        else -> "${m / (24 * 60)} дн назад"
    }
}

/** Открыть приглашение (ссылка, QR, касание): сразу друзья и переход в профиль друга */
fun openInvite(model: AppModel, code: String) {
    if (!Repo.cloud.loggedIn) {
        Friends.pendingInvite = code
        model.message("Войди в аккаунт Nyao — потом подтвердишь, добавлять ли друга")
        model.go(Route.Settings)
        return
    }
    Friends.pendingInvite = null
    model.launch {
        runCatching { Repo.cloud.useInvite(code) }
            .onSuccess { (rel, u) ->
                if (rel == "self") model.message("Это твоё приглашение")
                else {
                    model.message("${u?.display ?: "Друг"} теперь в друзьях")
                    Friends.refreshAsync()
                    u?.let { model.go(Route.UserPage(it.id)) }
                }
            }
            .onFailure { model.message(it.message ?: "Не получилось добавить") }
    }
}

/** Код комнаты из nyao://join/КОД или music.withnyao.app/share/room/КОД (и старого …/join/КОД) */
fun roomCode(uri: android.net.Uri?): String? {
    uri ?: return null
    val code = when {
        uri.scheme == "nyao" && uri.host == "join" -> uri.pathSegments.firstOrNull()
        uri.pathSegments.size >= 3 && uri.pathSegments[0] == "share" && uri.pathSegments[1] == "room" -> uri.pathSegments[2]
        uri.pathSegments.size >= 2 && uri.pathSegments[0] == "join" -> uri.pathSegments[1]
        else -> null
    }
    return code?.takeIf { Regex("^[A-Za-z0-9]{6}$").matches(it) }?.uppercase()
}

/** Ник из nyao://u/ник или music.withnyao.app/share/u/ник */
fun profileNick(uri: android.net.Uri?): String? {
    uri ?: return null
    val nick = when {
        uri.scheme == "nyao" && uri.host == "u" -> uri.pathSegments.firstOrNull()
        uri.pathSegments.size >= 3 && uri.pathSegments[0] == "share" && uri.pathSegments[1] == "u" -> uri.pathSegments[2]
        else -> null
    }
    return nick?.takeIf { Regex("^[A-Za-z0-9_.]{3,24}$").matches(it) }
}

/** Трек из nyao://track/ya:123?t=…&a=…&d=… или music.withnyao.app/share/track/… */
fun sharedTrack(uri: android.net.Uri?): org.nyao.music.data.Track? {
    uri ?: return null
    val id = when {
        uri.scheme == "nyao" && uri.host == "track" -> uri.pathSegments.firstOrNull()
        uri.pathSegments.size >= 3 && uri.pathSegments[0] == "share" && uri.pathSegments[1] == "track" -> uri.pathSegments[2]
        else -> null
    } ?: return null
    if (!Regex("^(ya|yt|sc|vk|sp):[A-Za-z0-9_.:-]{1,80}$").matches(id)) return null
    val i = id.indexOf(':')
    return org.nyao.music.data.Track(
        id = id, source = id.substring(0, i), srcId = id.substring(i + 1),
        title = (uri.getQueryParameter("t") ?: "").take(200).ifBlank { "Трек" },
        artist = (uri.getQueryParameter("a") ?: "").take(200),
        duration = (uri.getQueryParameter("d")?.toIntOrNull() ?: 0).coerceIn(0, 36000),
    )
}

/** Код приглашения из ссылки https://…/add/CODE или nyao://add/CODE */
fun inviteCode(uri: android.net.Uri?): String? {
    uri ?: return null
    val code = when {
        uri.scheme == "nyao" && uri.host == "add" -> uri.pathSegments.firstOrNull()
        uri.pathSegments.size >= 2 && uri.pathSegments[0] == "add" -> uri.pathSegments[1]
        // music.withnyao.app/share/add/КОД
        uri.pathSegments.size >= 3 && uri.pathSegments[0] == "share" && uri.pathSegments[1] == "add" -> uri.pathSegments[2]
        else -> null
    }
    return code?.takeIf { Regex("^[a-z0-9]{6,16}$").matches(it) }
}

// ---------------------------------------------------------------------------------------------
// «Вместе»: друзья, заявки и входящие над комнатами
// ---------------------------------------------------------------------------------------------

@Composable
fun FriendsHub(model: AppModel) {
    val friends by Friends.friends.collectAsState()
    val incoming by Friends.incoming.collectAsState()
    val inbox by Friends.inbox.collectAsState()
    var adding by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { runCatching { Friends.refresh() } }
    val me = myCard()
    val listening = friends.filter { it.now != null }
    val sorted = friends.sortedWith(compareByDescending<Friend> { if (it.now?.playing == true) 2 else if (it.online) 1 else 0 }.thenBy { it.user.display.lowercase() })
    Column(Modifier.fillMaxWidth().padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Друзья", style = MaterialTheme.typography.titleLarge, modifier = Modifier.weight(1f))
            Box(Modifier.bouncy().clip(CircleShape).clickable { model.go(Route.UserPage("")) }) { ShapedAvatar(me, 40) }
            FilledTonalButton(onClick = { adding = true }, modifier = Modifier.bouncy()) {
                Icon(NyaoIcons.PersonAdd, null, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(6.dp))
                Text("Добавить")
            }
        }
        // заявки
        incoming.forEach { u ->
            Row(
                Modifier.padding(horizontal = 16.dp).fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(NyaoColors.Tonal)
                    .clickable { model.go(Route.UserPage(u.id)) }.padding(12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                UserAvatar(u, 44)
                Column(Modifier.weight(1f)) {
                    Text(u.display, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text("хочет дружить · @${u.nick}", style = MaterialTheme.typography.bodySmall, color = NyaoColors.Muted, maxLines = 1)
                }
                TextButton(onClick = { model.launch { runCatching { Repo.cloud.removeFriend(u.id) }; Friends.refresh() } }) { Text("Нет") }
                Button(onClick = { model.launch { runCatching { Repo.cloud.acceptFriend(u.id) }.onFailure { model.message(it.message ?: "Не получилось") }; Friends.refresh() } }) { Text("Принять") }
            }
        }
        // сейчас слушают: обложка крупно
        if (listening.isNotEmpty()) {
            Text("Сейчас слушают", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(start = 20.dp, top = 4.dp))
            LazyRow(contentPadding = PaddingValues(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                items(listening, key = { it.user.id }) { f -> LiveTile(model, f) }
            }
        }
        if (friends.isEmpty()) {
            Column(
                Modifier.padding(horizontal = 16.dp).fillMaxWidth().clip(RoundedCornerShape(28.dp)).background(NyaoColors.S2).padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Text("Пока никого", style = MaterialTheme.typography.titleSmall)
                Text("Добавь друзей по нику, QR-коду или приложи телефоны — увидишь, что они слушают, и сможешь звать их в комнату.", style = MaterialTheme.typography.bodySmall, color = NyaoColors.Muted)
            }
        } else {
            Text("Все друзья · ${friends.size}", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(start = 20.dp, top = 4.dp))
            Column(Modifier.padding(horizontal = 8.dp)) { sorted.forEach { f -> FriendRow(model, f) } }
        }
        // входящие: треки, приглашения, реакции (одинаковые реакции подряд — одной строкой)
        if (inbox.isNotEmpty()) {
            Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 12.dp, top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("Входящие", style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                if (inbox.any { !it.read }) TextButton(onClick = { Friends.markInboxRead() }) { Text("Прочитано") }
            }
            groupInbox(inbox).take(6).forEach { (item, n) -> InboxRow(model, item, n) }
        }
    }
    if (adding) AddFriendSheet(model) { adding = false }
}

@Composable
private fun LiveTile(model: AppModel, f: Friend) {
    val now = f.now ?: return
    val accent = profileColor(f.user.color)
    Row(
        Modifier.width(280.dp).bouncy().clip(RoundedCornerShape(26.dp)).background(profileTint(accent))
            .border(1.dp, accent.copy(alpha = 0.3f), RoundedCornerShape(26.dp)).clickable { model.go(Route.UserPage(f.user.id)) }.padding(10.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Cover(now.track.cover, Modifier.size(76.dp), RoundedCornerShape(16.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                UserAvatar(f.user, 22)
                Text(f.user.display, style = MaterialTheme.typography.labelLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Text(now.track.title, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(now.track.artist, style = MaterialTheme.typography.bodySmall, color = NyaoColors.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(
                if (now.playing) "▶ Включить себе" else "слушал ${ago(now.updatedAt)}",
                style = MaterialTheme.typography.labelMedium, color = accent,
                modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable(enabled = now.playing) { PlayerConnection.playList(listOf(now.track), 0, "Как у @${f.user.nick}") }.padding(vertical = 2.dp),
            )
        }
    }
}

@Composable
private fun FriendRow(model: AppModel, f: Friend) {
    val now = f.now
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(20.dp)).clickable { model.go(Route.UserPage(f.user.id)) }.padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box {
            UserAvatar(f.user, 44)
            if (f.online || now?.playing == true) Box(Modifier.align(Alignment.BottomEnd).size(13.dp).clip(CircleShape).background(MaterialTheme.colorScheme.background).padding(2.dp).clip(CircleShape).background(Color(0xFF4ADE80)))
        }
        Column(Modifier.weight(1f)) {
            Text(f.user.display, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(
                when {
                    now != null -> (if (now.playing) "▶ " else "") + "${now.track.artist} — ${now.track.title}"
                    f.online -> "в сети"
                    else -> "@${f.user.nick}"
                },
                style = MaterialTheme.typography.bodySmall, color = if (now != null) NyaoColors.Lavender else NyaoColors.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
        Icon(NyaoIcons.ChevronRight, null, tint = NyaoColors.Muted, modifier = Modifier.size(20.dp))
    }
}

@Composable
private fun InboxRow(model: AppModel, item: InboxItem, count: Int = 1) {
    val t = item.track
    Row(
        Modifier.padding(horizontal = 16.dp).fillMaxWidth().clip(RoundedCornerShape(22.dp)).background(if (item.read) NyaoColors.S2 else NyaoColors.Tonal)
            .clickable {
                when {
                    item.kind == "room" && item.code != null -> model.launch {
                        runCatching { Together.join(item.code) }.onSuccess { model.message("Ты в комнате ${item.from.display}") }.onFailure { model.message(it.message ?: "Комната уже закрыта") }
                    }
                    t != null -> PlayerConnection.playList(listOf(t), 0, "От ${item.from.display}")
                    else -> model.go(Route.UserPage(item.from.id))
                }
            }
            .padding(12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (t != null && item.kind == "track") Cover(t.cover, Modifier.size(44.dp), RoundedCornerShape(12.dp)) else UserAvatar(item.from, 44)
        Column(Modifier.weight(1f)) {
            Text(
                when (item.kind) {
                    "track" -> "${item.from.display} прислал трек ${item.emoji ?: ""}"
                    "room" -> "${item.from.display} зовёт слушать вместе"
                    else -> "${item.from.display}: ${item.emoji ?: ""}" + if (count > 1) " ×$count" else ""
                },
                style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
            Text(
                when {
                    item.kind == "room" -> "Нажми, чтобы войти · ${ago(item.createdAt)}"
                    t != null && item.kind == "track" -> "${t.artist} — ${t.title}"
                    t != null -> "на «${t.title}» · ${ago(item.createdAt)}"
                    else -> ago(item.createdAt)
                },
                style = MaterialTheme.typography.bodySmall, color = NyaoColors.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
        if (t != null && item.kind == "track") org.nyao.music.ui.components.TrackSourceTag(t)
    }
}

// ---------------------------------------------------------------------------------------------
// Добавить друга: поиск по нику, свой QR, ссылка и касание телефонов
// ---------------------------------------------------------------------------------------------

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AddFriendSheet(model: AppModel, onClose: () -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var query by remember { mutableStateOf("") }
    var results by remember { mutableStateOf<List<SearchUser>>(emptyList()) }
    var searching by remember { mutableStateOf(false) }
    var invite by remember { mutableStateOf<String?>(null) }
    var tapping by remember { mutableStateOf(false) }
    val profile by Friends.profile.collectAsState()
    val nfc = remember { NfcAdapter.getDefaultAdapter(ctx) }
    LaunchedEffect(Unit) { invite = runCatching { Repo.cloud.invite().url }.getOrNull() }
    LaunchedEffect(query) {
        val q = query.trim().removePrefix("@")
        if (q.length < 2) {
            results = emptyList()
            return@LaunchedEffect
        }
        searching = true
        delay(350)
        results = runCatching { Repo.cloud.searchUsers(q) }.getOrDefault(emptyList())
        searching = false
    }
    ModalBottomSheet(onDismissRequest = onClose) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp).padding(bottom = 24.dp).navigationBarsPadding(),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Text("Добавить друга", style = MaterialTheme.typography.headlineSmall)
            OutlinedTextField(
                value = query, onValueChange = { query = it.take(25) }, singleLine = true,
                modifier = Modifier.fillMaxWidth(),
                placeholder = { Text("@ник друга") },
                leadingIcon = { Icon(NyaoIcons.Search, null) },
                shape = RoundedCornerShape(20.dp),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false),
            )
            if (searching && results.isEmpty()) Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 2.5.dp) }
            results.forEach { r -> SearchRow(model, r) { updated -> results = results.map { if (it.user.id == updated.user.id) updated else it } } }
            if (query.trim().length >= 2 && !searching && results.isEmpty()) Text("Никого не нашлось — проверь ник", style = MaterialTheme.typography.bodySmall, color = NyaoColors.Muted)

            // свой код: QR и ссылка
            Column(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(28.dp)).background(NyaoColors.S2).padding(20.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text("Мой код", style = MaterialTheme.typography.titleMedium)
                val url = invite
                Box(Modifier.size(200.dp).clip(RoundedCornerShape(24.dp)).background(Color.White).padding(14.dp), contentAlignment = Alignment.Center) {
                    if (url != null) QrCode(url, Modifier.fillMaxSize()) else CircularProgressIndicator(color = NyaoColors.Ink)
                }
                Text("@${profile?.nick ?: "…"}", style = MaterialTheme.typography.titleSmall, color = NyaoColors.Lavender)
                Text("Друг наводит камеру — и вы сразу друзья. Ссылка живёт неделю.", style = MaterialTheme.typography.bodySmall, color = NyaoColors.Muted, textAlign = TextAlign.Center)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = {
                        url ?: return@OutlinedButton
                        val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, "Добавляйся в друзья в Nyao Music: $url")
                        ctx.startActivity(Intent.createChooser(send, "Пригласить в друзья"))
                    }, enabled = url != null) {
                        Icon(NyaoIcons.Share, null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("Ссылка")
                    }
                    if (nfc != null) Button(onClick = { tapping = true }, enabled = url != null) {
                        Icon(NyaoIcons.Nfc, null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(6.dp))
                        Text("Приложить телефон")
                    }
                }
            }
        }
    }
    val url = invite
    if (tapping && url != null) TapToShareSheet(url, nfcOn = nfc?.isEnabled == true) {
        tapping = false
        scope.launch { delay(300); Friends.refreshAsync() }
    }
}

@Composable
private fun SearchRow(model: AppModel, r: SearchUser, onChange: (SearchUser) -> Unit) {
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(20.dp)).clickable { model.go(Route.UserPage(r.user.id)) }.padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        UserAvatar(r.user, 44)
        Column(Modifier.weight(1f)) {
            Text(r.user.display, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text("@${r.user.nick}", style = MaterialTheme.typography.bodySmall, color = NyaoColors.Muted)
        }
        RelationButton(model, r.user, r.relation) { onChange(r.copy(relation = it)) }
    }
}

/** Кнопка отношения: Добавить / Заявка отправлена / Принять / В друзьях */
@Composable
private fun RelationButton(model: AppModel, user: UserCard, relation: String, onChange: (String) -> Unit) {
    when (relation) {
        "none" -> Button(onClick = {
            model.launch {
                runCatching { Repo.cloud.requestFriend(userId = user.id) }
                    .onSuccess { onChange(it); model.message(if (it == "friends") "${user.display} теперь в друзьях" else "Заявка отправлена"); Friends.refreshAsync() }
                    .onFailure { model.message(it.message ?: "Не получилось") }
            }
        }) { Text("Добавить") }
        "outgoing" -> OutlinedButton(onClick = {
            model.launch { runCatching { Repo.cloud.removeFriend(user.id) }.onSuccess { onChange("none"); Friends.refreshAsync() } }
        }) { Text("Отменить") }
        "incoming" -> Button(onClick = {
            model.launch { runCatching { Repo.cloud.acceptFriend(user.id) }.onSuccess { onChange("friends"); Friends.refreshAsync() } }
        }) { Text("Принять") }
        "friends" -> FilledTonalButton(onClick = {}, enabled = false) { Text("В друзьях") }
        "blocked" -> OutlinedButton(onClick = {
            model.launch { runCatching { Repo.cloud.unblock(user.id) }.onSuccess { onChange("none") } }
        }) { Text("Разблокировать") }
        else -> {}
    }
}

/** QR-код: zxing считает матрицу, рисуем квадратами (скруглять модули не стоит — хуже читается) */
@Composable
fun QrCode(text: String, modifier: Modifier = Modifier) {
    val matrix = remember(text) {
        runCatching {
            com.google.zxing.qrcode.QRCodeWriter().encode(text, com.google.zxing.BarcodeFormat.QR_CODE, 0, 0, mapOf(com.google.zxing.EncodeHintType.MARGIN to 0))
        }.getOrNull()
    }
    Canvas(modifier.aspectRatio(1f)) {
        val m = matrix ?: return@Canvas
        val cell = size.width / m.width
        for (y in 0 until m.height) for (x in 0 until m.width) {
            if (m.get(x, y)) drawRect(Color(0xFF13111C), Offset(x * cell, y * cell), Size(cell + 0.5f, cell + 0.5f))
        }
    }
}

/** «Приложи телефон»: пока шторка открыта, телефон — NFC-метка с приглашением */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun TapToShareSheet(url: String, nfcOn: Boolean, onClose: () -> Unit) {
    val ctx = LocalContext.current
    var done by remember { mutableStateOf(false) }
    val stage by NfcShare.stage.collectAsState()
    DisposableEffect(url) {
        // Activity может прийти обёрнутой — достаём настоящую
        var c: android.content.Context? = ctx
        while (c is android.content.ContextWrapper && c !is Activity) c = c.baseContext
        val activity = c as? Activity
        NfcShare.onRead = { done = true }
        activity?.let { NfcShare.begin(it, url) }
        onDispose {
            NfcShare.onRead = null
            activity?.let { NfcShare.end(it) } ?: NfcShare.stop()
        }
    }
    LaunchedEffect(done) {
        if (done) {
            delay(1400)
            onClose()
        }
    }
    LaunchedEffect(Unit) {
        delay(120_000)
        onClose()
    }
    ModalBottomSheet(onDismissRequest = onClose) {
        Column(
            Modifier.fillMaxWidth().padding(horizontal = 24.dp).padding(bottom = 32.dp).navigationBarsPadding(),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            val profile by Friends.profile.collectAsState()
            Box(Modifier.size(220.dp), contentAlignment = Alignment.Center) {
                // волны вокруг аватара, пока ждём касания
                val t = rememberInfiniteTransition(label = "nfc")
                val p by t.animateFloat(0f, 1f, infiniteRepeatable(tween(1800), RepeatMode.Restart), label = "nfcWave")
                val color = NyaoColors.Lavender
                if (!done) Canvas(Modifier.fillMaxSize()) {
                    for (i in 0 until 3) {
                        val k = (p + i / 3f) % 1f
                        drawCircle(color.copy(alpha = (1f - k) * 0.5f), radius = size.minDimension / 2f * (0.35f + 0.65f * k))
                    }
                }
                Box(Modifier.size(96.dp).clip(CircleShape)) { NyaoAvatar(size = 96) }
                if (done) Box(Modifier.align(Alignment.BottomEnd).padding(36.dp).size(44.dp).clip(CircleShape).background(Color(0xFF4ADE80)), contentAlignment = Alignment.Center) {
                    Icon(NyaoIcons.Check, null, tint = Color(0xFF0B3D1E))
                }
            }
            Text(if (done) "Готово!" else "Приложи телефон к телефону друга", style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Center)
            Text(
                when {
                    done -> "Друг получил приглашение"
                    !nfcOn -> "NFC выключен — включи его в настройках телефона, или покажи QR-код"
                    stage == 1 -> "Телефон друга на связи — подержи ещё секунду…"
                    else -> "Спинками друг к другу, NFC-антеннами (обычно — чуть выше середины). У друга должен быть включён NFC и разблокирован экран. @${profile?.nick ?: ""}"
                },
                style = MaterialTheme.typography.bodyMedium, color = NyaoColors.Muted, textAlign = TextAlign.Center,
            )
            if (!nfcOn) OutlinedButton(onClick = { runCatching { ctx.startActivity(Intent(android.provider.Settings.ACTION_NFC_SETTINGS)) } }) { Text("Открыть настройки NFC") }
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Профиль пользователя
// ---------------------------------------------------------------------------------------------

@Composable
fun UserScreen(model: AppModel, key: String) {
    val myProfile by Friends.profile.collectAsState()
    val realKey = key.ifBlank { myProfile?.nick ?: "" }
    var p by remember(realKey) { mutableStateOf<PublicProfile?>(null) }
    var error by remember(realKey) { mutableStateOf<String?>(null) }
    var tick by remember { mutableStateOf(0) }
    var share by remember { mutableStateOf(false) }
    LaunchedEffect(realKey, tick) {
        if (key.isBlank() || realKey == myProfile?.nick) withContext(Dispatchers.IO) { runCatching { Repo.cloud.flush() } }
        if (realKey.isBlank()) {
            runCatching { Friends.refresh() }
            return@LaunchedEffect
        }
        runCatching { Repo.cloud.user(realKey) }.onSuccess { p = it; error = null }.onFailure { error = it.message }
    }
    // друг сменил трек — обновим блок «сейчас»
    val friends by Friends.friends.collectAsState()
    val live = p?.let { pp -> friends.firstOrNull { it.user.id == pp.user.id }?.now } ?: p?.now

    val pp0 = p
    val accent = profileColor(pp0?.user?.color)
    LazyColumn(Modifier.fillMaxSize(), contentPadding = BottomInset) {
        item {
            Box(Modifier.fillMaxWidth()) {
                ProfileBanner(pp0?.banner, accent, 200)
                Row(Modifier.fillMaxWidth().statusBarsPadding().padding(horizontal = 8.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = { model.back() }, modifier = Modifier.clip(CircleShape).background(Color.Black.copy(alpha = 0.35f))) { Icon(NyaoIcons.ArrowBack, "Назад", tint = Color.White) }
                    Spacer(Modifier.weight(1f))
                    if (pp0 != null && pp0.relation == "self") IconButton(onClick = { model.go(Route.SettingsPage("profile")) }, modifier = Modifier.clip(CircleShape).background(Color.Black.copy(alpha = 0.35f))) { Icon(NyaoIcons.Edit, "Изменить профиль", tint = Color.White) }
                    if (pp0 != null && pp0.relation != "self") Box(Modifier.clip(CircleShape).background(Color.Black.copy(alpha = 0.35f))) { UserMenu(model, pp0) { tick++ } }
                }
                if (pp0 != null && !pp0.private && live?.playing == true) {
                    Row(
                        Modifier.align(Alignment.BottomEnd).padding(end = 14.dp, bottom = 14.dp).widthIn(max = 230.dp).clip(RoundedCornerShape(16.dp)).background(Color.Black.copy(alpha = 0.55f)).padding(horizontal = 12.dp, vertical = 7.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Icon(NyaoIcons.Equalizer, null, tint = accent, modifier = Modifier.size(14.dp))
                        Text("${live.track.title} — ${live.track.artist}", style = MaterialTheme.typography.labelMedium, color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
        val pp = p
        when {
            error != null -> item { Hint(error ?: "") }
            pp == null -> item { Box(Modifier.fillMaxWidth().padding(40.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(color = NyaoColors.Lavender) } }
            else -> {
                item {
                    Column(Modifier.fillMaxWidth().appear(0).padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        // аватар заходит на баннер: место под него — 64dp, остальное свисает вверх (без сплющивания)
                        Box(Modifier.offset(y = (-56).dp).height(64.dp).wrapContentHeight(Alignment.Top, unbounded = true)) {
                            ShapedAvatar(pp.user, 120, ring = 5)
                        }
                        Text(pp.user.display, style = MaterialTheme.typography.headlineMedium)
                        val online = friends.firstOrNull { it.user.id == pp.user.id }?.let { it.online || it.now?.playing == true } == true
                        Text(
                            "@${pp.user.nick}" + (if (!pp.private) " · ${pp.friends} ${org.nyao.music.playback.plural(pp.friends, "друг", "друга", "друзей")}" else "") + if (online) " · в сети" else "",
                            style = MaterialTheme.typography.bodyMedium, color = NyaoColors.Muted,
                        )
                        if (!pp.private && pp.bio.isNotBlank()) Text(pp.bio, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(top = 4.dp))
                        if (!pp.private) LinkChips(pp.links, accent, Modifier.padding(top = 6.dp))
                        Spacer(Modifier.height(6.dp))
                        when (pp.relation) {
                            "self" -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                FilledTonalButton(onClick = { model.go(Route.SettingsPage("profile")) }) { Text("Изменить") }
                                Button(onClick = { share = true }, colors = ButtonDefaults.buttonColors(containerColor = accent, contentColor = inkOn(accent))) {
                                    Icon(NyaoIcons.QrCode, null, modifier = Modifier.size(18.dp))
                                    Spacer(Modifier.width(6.dp))
                                    Text("Поделиться")
                                }
                            }
                            else -> RelationButton(model, pp.user, pp.relation) { p = pp.copy(relation = it); tick++ }
                        }
                    }
                }
                if (pp.relation == "self") item {
                    TextButton(onClick = { model.go(Route.History) }, modifier = Modifier.padding(horizontal = 16.dp)) {
                        Text("История прослушиваний")
                    }
                }
                val st0 = pp.statusTrack
                if (!pp.private && st0 != null) item {
                    Row(
                        Modifier.padding(horizontal = 16.dp, vertical = 8.dp).fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(profileTint(accent, 0.1f))
                            .border(1.dp, accent.copy(alpha = 0.25f), RoundedCornerShape(24.dp)).padding(12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(14.dp),
                    ) {
                        Cover(st0.cover, Modifier.size(60.dp), RoundedCornerShape(14.dp))
                        Column(Modifier.weight(1f)) {
                            ProfileEyebrow("Профильный трек", accent)
                            Text(st0.title, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(st0.artist, style = MaterialTheme.typography.bodySmall, color = NyaoColors.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        IconButton(
                            onClick = { PlayerConnection.playList(listOf(st0), 0, "Профильный трек @${pp.user.nick}") },
                            modifier = Modifier.clip(CircleShape).background(Color.White),
                        ) { Icon(NyaoIcons.PlayArrow, "Слушать", tint = Color.Black) }
                    }
                }
                if (pp.private) item {
                    Column(
                        Modifier.padding(16.dp).fillMaxWidth().clip(RoundedCornerShape(28.dp)).background(NyaoColors.S2).padding(22.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Icon(NyaoIcons.VisibilityOff, null, tint = NyaoColors.Muted)
                        Text("Профиль скрыт", style = MaterialTheme.typography.titleSmall)
                        Text(if (pp.relation == "blocked") "Ты заблокировал этого пользователя" else "Его музыку видят только друзья", style = MaterialTheme.typography.bodySmall, color = NyaoColors.Muted, textAlign = TextAlign.Center)
                    }
                }
                if (!pp.private && live != null) item { NowCard(model, pp, live) }
                if (pp.relation == "friends" && pp.duo) item { DuoCard(model, pp) }
                if (pp.relation == "friends" && !pp.duo) item {
                    Text(
                        "${pp.user.display} не открывал совпадение вкусов и «Микс на двоих»",
                        style = MaterialTheme.typography.bodySmall, color = NyaoColors.Muted,
                        modifier = Modifier.padding(horizontal = 24.dp, vertical = 8.dp),
                    )
                }
                if (!pp.private && pp.badges.isNotEmpty()) item {
                    Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("Значки", style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(start = 4.dp))
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            items(pp.badges, key = { it.id }) { b ->
                                Column(Modifier.width(88.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                    BadgeCookie(b, 64, accent)
                                    Text(b.title, style = MaterialTheme.typography.labelSmall, textAlign = TextAlign.Center, maxLines = 3, color = NyaoColors.Muted)
                                }
                            }
                        }
                    }
                }
                val st = pp.stats
                if (!pp.private && st != null && st.plays > 0) {
                    item {
                        Row(Modifier.padding(horizontal = 16.dp, vertical = 8.dp).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            val hours = st.minutes / 60
                            if (hours > 0) StatTile("$hours ч", "за 30 дней", Modifier.weight(1f))
                            else StatTile("${st.minutes}", "минут за 30 дней", Modifier.weight(1f))
                            StatTile("%,d".format(java.util.Locale("ru"), st.plays), "прослушиваний", Modifier.weight(1f))
                        }
                    }
                    if (st.topArtists.isNotEmpty()) item {
                        Column(Modifier.padding(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Text("Чаще всего за 30 дней", style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(start = 20.dp))
                            LazyRow(contentPadding = PaddingValues(horizontal = 12.dp)) {
                                itemsIndexed(st.topArtists.take(8)) { i, a -> ArtistCircle(a.name, a.plays, i) }
                            }
                        }
                    }
                    if (st.topTracks.isNotEmpty()) item {
                        Column(Modifier.padding(16.dp).fillMaxWidth().clip(RoundedCornerShape(28.dp)).background(NyaoColors.S2).padding(vertical = 14.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text("Чаще всего слушает", style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(start = 18.dp, bottom = 6.dp))
                            st.topTracks.forEachIndexed { i, (t, n) ->
                                Row(
                                    Modifier.fillMaxWidth().clickable { PlayerConnection.playList(st.topTracks.map { it.first }, i, "Любимое @${pp.user.nick}") }.padding(horizontal = 14.dp, vertical = 6.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                                ) {
                                    Cover(t.cover, Modifier.size(40.dp), RoundedCornerShape(10.dp))
                                    Column(Modifier.weight(1f)) {
                                        Text(t.title, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                        Text(t.artist, style = MaterialTheme.typography.bodySmall, color = NyaoColors.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    }
                                    org.nyao.music.ui.components.SourceTag(t.source)
                                    Text("$n×", style = MaterialTheme.typography.labelMedium, color = NyaoColors.Muted)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    if (share) AddFriendSheet(model) { share = false }
}

/** Совпадение вкусов и «Микс на двоих» */
@Composable
private fun DuoCard(model: AppModel, pp: PublicProfile) {
    var m by remember(pp.user.id) { mutableStateOf<org.nyao.music.data.TasteMatch?>(null) }
    var loading by remember { mutableStateOf(false) }
    LaunchedEffect(pp.user.id) { m = runCatching { Repo.cloud.tasteMatch(pp.user.id) }.getOrNull() }
    val mm = m ?: return
    Column(
        Modifier.padding(horizontal = 16.dp, vertical = 8.dp).fillMaxWidth().clip(RoundedCornerShape(30.dp)).background(NyaoColors.S2).padding(18.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            Box(Modifier.size(72.dp), contentAlignment = Alignment.Center) {
                val color = NyaoColors.Lavender
                val track = NyaoColors.S3
                Canvas(Modifier.fillMaxSize()) {
                    val stroke = 8.dp.toPx()
                    val arc = Size(size.width - stroke, size.height - stroke)
                    val tl = Offset(stroke / 2, stroke / 2)
                    drawArc(track, 0f, 360f, false, tl, arc, style = androidx.compose.ui.graphics.drawscope.Stroke(stroke))
                    drawArc(color, -90f, 360f * mm.percent / 100f, false, tl, arc, style = androidx.compose.ui.graphics.drawscope.Stroke(stroke, cap = androidx.compose.ui.graphics.StrokeCap.Round))
                }
                Text("${mm.percent}%", style = MaterialTheme.typography.titleMedium)
            }
            Column(Modifier.weight(1f)) {
                Text("Совпадение вкусов", style = MaterialTheme.typography.titleSmall)
                Text(
                    if (!mm.enough) "Пока мало прослушиваний — точнее будет через пару дней"
                    else if (mm.commonArtists.isEmpty()) "Общих исполнителей пока нет"
                    else "Общие: " + mm.commonArtists.take(4).joinToString(", "),
                    style = MaterialTheme.typography.bodySmall, color = NyaoColors.Muted, maxLines = 2, overflow = TextOverflow.Ellipsis,
                )
            }
        }
        Button(onClick = {
            loading = true
            model.launch {
                runCatching { Repo.cloud.duoMix(pp.user.id) }
                    .onSuccess { (title, tracks) ->
                        if (tracks.isEmpty()) model.message("Пока не из чего собрать микс — послушайте ещё")
                        else PlayerConnection.playList(tracks, 0, title)
                    }
                    .onFailure { model.message(it.message ?: "Не получилось") }
                loading = false
            }
        }, enabled = !loading, modifier = Modifier.fillMaxWidth()) {
            Icon(NyaoIcons.Waves, null, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(8.dp))
            Text("Микс на двоих")
        }
    }
}

@Composable
private fun StatTile(value: String, label: String, modifier: Modifier = Modifier) {
    Column(modifier.clip(RoundedCornerShape(24.dp)).background(NyaoColors.S2).padding(16.dp)) {
        Text(value, style = MaterialTheme.typography.headlineSmall)
        Text(label, style = MaterialTheme.typography.bodySmall, color = NyaoColors.Muted)
    }
}

/** «Сейчас слушает»: включить себе, реакция, позвать в комнату */
@Composable
private fun NowCard(model: AppModel, pp: PublicProfile, now: org.nyao.music.data.FriendNow) {
    val room by Together.room.collectAsState()
    Column(
        Modifier.padding(16.dp).fillMaxWidth().clip(RoundedCornerShape(30.dp)).background(Brush.linearGradient(listOf(NyaoColors.Hero, NyaoColors.S2))).padding(18.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(if (now.playing) "СЕЙЧАС СЛУШАЕТ" else "СЛУШАЛ ${ago(now.updatedAt).uppercase()}", style = MaterialTheme.typography.labelMedium, color = NyaoColors.Lavender)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            Cover(now.track.cover, Modifier.size(64.dp), RoundedCornerShape(16.dp))
            Column(Modifier.weight(1f)) {
                Text(now.track.title, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(now.track.artist, style = MaterialTheme.typography.bodyMedium, color = NyaoColors.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            IconButton(onClick = { PlayerConnection.playList(listOf(now.track), 0, "Как у @${pp.user.nick}") }) { Icon(NyaoIcons.PlayArrow, "Включить себе") }
        }
        if (pp.relation == "friends") {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                REACTIONS.forEach { e ->
                    Box(
                        Modifier.size(40.dp).bouncy().clip(CircleShape).background(Color.White.copy(alpha = 0.08f)).clickable {
                            model.launch { runCatching { Repo.cloud.reactToFriend(pp.user.id, e, now.track) }.onSuccess { model.message("Реакция отправлена $e") }.onFailure { model.message(it.message ?: "Не получилось") } }
                        },
                        contentAlignment = Alignment.Center,
                    ) { Text(e, fontSize = 18.sp) }
                }
            }
            FilledTonalButton(onClick = {
                model.launch {
                    runCatching {
                        if (Together.room.value == null) Together.create()
                        Repo.cloud.inviteToRoom(pp.user.id)
                    }.onSuccess { model.message("${pp.user.display} получит приглашение в комнату") }.onFailure { model.message(it.message ?: "Не получилось") }
                }
            }, modifier = Modifier.fillMaxWidth()) {
                Icon(NyaoIcons.Groups, null, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(8.dp))
                Text(if (room != null) "Позвать в мою комнату" else "Создать комнату и позвать")
            }
        }
    }
}

@Composable
private fun UserMenu(model: AppModel, pp: PublicProfile, onChanged: () -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        IconButton(onClick = { open = true }) { Icon(NyaoIcons.MoreVert, "Ещё") }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            if (pp.relation == "friends") DropdownMenuItem(text = { Text("Удалить из друзей") }, leadingIcon = { Icon(NyaoIcons.PersonRemove, null) }, onClick = {
                open = false
                model.launch { runCatching { Repo.cloud.removeFriend(pp.user.id) }; Friends.refreshAsync(); onChanged() }
            })
            if (pp.relation == "blocked") DropdownMenuItem(text = { Text("Разблокировать") }, onClick = {
                open = false
                model.launch { runCatching { Repo.cloud.unblock(pp.user.id) }; onChanged() }
            }) else DropdownMenuItem(text = { Text("Заблокировать") }, leadingIcon = { Icon(NyaoIcons.Block, null) }, onClick = {
                open = false
                model.launch { runCatching { Repo.cloud.block(pp.user.id) }.onSuccess { model.message("Пользователь заблокирован") }; Friends.refreshAsync(); onChanged() }
            })
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Редактирование профиля и приватность (Профиль → Мой профиль)
// ---------------------------------------------------------------------------------------------

@Composable
fun EditProfileCard(model: AppModel) {
    val profile by Friends.profile.collectAsState()
    LaunchedEffect(Unit) { runCatching { Friends.setProfile(Repo.cloud.profile()) } }
    val p = profile
    if (!Repo.cloud.loggedIn) {
        Hint("Профиль и друзья работают через аккаунт Nyao (вход через Telegram).")
        return
    }
    if (p == null) {
        Box(Modifier.fillMaxWidth().padding(32.dp), contentAlignment = Alignment.Center) { CircularProgressIndicator(color = NyaoColors.Lavender) }
        return
    }
    var nick by remember(p.nick) { mutableStateOf(p.nick) }
    var bio by remember(p.bio) { mutableStateOf(p.bio) }
    var nickError by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(nick) {
        nickError = null
        if (nick.equals(p.nick, ignoreCase = true)) return@LaunchedEffect
        delay(400)
        nickError = runCatching { Repo.cloud.checkNick(nick) }.getOrNull()
    }
    fun save(changes: JSONObject, ok: String? = null) {
        model.launch {
            runCatching { Repo.cloud.updateProfile(changes) }
                .onSuccess { Friends.setProfile(it); ok?.let { m -> model.message(m) } }
                .onFailure { model.message(it.message ?: "Не получилось сохранить") }
        }
    }
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(28.dp)).background(MaterialTheme.colorScheme.surfaceContainer).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            NyaoAvatar(size = 64)
            Column(Modifier.weight(1f)) {
                Text(Repo.cloud.user.collectAsState().value?.name ?: "", style = MaterialTheme.typography.titleMedium)
                Text("Фото и имя — из Telegram", style = MaterialTheme.typography.bodySmall, color = NyaoColors.Muted)
            }
        }
        OutlinedTextField(
            value = nick, onValueChange = { nick = it.take(24).filter { c -> c.isLetterOrDigit() || c == '_' || c == '.' } },
            label = { Text("Ник") }, prefix = { Text("@") }, singleLine = true, modifier = Modifier.fillMaxWidth(),
            isError = nickError != null, supportingText = { Text(nickError ?: "Латиница, цифры, точка и _ · по нему тебя найдут") },
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false),
            shape = RoundedCornerShape(18.dp),
        )
        OutlinedTextField(
            value = bio, onValueChange = { bio = it.take(160) },
            label = { Text("О себе") }, modifier = Modifier.fillMaxWidth(), maxLines = 3,
            supportingText = { Text("${bio.length}/160") }, shape = RoundedCornerShape(18.dp),
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(
                onClick = { save(JSONObject().put("nick", nick).put("bio", bio), "Профиль сохранён") },
                enabled = nickError == null && (nick != p.nick || bio != p.bio || !p.nickSet),
            ) { Text("Сохранить") }
            if (p.nickSet) {
                val ctx = androidx.compose.ui.platform.LocalContext.current
                androidx.compose.material3.OutlinedButton(onClick = {
                    // ссылка на сайт: у кого есть Nyao — откроется сразу в приложении
                    val link = org.nyao.music.playback.Together.profileLink(p.nick)
                    ctx.startActivity(android.content.Intent.createChooser(
                        android.content.Intent(android.content.Intent.ACTION_SEND).setType("text/plain")
                            .putExtra(android.content.Intent.EXTRA_TEXT, "Мой профиль в Nyao Music: $link"),
                        "Поделиться профилем",
                    ))
                }) { Text("Поделиться") }
            }
        }
    }
    ProfileLookCards(model, p) { changes, ok -> save(changes, ok) }
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(28.dp)).background(MaterialTheme.colorScheme.surfaceContainer).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text("Кто видит профиль", style = MaterialTheme.typography.titleSmall)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("all" to "Все", "friends" to "Друзья", "nobody" to "Никто").forEach { (id, label) ->
                org.nyao.music.ui.components.PillChip(label, p.visibility == id, { save(JSONObject().put("visibility", id)) })
            }
        }
        Text(
            when (p.visibility) {
                "all" -> "Профиль и статистику видят все, кто тебя найдёт. Что ты слушаешь сейчас — только друзья."
                "nobody" -> "Тебя находят только по точному нику, профиль закрыт даже для друзей."
                else -> "Профиль открыт только друзьям. Остальные видят ник и аватар."
            },
            style = MaterialTheme.typography.bodySmall, color = NyaoColors.Muted,
        )
        PrivacySwitch("Показывать, что слушаю сейчас", "Друзья видят трек в реальном времени", p.showNow) { save(JSONObject().put("showNow", it)) }
        PrivacySwitch("Показывать статистику", "Минуты, любимые исполнители и треки за 30 дней", p.showStats) { save(JSONObject().put("showStats", it)) }
        PrivacySwitch("Микс на двоих", "Друзья видят совпадение вкусов и могут включить общий микс из твоей истории", p.allowDuo) { save(JSONObject().put("allowDuo", it)) }
        PrivacySwitch("Невидимка", "Пока включено, никто не видит, что ты слушаешь", p.invisible) { save(JSONObject().put("invisible", it), if (it) "Невидимка включена" else null) }
    }
    BlockedList(model)
}

@Composable
private fun PrivacySwitch(title: String, hint: String, on: Boolean, onChange: (Boolean) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).padding(end = 12.dp)) {
            Text(title, style = MaterialTheme.typography.bodyLarge)
            Text(hint, style = MaterialTheme.typography.bodySmall, color = NyaoColors.Muted)
        }
        Switch(checked = on, onCheckedChange = { org.nyao.music.ui.Haptics.toggle(it); onChange(it) })
    }
}

@Composable
private fun BlockedList(model: AppModel) {
    var list by remember { mutableStateOf<List<UserCard>>(emptyList()) }
    var tick by remember { mutableStateOf(0) }
    LaunchedEffect(tick) { list = runCatching { Repo.cloud.blocked() }.getOrDefault(emptyList()) }
    if (list.isEmpty()) return
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(28.dp)).background(MaterialTheme.colorScheme.surfaceContainer).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text("Заблокированные", style = MaterialTheme.typography.titleSmall)
        list.forEach { u ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                UserAvatar(u, 36)
                Text(u.display, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                TextButton(onClick = { model.launch { runCatching { Repo.cloud.unblock(u.id) }; tick++ } }) { Text("Разблокировать") }
            }
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Первый вход: выбрать ник
// ---------------------------------------------------------------------------------------------

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NickSetupSheet(model: AppModel, onDone: () -> Unit) {
    val p by Friends.profile.collectAsState()
    val suggested = remember(p) {
        val name = Repo.cloud.user.value?.username ?: ""
        name.lowercase().filter { it.isLetterOrDigit() && it.code < 128 || it == '_' || it == '.' }.take(24)
    }
    var nick by remember { mutableStateOf(suggested) }
    var error by remember { mutableStateOf<String?>(null) }
    var checking by remember { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }
    LaunchedEffect(nick) {
        error = null
        if (nick.length < 3) return@LaunchedEffect
        checking = true
        delay(400)
        error = runCatching { Repo.cloud.checkNick(nick) }.getOrNull()
        checking = false
    }
    ModalBottomSheet(onDismissRequest = onDone) {
        Column(
            Modifier.fillMaxWidth().padding(horizontal = 24.dp).padding(bottom = 28.dp).navigationBarsPadding(),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            NyaoAvatar(size = 72)
            Text("Придумай ник", style = MaterialTheme.typography.headlineSmall)
            Text("По нику тебя найдут друзья. Его можно поменять потом в профиле.", style = MaterialTheme.typography.bodyMedium, color = NyaoColors.Muted)
            OutlinedTextField(
                value = nick, onValueChange = { nick = it.take(24).lowercase().filter { c -> (c.isLetterOrDigit() && c.code < 128) || c == '_' || c == '.' } },
                prefix = { Text("@") }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                isError = error != null,
                supportingText = { Text(error ?: if (checking) "Проверяю…" else if (nick.length >= 3) "Свободен" else "Минимум 3 символа") },
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false),
                shape = RoundedCornerShape(18.dp),
            )
            Button(
                onClick = {
                    saving = true
                    model.launch {
                        runCatching { Repo.cloud.updateProfile(JSONObject().put("nick", nick)) }
                            .onSuccess { Friends.setProfile(it); model.message("Привет, @${it.nick}!"); onDone() }
                            .onFailure { error = it.message }
                        saving = false
                    }
                },
                enabled = nick.length >= 3 && error == null && !checking && !saving,
                modifier = Modifier.fillMaxWidth().height(52.dp),
            ) { Text("Готово") }
            TextButton(onClick = onDone, modifier = Modifier.align(Alignment.CenterHorizontally)) { Text("Позже — останется @${p?.nick ?: "user_…"}") }
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Отправить трек другу
// ---------------------------------------------------------------------------------------------

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FriendPickerSheet(model: AppModel, track: Track, onClose: () -> Unit) {
    val friends by Friends.friends.collectAsState()
    var emoji by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) { runCatching { Friends.refresh() } }
    ModalBottomSheet(onDismissRequest = onClose) {
        Column(
            Modifier.fillMaxWidth().padding(horizontal = 20.dp).padding(bottom = 24.dp).navigationBarsPadding(),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Cover(track.cover, Modifier.size(52.dp), RoundedCornerShape(14.dp))
                Column(Modifier.weight(1f)) {
                    Text("Отправить другу", style = MaterialTheme.typography.titleMedium)
                    Text("${track.artist} — ${track.title}", style = MaterialTheme.typography.bodySmall, color = NyaoColors.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                REACTIONS.forEach { e ->
                    Box(
                        Modifier.size(42.dp).bouncy().clip(CircleShape).background(if (emoji == e) NyaoColors.Tonal else NyaoColors.S2)
                            .then(if (emoji == e) Modifier.border(2.dp, NyaoColors.Lavender, CircleShape) else Modifier)
                            .clickable { emoji = if (emoji == e) null else e },
                        contentAlignment = Alignment.Center,
                    ) { Text(e, fontSize = 18.sp) }
                }
            }
            if (friends.isEmpty()) Text("Сначала добавь друзей — во вкладке «Вместе»", style = MaterialTheme.typography.bodyMedium, color = NyaoColors.Muted)
            friends.forEach { f ->
                Row(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(20.dp)).clickable {
                        model.launch {
                            runCatching { Repo.cloud.shareTrack(f.user.id, track, emoji) }
                                .onSuccess { model.message("Отправлено ${f.user.display}") }
                                .onFailure { model.message(it.message ?: "Не получилось") }
                        }
                        onClose()
                    }.padding(vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    UserAvatar(f.user, 40)
                    Text(f.user.display, style = MaterialTheme.typography.titleSmall, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Icon(NyaoIcons.Send, "Отправить", tint = NyaoColors.Lavender)
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Всплывашки сверху: заявки, приглашения в комнату, треки и реакции
// ---------------------------------------------------------------------------------------------

@Composable
fun SocialBannerHost(model: AppModel, modifier: Modifier = Modifier) {
    var banner by remember { mutableStateOf<SocialBanner?>(null) }
    LaunchedEffect(Unit) {
        Friends.banners.collect { b ->
            banner = b
        }
    }
    LaunchedEffect(banner?.id) {
        if (banner != null) {
            delay(6000)
            banner = null
        }
    }
    AnimatedVisibility(banner != null, modifier = modifier, enter = slideInVertically { -it } + fadeIn(), exit = slideOutVertically { -it } + fadeOut()) {
        val b = banner ?: return@AnimatedVisibility
        Row(
            Modifier.statusBarsPadding().padding(horizontal = 12.dp, vertical = 8.dp).widthIn(max = 560.dp).fillMaxWidth()
                .clip(RoundedCornerShape(28.dp)).background(NyaoColors.S3)
                .clickable {
                    banner = null
                    when {
                        b.kind == "room" && b.code != null -> model.launch {
                            runCatching { Together.join(b.code) }.onSuccess { model.go(Route.Together) }.onFailure { model.message(it.message ?: "Комната уже закрыта") }
                        }
                        b.track != null -> PlayerConnection.playList(listOf(b.track), 0, "От ${b.user?.display ?: "друга"}")
                        b.user != null -> model.go(Route.UserPage(b.user.id))
                        else -> model.go(Route.Together)
                    }
                }
                .padding(12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            if (b.track != null) Cover(b.track.cover, Modifier.size(44.dp), RoundedCornerShape(12.dp)) else UserAvatar(b.user, 44)
            Column(Modifier.weight(1f)) {
                Text(b.title, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (b.body.isNotBlank()) Text(b.body, style = MaterialTheme.typography.bodySmall, color = NyaoColors.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Text(
                when (b.kind) {
                    "room" -> "Войти"
                    "track" -> "Слушать"
                    "friend-request" -> "Открыть"
                    else -> ""
                },
                style = MaterialTheme.typography.labelLarge, color = NyaoColors.Lavender, modifier = Modifier.padding(end = 6.dp),
            )
        }
    }
}


// ---------------------------------------------------------------------------------------------
// Вид профиля: баннер, цвет, форма аватара, ссылки и профильный трек
// ---------------------------------------------------------------------------------------------

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ProfileLookCards(model: AppModel, p: org.nyao.music.data.MyProfile, save: (JSONObject, String?) -> Unit) {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val accent = profileColor(p.color)
    val me = myCard()
    var uploading by remember { mutableStateOf(false) }
    val picker = androidx.activity.compose.rememberLauncherForActivityResult(androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        uploading = true
        model.launch {
            runCatching {
                val b64 = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Default) { prepareBanner(ctx, uri) }
                Repo.cloud.uploadBanner(b64)
            }.onSuccess { Friends.setProfile(it); model.message("Баннер обновлён") }
                .onFailure { model.message(it.message ?: "Не получилось загрузить") }
            uploading = false
        }
    }
    val card = Modifier.fillMaxWidth().clip(RoundedCornerShape(28.dp)).background(MaterialTheme.colorScheme.surfaceContainer)
    // превью + баннер
    Column(card, verticalArrangement = Arrangement.spacedBy(0.dp)) {
        Box(Modifier.fillMaxWidth().height(170.dp)) {
            ProfileBanner(p.banner, accent, 130, Modifier.clip(RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp)))
            Row(Modifier.align(Alignment.BottomStart).padding(start = 18.dp), verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                ShapedAvatar(me, 84, ring = 4)
                Column(Modifier.padding(bottom = 6.dp)) {
                    Text(me.display, style = MaterialTheme.typography.titleMedium)
                    Text("@${p.nick}", style = MaterialTheme.typography.bodySmall, color = NyaoColors.Muted)
                }
            }
        }
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("Баннер", style = MaterialTheme.typography.titleSmall)
            Text("Картинка 3:1 над профилем — обрежем по центру. Видна сразу, модераторы Nyao могут её снять.", style = MaterialTheme.typography.bodySmall, color = NyaoColors.Muted)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = { picker.launch(androidx.activity.result.PickVisualMediaRequest(androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia.ImageOnly)) }, enabled = !uploading) {
                    Text(if (uploading) "Загружаем…" else if (p.banner != null) "Заменить" else "Загрузить")
                }
                if (p.banner != null) androidx.compose.material3.OutlinedButton(onClick = { save(JSONObject().put("banner", JSONObject.NULL), "Баннер убран") }) { Text("Убрать") }
            }
        }
    }
    // цвет и форма
    Column(card.padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Цвет профиля", style = MaterialTheme.typography.titleSmall)
        Text("Красит шапку, аватар и кнопки у тех, кто открывает твой профиль.", style = MaterialTheme.typography.bodySmall, color = NyaoColors.Muted)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            PROFILE_COLORS.forEach { hex ->
                val on = hex.equals(p.color ?: DEFAULT_PROFILE_COLOR, ignoreCase = true)
                Box(
                    Modifier.size(42.dp).bouncy().clip(CircleShape).background(profileColor(hex))
                        .then(if (on) Modifier.border(3.dp, MaterialTheme.colorScheme.onSurface, CircleShape) else Modifier)
                        .clickable { save(JSONObject().put("color", hex), null) }
                        .semantics { contentDescription = "Цвет $hex" },
                )
            }
        }
        Text("Форма аватара", style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(top = 6.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            AVATAR_SHAPES.forEach { (id, label) ->
                val on = (p.avatarShape) == id
                Column(
                    Modifier.weight(1f).clip(RoundedCornerShape(20.dp)).background(if (on) profileTint(accent, 0.2f) else NyaoColors.S2)
                        .then(if (on) Modifier.border(1.5.dp, accent, RoundedCornerShape(20.dp)) else Modifier)
                        .clickable { save(JSONObject().put("avatarShape", id), null) }.padding(vertical = 12.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    ShapedAvatar(me, 56, shape = id)
                    Text(label, style = MaterialTheme.typography.labelMedium, textAlign = TextAlign.Center, maxLines = 2)
                }
            }
        }
    }
    // ссылки
    var links by remember(p.links) { mutableStateOf(p.links.map { it.url }) }
    Column(card.padding(20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("Ссылки · до 6", style = MaterialTheme.typography.titleSmall)
        links.forEachIndexed { i, url ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                OutlinedTextField(
                    value = url, onValueChange = { v -> links = links.toMutableList().also { it[i] = v.take(200) } },
                    placeholder = { Text("t.me/ник, vk.com/…, soundcloud.com/…") }, singleLine = true, modifier = Modifier.weight(1f),
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, keyboardType = androidx.compose.ui.text.input.KeyboardType.Uri),
                    shape = RoundedCornerShape(18.dp),
                )
                IconButton(onClick = { links = links.toMutableList().also { it.removeAt(i) } }) { Icon(NyaoIcons.Close, "Убрать ссылку") }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (links.size < 6) androidx.compose.material3.OutlinedButton(onClick = { links = links + "" }) { Text("+ Ссылка") }
            Button(
                onClick = { save(JSONObject().put("links", org.json.JSONArray(links.map { it.trim() }.filter { it.isNotEmpty() })), "Ссылки сохранены") },
                enabled = links.map { it.trim() }.filter { it.isNotEmpty() } != p.links.map { it.url },
            ) { Text("Сохранить") }
        }
        Text("Telegram, ВК, YouTube, SoundCloud, Spotify, Instagram, TikTok, X, Twitch, GitHub, Discord или свой сайт.", style = MaterialTheme.typography.bodySmall, color = NyaoColors.Muted)
    }
    // профильный трек
    val cur by PlayerConnection.current.collectAsState()
    Column(card.padding(20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("Профильный трек", style = MaterialTheme.typography.titleSmall)
        val st = p.statusTrack
        if (st != null) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Cover(st.cover, Modifier.size(48.dp), RoundedCornerShape(12.dp))
            Column(Modifier.weight(1f)) {
                Text(st.title, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(st.artist, style = MaterialTheme.typography.bodySmall, color = NyaoColors.Muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        } else Text("Трек, который видят на твоём профиле — как песня на странице.", style = MaterialTheme.typography.bodySmall, color = NyaoColors.Muted)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            val c = cur
            // длинное название сжимает только эту кнопку (с многоточием), «Убрать» всегда в одну строку
            if (c != null) Button(onClick = { save(JSONObject().put("statusTrack", Repo.cloud.trackJson(c)), "Профильный трек обновлён") }, modifier = Modifier.weight(1f, fill = false)) {
                Text("Поставить «${c.title}»", maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (st != null) androidx.compose.material3.OutlinedButton(onClick = { save(JSONObject().put("statusTrack", JSONObject.NULL), null) }) { Text("Убрать", maxLines = 1, softWrap = false) }
        }
    }
}
