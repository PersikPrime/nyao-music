package org.nyao.music.ui.screens

import org.nyao.music.ui.components.AppButton
import org.nyao.music.ui.components.AppIconButton
import org.nyao.music.ui.components.AppOutlinedButton
import org.nyao.music.ui.components.panel
import org.nyao.music.ui.components.rim
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.material3.HorizontalDivider
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.res.painterResource
import org.nyao.music.R
import org.nyao.music.data.AccountInfo
import org.nyao.music.ui.Route
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.contentDescription
import org.nyao.music.ui.components.NyaoIcons
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.expandVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import org.nyao.music.ui.components.shimmer
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import kotlinx.coroutines.launch
import org.nyao.music.data.CloudDevice
import org.nyao.music.data.RemoteNow
import org.nyao.music.data.Repo
import org.nyao.music.data.formatTime
import org.nyao.music.ui.AppModel
import org.nyao.music.ui.components.Cover
import org.nyao.music.ui.components.bouncy
import org.nyao.music.ui.theme.NyaoColors

/** Аватар аккаунта Nyao: фото из Telegram или первая буква */
@Composable
fun NyaoAvatar(size: Int = 52, shape: androidx.compose.ui.graphics.Shape = CircleShape, contentDescription: String? = null) {
    val user by Repo.cloud.user.collectAsState()
    Box(
        Modifier.size(size.dp)
            .then(if (contentDescription != null) Modifier.semantics { this.contentDescription = contentDescription } else Modifier)
            .clip(shape).background(Brush.linearGradient(listOf(NyaoColors.Lavender, Color(0xFF7F6BFF)))),
        contentAlignment = Alignment.Center,
    ) {
        val pic = user?.picture
        if (pic != null) {
            var loaded by androidx.compose.runtime.remember(pic) { androidx.compose.runtime.mutableStateOf(false) }
            if (!loaded) Box(Modifier.fillMaxSize().shimmer(shape))
            AsyncImage(model = pic, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize(), onSuccess = { loaded = true }, onError = { loaded = true })
        }
        else Text((user?.name?.firstOrNull() ?: 'N').uppercase(), color = NyaoColors.OnLavender, fontWeight = FontWeight.Bold, fontSize = (size * 0.42f).sp)
    }
}

private fun ago(iso: String): String {
    val at = runCatching { java.time.Instant.parse(iso).toEpochMilli() }.getOrNull() ?: return ""
    val m = (System.currentTimeMillis() - at) / 60_000
    return when {
        m < 2 -> "сейчас"
        m < 60 -> "$m мин назад"
        m < 60 * 24 -> "${m / 60} ч назад"
        else -> "${m / 60 / 24} дн назад"
    }
}

@Composable
private fun AccountHeader(name: String, username: String?, onProfile: () -> Unit) {
    Box(Modifier.fillMaxWidth().panel(RoundedCornerShape(26.dp), NyaoColors.Tonal)) {
        Canvas(Modifier.matchParentSize()) {
            val w = size.width / 900f
            val h = size.height / 180f
            repeat(25) { i ->
                val path = Path().apply {
                    moveTo(240*w, (125+2*i)*h)
                    cubicTo(420*w, (-70+5*i)*h, 540*w, (300-5*i)*h, 680*w, (90+1.6f*i)*h)
                    cubicTo(820*w, (-120+8.2f*i)*h, 850*w, (-75+5*i)*h, 990*w, (90+2*i)*h)
                }
                val color = when {
                    i < 8 -> Color(0xFFFFD66C)
                    i < 17 -> Color(0xFFD8B8FF)
                    else -> Color(0xFFFA7988)
                }
                drawPath(path, color, alpha = if (i % 8 == 0) .5f else .15f, style = Stroke(1.dp.toPx()))
            }
            drawRect(Brush.horizontalGradient(listOf(NyaoColors.Tonal, NyaoColors.Tonal.copy(alpha = 0.2f))))
        }
        Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                NyaoAvatar(size = 64)
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(name, style = MaterialTheme.typography.titleLarge, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    if (!username.isNullOrBlank()) Text("@$username", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Text("●  Синхронизация включена", style = MaterialTheme.typography.bodySmall, color = ConnectedColor)
                }
            }
            AppOutlinedButton(onClick = onProfile, modifier = Modifier.fillMaxWidth()) {
                Icon(NyaoIcons.Person, null, Modifier.size(18.dp))
                Text("Мой профиль", Modifier.padding(start = 8.dp))
            }
        }
    }
}

private val ConnectedColor = Color(0xFF9EE4BA)

@Composable
private fun AccountRow(
    title: String, subtitle: String, symbol: @Composable () -> Unit,
    tint: Color = MaterialTheme.colorScheme.onSurfaceVariant,
    tile: Color = NyaoColors.S2, tag: String? = null, onClick: () -> Unit,
) {
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 14.dp, vertical = 15.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(40.dp).clip(RoundedCornerShape(13.dp)).background(tile), contentAlignment = Alignment.Center) { symbol() }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(title, style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text(subtitle, style = MaterialTheme.typography.bodySmall, color = tint)
        }
        if (tag != null) Text(tag, Modifier.background(NyaoColors.Tonal, CircleShape).padding(horizontal = 8.dp, vertical = 4.dp),
            style = MaterialTheme.typography.labelSmall, color = NyaoColors.Lavender)
        Icon(NyaoIcons.ChevronRight, null, Modifier.size(20.dp), tint = NyaoColors.Muted)
    }
}

@Composable
private fun AccountGroup(title: String, content: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(title, Modifier.padding(start = 3.dp), style = MaterialTheme.typography.titleMedium)
        Column(Modifier.fillMaxWidth().panel(RoundedCornerShape(22.dp), MaterialTheme.colorScheme.surfaceContainer, NyaoColors.S2)) { content() }
    }
}

private enum class AccountAction { Telegram, Google, Device, Logout, Legacy }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NyaoAccountCard(model: AppModel) {
    val context = LocalContext.current
    val currentUser by Repo.cloud.user.collectAsState()
    val user = currentUser
    if (user == null) {
        Column(Modifier.fillMaxWidth().background(NyaoColors.Tonal, RoundedCornerShape(26.dp)).padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)) {
            NyaoAvatar()
            Text("Вся музыка с тобой", style = MaterialTheme.typography.titleLarge)
            if (model.cloudLogging) {
                Text("Подтверди вход в браузере и возвращайся сюда")
                AppOutlinedButton(onClick = model::cancelCloudLogin) { Text("Отмена") }
            } else {
                Text("Войди, чтобы синхронизировать историю, миксы и настройки волны на всех устройствах.")
                AppButton(onClick = model::openCloudSignIn) { Text("Войти в Nyao") }
            }
        }
        return
    }
    val scope = rememberCoroutineScope()
    var info by remember { mutableStateOf<AccountInfo?>(null) }
    var refresh by remember { mutableStateOf(0) }
    var failed by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var expanded by remember { mutableStateOf(false) }
    var sheet by remember { mutableStateOf<AccountAction?>(null) }
    var selected by remember { mutableStateOf<CloudDevice?>(null) }
    LaunchedEffect(refresh, model.googleChanged) {
        failed = false
        try { info = Repo.cloud.accountInfo() }
        catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (_: Exception) { failed = true }
    }
    fun update(block: suspend () -> Unit) {
        if (busy) return
        busy = true
        scope.launch {
            try { block(); sheet = null; refresh++ }
            catch (e: kotlinx.coroutines.CancellationException) { throw e }
            catch (e: Exception) { sheet = null; model.message(e.message ?: "Не удалось выполнить действие") }
            finally { busy = false }
        }
    }
    val google = info?.googleLinked
    val devices = info?.devices.orEmpty().sortedByDescending { it.current }
    val accent = NyaoColors.Lavender
    Column(verticalArrangement = Arrangement.spacedBy(20.dp)) {
        AccountHeader(user.name, user.username) { model.go(Route.UserPage("")) }
        AccountGroup("Способы входа") {
            AccountRow("Telegram", "✓ Подключён", { Image(painterResource(R.drawable.account_telegram), null) },
                ConnectedColor, Color(0xFF239FDF), "Основной") { sheet = AccountAction.Telegram }
            if (google != null) {
                HorizontalDivider(Modifier.padding(start = 66.dp, end = 16.dp), color = NyaoColors.S2)
                AccountRow("Google", when {
                    model.cloudLogging -> "Жду подтверждения…"
                    google -> "✓ Подключён"
                    else -> "Не подключён"
                }, { Image(painterResource(R.drawable.account_google), null) },
                    if (google) ConnectedColor else NyaoColors.Muted, Color.White,
                    if (model.cloudLogging) "Отмена" else if (!google) "Привязать" else null) {
                    if (model.cloudLogging) model.cancelCloudLogin() else sheet = AccountAction.Google
                }
            }
        }
        AccountGroup("Подключение") {
            AccountRow("Подключить по коду", "Nyao Legacy на Android 4", { Icon(NyaoIcons.Code, null) }) { sheet = AccountAction.Legacy }
        }
        AccountGroup(if (info == null) "Устройства и сеансы" else "Устройства и сеансы · ${devices.size}") {
            if (failed) TextButton(onClick = { refresh++ }, modifier = Modifier.fillMaxWidth()) { Text("Не удалось обновить. Повторить") }
            else if (info == null) CircularProgressIndicator(Modifier.padding(16.dp).size(24.dp))
            devices.take(if (expanded) devices.size else 3).forEachIndexed { index, d ->
                if (index > 0) HorizontalDivider(Modifier.padding(start = 66.dp, end = 16.dp), color = NyaoColors.S2)
                AccountRow(d.device.ifBlank { "Устройство" }, deviceSubtitle(d), {
                    Icon(if (d.platform == "android") NyaoIcons.PhoneAndroid else NyaoIcons.Computer, null,
                        tint = if (d.current) accent else NyaoColors.Muted)
                }, if (d.current) accent else NyaoColors.Muted, if (d.current) NyaoColors.Tonal else NyaoColors.S2) {
                    selected = d
                    sheet = AccountAction.Device
                }
            }
            if (devices.size > 3) TextButton(onClick = { expanded = !expanded }, modifier = Modifier.fillMaxWidth()) {
                Text(if (expanded) "Свернуть ↑" else "Все устройства (${devices.size}) ↓")
            }
        }
        Text("Данные входа в музыкальные сервисы остаются на твоих устройствах.",
            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        TextButton(onClick = { sheet = AccountAction.Logout }) {
            Icon(NyaoIcons.Logout, null, tint = Color(0xFFFF999C))
            Text("Выйти из аккаунта", Modifier.padding(start = 8.dp), color = Color(0xFFFF999C))
        }
    }
    val action = sheet ?: return
    if (action == AccountAction.Legacy) {
        LegacyPairDialog { sheet = null; refresh++ }
        return
    }
    val device = selected
    ModalBottomSheet(onDismissRequest = { if (!busy) sheet = null }) {
        Column(Modifier.fillMaxWidth().padding(start = 22.dp, end = 22.dp, bottom = 22.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)) {
            when (action) {
                AccountAction.Telegram -> {
                    Text("Telegram", style = MaterialTheme.typography.titleLarge)
                    Text("Основной способ входа в Nyao. Он останется доступен, даже если ты отвяжешь Google.")
                }
                AccountAction.Google -> if (google != null) {
                    Text(if (google) "Google подключён" else "Подключить Google?", style = MaterialTheme.typography.titleLarge)
                    Text(if (google) "Если отвязать Google, вход через Telegram останется доступен." else "Через Google можно будет войти в этот же профиль Nyao.")
                    AppOutlinedButton(enabled = !busy, modifier = Modifier.fillMaxWidth(), onClick = {
                        if (google) update {
                            Repo.cloud.unlinkGoogle()
                            info = info?.copy(googleLinked = false)
                        } else {
                            sheet = null
                            model.cloudGoogle(context, true)
                        }
                    }) { Text(if (google) "Отвязать Google" else "Привязать Google") }
                }
                AccountAction.Device -> if (device != null) {
                    Text(device.device.ifBlank { "Устройство" }, style = MaterialTheme.typography.titleLarge)
                    Text(deviceSubtitle(device))
                    if (!device.current) AppOutlinedButton(enabled = !busy, modifier = Modifier.fillMaxWidth(), onClick = {
                        update {
                            Repo.cloud.removeDevice(device.id)
                            info = info?.copy(devices = devices.filterNot { it.id == device.id })
                        }
                    }) { Text("Завершить сеанс", color = Color(0xFFFF999C)) }
                }
                AccountAction.Logout -> {
                    Text("Выйти из Nyao?", style = MaterialTheme.typography.titleLarge)
                    Text("Синхронизация на этом устройстве приостановится.")
                    AppOutlinedButton(modifier = Modifier.fillMaxWidth(), onClick = { sheet = null; model.cloudLogout() }) {
                        Text("Выйти", color = Color(0xFFFF999C))
                    }
                }
                AccountAction.Legacy -> Unit
            }
            TextButton(enabled = !busy, modifier = Modifier.fillMaxWidth(), onClick = { sheet = null }) { Text("Закрыть") }
        }
    }
}

private fun deviceSubtitle(device: CloudDevice): String {
    val os = when (device.platform) {
        "win32" -> "Windows"
        "darwin" -> "macOS"
        "android" -> "Android"
        "linux" -> "Linux"
        else -> ""
    }
    return listOf(os, if (device.current) "Это устройство" else ago(device.lastSeen)).filter { it.isNotBlank() }.joinToString(" · ")
}

/** Карточка на главной: «Продолжить с ПК» */
@Composable
fun ContinueCard(model: AppModel, r: RemoteNow, modifier: Modifier = Modifier) {
    val visible = remember { mutableStateOf(false) }
    LaunchedEffect(r.deviceId) { visible.value = true }
    AnimatedVisibility(visible.value, enter = fadeIn() + expandVertically(), modifier = modifier) {
        Row(
            Modifier.fillMaxWidth().bouncy().clip(RoundedCornerShape(28.dp)).rim(RoundedCornerShape(28.dp))
                .background(Brush.horizontalGradient(listOf(NyaoColors.Hero, NyaoColors.S1)))
                .clickable { model.resume(r) }
                .padding(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Cover(r.track.cover, Modifier.size(60.dp), RoundedCornerShape(18.dp))
            Column(Modifier.weight(1f).padding(horizontal = 14.dp)) {
                val pos = if (r.playing) r.positionSec + (System.currentTimeMillis() - r.updatedAt) / 1000.0 else r.positionSec
                Text("Продолжить с «${r.device}»", style = MaterialTheme.typography.labelMedium, color = NyaoColors.Lavender, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(r.track.title, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text("${r.track.artist} · ${formatTime(minOf(pos.toInt(), if (r.track.duration > 0) r.track.duration else pos.toInt()))}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Box(Modifier.size(48.dp).panel(CircleShape, NyaoColors.Lavender), contentAlignment = Alignment.Center) {
                Icon(NyaoIcons.PlayArrow, "Продолжить", tint = NyaoColors.OnLavender)
            }
            AppIconButton(onClick = { model.dismissOther(r) }) { Icon(NyaoIcons.Close, "Скрыть", tint = MaterialTheme.colorScheme.onSurfaceVariant) }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NyaoSignInSheet(model: AppModel) {
    val context = LocalContext.current
    var googleAvailable by remember { mutableStateOf(false) }
    var providerHint by remember { mutableStateOf("Проверяем доступность Google…") }
    LaunchedEffect(Unit) {
        try {
            googleAvailable = Repo.cloud.googleAvailable()
            providerHint = if (googleAvailable) "" else "Вход через Google сейчас недоступен."
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (_: Exception) {
            providerHint = "Не удалось проверить вход через Google. Попробуй открыть окно снова."
        }
    }

    ModalBottomSheet(onDismissRequest = model::closeCloudSignIn) {
        Column(
            Modifier.fillMaxWidth().padding(start = 24.dp, end = 24.dp, bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text("Войти в Nyao", style = MaterialTheme.typography.headlineSmall)
            Text("Google подойдёт, если он уже привязан к твоему аккаунту Nyao.", style = MaterialTheme.typography.bodyMedium)
            AppOutlinedButton(onClick = {
                model.closeCloudSignIn()
                model.cloudLogin(context)
            }, modifier = Modifier.fillMaxWidth()) { Text("Войти через Telegram") }
            AppOutlinedButton(onClick = {
                model.closeCloudSignIn()
                model.cloudGoogle(context, false)
            }, modifier = Modifier.fillMaxWidth(), enabled = googleAvailable) { Text("Войти через Google") }
            if (providerHint.isNotEmpty()) Text(providerHint, style = MaterialTheme.typography.bodySmall)
            TextButton(onClick = model::closeCloudSignIn, modifier = Modifier.align(Alignment.End)) { Text("Не сейчас") }
        }
    }
}
