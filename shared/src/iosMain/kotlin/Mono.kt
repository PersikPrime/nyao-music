package org.nyao.music.ui.screens

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.viewinterop.UIKitView
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.ComposeUIViewController
import kotlinx.coroutines.delay
import org.jetbrains.compose.resources.Font
import org.nyao.mono.resources.*
import platform.UIKit.UIView
import platform.UIKit.UIViewController

private val muted = Color(0xFF9A9AA2)
private val surface = Color(0xFF1A1A1C)
private val bg = Color(0xFF0B0B0C)
private val text = Color(0xFFF2F2F3)

@Composable
private fun Mono(accent: String, content: @Composable () -> Unit) {
    val primary = Color(0xFF000000L or (accent.removePrefix("#").toLongOrNull(16) ?: 0xCBB8FFL))
    val body = FontFamily(Font(Res.font.onest))
    val display = FontFamily(Font(Res.font.unbounded))
    fun style(size: Int, weight: Int = 400, line: Float = 1.4f) = TextStyle(
        fontFamily = body, fontWeight = FontWeight(weight), fontSize = size.sp, lineHeight = (size * line).sp)
    MaterialTheme(
        colorScheme = darkColorScheme(primary = primary, onPrimary = Color(0xFF21005D),
            background = bg, surface = bg, surfaceContainer = surface, onSurface = text,
            onBackground = text, onSurfaceVariant = muted, outline = Color(0xFF6E6E76)),
        typography = Typography(headlineSmall = TextStyle(fontFamily = display, fontSize = 20.sp,
            fontWeight = FontWeight.Bold, lineHeight = 21.sp, letterSpacing = (-0.4).sp),
            titleMedium = style(16, 700, 1.3f), titleSmall = style(14, 700, 1.3f),
            bodyLarge = style(16), bodyMedium = style(14), bodySmall = style(12), labelLarge = style(14, 700, 1.2f))
    ) { Surface(Modifier.fillMaxSize(), color = bg, content = content) }
}

class MonoHost {
    fun login(accent: String, available: Boolean, hint: String, action: (String) -> Unit): UIViewController =
        ComposeUIViewController {
            Mono(accent) {
                Column(Modifier.verticalScroll(rememberScrollState()).padding(top = 24.dp)) {
                    MonoSignIn(available, hint, { action("telegram") }, { action("google") }, { action("close") })
                }
            }
        }
}

class ProfileEditor(val initialNick: String, val initialBio: String, val nickSet: Boolean,
    visibility: String, showNow: Boolean, showStats: Boolean, allowDuo: Boolean, invisible: Boolean) {
    private var nick by mutableStateOf(initialNick)
    private var bio by mutableStateOf(initialBio)
    private var error by mutableStateOf<String?>(null)
    private var saving by mutableStateOf(false)
    private var savedNick by mutableStateOf(initialNick)
    private var savedBio by mutableStateOf(initialBio)
    private var confirmed by mutableStateOf(nickSet)
    private var access by mutableStateOf(visibility)
    private val switches = mutableStateMapOf("showNow" to showNow, "showStats" to showStats,
        "allowDuo" to allowDuo, "invisible" to invisible)

    fun checked(value: String, message: String?) { if (value == nick) error = message }
    fun complete(key: String, value: String, detail: String, success: Boolean) {
        if (success) when (key) {
            "profile" -> { savedNick = value; savedBio = detail; confirmed = true }
            "visibility" -> access = value
            else -> switches[key] = value.toBoolean()
        }
        saving = false
    }

    fun screen(accent: String, name: String, avatar: () -> UIView,
               event: (String, String, String) -> Unit): UIViewController = ComposeUIViewController {
        Mono(accent) {
            LaunchedEffect(nick) {
                error = null
                if (!nick.equals(savedNick, ignoreCase = true)) {
                    delay(400)
                    event("check", nick, "")
                }
            }
            fun save(key: String, value: String, detail: String = "") {
                if (!saving) {
                    saving = true
                    event(key, value, detail)
                }
            }
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(20.dp)) {
                Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(28.dp)).background(surface).padding(20.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                        UIKitView(factory = avatar, modifier = Modifier.size(64.dp).clip(CircleShape))
                        Column(Modifier.weight(1f)) {
                            Text(name, style = MaterialTheme.typography.titleMedium)
                            Text("Фото и имя — из Telegram", style = MaterialTheme.typography.bodySmall, color = muted)
                        }
                    }
                    MonoFields(nick, bio, error, !saving && error == null && (nick != savedNick || bio != savedBio || !confirmed),
                        { nick = it }, { bio = it }, { save("profile", nick, bio) }) {
                        if (confirmed) OutlinedButton(onClick = { event("share", savedNick, "") }) { Text("Поделиться") }
                    }
                }
                MonoPrivacy(access, switches.getValue("showNow"), switches.getValue("showStats"),
                    switches.getValue("allowDuo"), switches.getValue("invisible"), muted,
                    chip = { id, label, selected ->
                        val colors = MaterialTheme.colorScheme
                        Box(Modifier.height(36.dp).clip(RoundedCornerShape(18.dp))
                            .background(if (selected) colors.primary else surface)
                            .clickable { save("visibility", id) }.padding(horizontal = 16.dp),
                            contentAlignment = Alignment.Center) {
                            Text(label, style = MaterialTheme.typography.labelLarge,
                                color = if (selected) colors.onPrimary else muted, maxLines = 1)
                        }
                    }, toggle = { key, value -> save(key, value.toString()) })
            }
        }
    }
}
