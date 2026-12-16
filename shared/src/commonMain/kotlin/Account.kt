package org.nyao.music.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp

@Composable
internal fun MonoSignIn(googleAvailable: Boolean, providerHint: String, telegram: () -> Unit, google: () -> Unit, close: () -> Unit) {
        Column(
            Modifier.fillMaxWidth().padding(start = 24.dp, end = 24.dp, bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text("Войти в Nyao", style = MaterialTheme.typography.headlineSmall)
            Text("Google подойдёт, если он уже привязан к твоему аккаунту Nyao.", style = MaterialTheme.typography.bodyMedium)
            OutlinedButton(onClick = {
                telegram()
            }, modifier = Modifier.fillMaxWidth()) { Text("Войти через Telegram") }
            OutlinedButton(onClick = {
                google()
            }, modifier = Modifier.fillMaxWidth(), enabled = googleAvailable) { Text("Войти через Google") }
            if (providerHint.isNotEmpty()) Text(providerHint, style = MaterialTheme.typography.bodySmall)
            TextButton(onClick = close, modifier = Modifier.align(Alignment.End)) { Text("Не сейчас") }
        }
}

@Composable
internal fun MonoFields(nick: String, bio: String, nickError: String?, canSave: Boolean,
    changeNick: (String) -> Unit, changeBio: (String) -> Unit, save: () -> Unit, share: @Composable () -> Unit) {
        OutlinedTextField(
            value = nick, onValueChange = { changeNick(it.take(24).filter { c -> c.isLetterOrDigit() || c == '_' || c == '.' }) },
            label = { Text("Ник") }, prefix = { Text("@") }, singleLine = true, modifier = Modifier.fillMaxWidth(),
            isError = nickError != null, supportingText = { Text(nickError ?: "Латиница, цифры, точка и _ · по нему тебя найдут") },
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false),
            shape = RoundedCornerShape(18.dp),
        )
        OutlinedTextField(
            value = bio, onValueChange = { changeBio(it.take(160)) },
            label = { Text("О себе") }, modifier = Modifier.fillMaxWidth(), maxLines = 3,
            supportingText = { Text("${bio.length}/160") }, shape = RoundedCornerShape(18.dp),
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(
                onClick = { save() },
                enabled = canSave,
            ) { Text("Сохранить") }
            share()
        }
}

@Composable
internal fun MonoPrivacy(visibility: String, showNow: Boolean, showStats: Boolean, allowDuo: Boolean, invisible: Boolean,
    muted: Color, chip: @Composable (String, String, Boolean) -> Unit, toggle: (String, Boolean) -> Unit) {
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(28.dp)).background(MaterialTheme.colorScheme.surfaceContainer).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text("Кто видит профиль", style = MaterialTheme.typography.titleSmall)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("all" to "Все", "friends" to "Друзья", "nobody" to "Никто").forEach { (id, label) ->
                chip(id, label, visibility == id)
            }
        }
        Text(
            when (visibility) {
                "all" -> "Профиль и статистику видят все, кто тебя найдёт. Что ты слушаешь сейчас — только друзья."
                "nobody" -> "Тебя находят только по точному нику, профиль закрыт даже для друзей."
                else -> "Профиль открыт только друзьям. Остальные видят ник и аватар."
            },
            style = MaterialTheme.typography.bodySmall, color = muted,
        )
        PrivacySwitch("Показывать, что слушаю сейчас", "Друзья видят трек в реальном времени", muted, showNow) { toggle("showNow", it) }
        PrivacySwitch("Показывать статистику", "Минуты, любимые исполнители и треки за месяц", muted, showStats) { toggle("showStats", it) }
        PrivacySwitch("Микс на двоих", "Друзья видят совпадение вкусов и могут включить общий микс из твоей истории", muted, allowDuo) { toggle("allowDuo", it) }
        PrivacySwitch("Невидимка", "Пока включено, никто не видит, что ты слушаешь", muted, invisible) { toggle("invisible", it) }
    }
}

@Composable
private fun PrivacySwitch(title: String, hint: String, muted: Color, on: Boolean, onChange: (Boolean) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).padding(end = 12.dp)) {
            Text(title, style = MaterialTheme.typography.bodyLarge)
            Text(hint, style = MaterialTheme.typography.bodySmall, color = muted)
        }
        Switch(checked = on, onCheckedChange = { onChange(it) })
    }
}
