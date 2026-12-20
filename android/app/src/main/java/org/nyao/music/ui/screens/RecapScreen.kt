package org.nyao.music.ui.screens

import android.annotation.SuppressLint
import android.util.Base64
import android.webkit.*
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import kotlinx.coroutines.*
import org.json.JSONObject
import org.nyao.music.R
import org.nyao.music.data.Repo
import org.nyao.music.ui.AppModel
import org.nyao.music.ui.theme.Onest
import org.nyao.music.ui.theme.Unbounded

private const val ORIGIN = "https://appassets.androidplatform.net"
private val Ink = Color(0xFF16121D)
private val Lav = Color(0xFFB5A3FF)

@Composable
fun RecapBanner(model: AppModel) {
    Row(
        Modifier.padding(horizontal = 16.dp, vertical = 8.dp).fillMaxWidth()
            .clip(RoundedCornerShape(20.dp)).background(Lav)
            .clickable {
                if (Repo.cloud.loggedIn) model.recapOpen = true else model.openCloudSignIn()
            }.padding(horizontal = 20.dp, vertical = 16.dp),
        horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically
    ) {
        Column(Modifier.weight(1f)) {
            Text("Итоги Nyao 2026", fontFamily = Unbounded, fontWeight = FontWeight.Bold, fontSize = 16.sp, color = Ink)
            Text("Твой отпечаток года", fontFamily = Onest, fontSize = 14.sp, color = Ink)
        }
        Text("→", fontSize = 24.sp, color = Ink)
    }
}

@Composable
fun RecapDialog(onClose: () -> Unit) {
    var payload by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) {
        try {
            val user = Repo.cloud.user.value
            val nick = user?.username?.takeIf { it.isNotBlank() }?.let { "@$it" } ?: user?.name.orEmpty()
            payload = withContext(Dispatchers.IO) {
                JSONObject().put("nick", nick).put("stats", Repo.cloud.stats("year", 2026)).toString()
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            error = "Не получилось собрать итоги. Проверь подключение."
        }
    }
    Dialog(onDismissRequest = onClose, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Box(Modifier.fillMaxSize().background(Ink).safeDrawingPadding(), contentAlignment = Alignment.Center) {
            val json = payload
            if (json != null && error == null && WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
                RecapPage(json, onClose) { error = "Не удалось открыть итоги. Обнови Android System WebView." }
            } else {
                Text(error ?: if (json == null) "Собираем отпечаток…" else "Обнови Android System WebView",
                    color = Color.White, fontFamily = Onest, modifier = Modifier.padding(24.dp))
                Text("✕", color = Color.White, fontSize = 22.sp,
                    modifier = Modifier.align(Alignment.TopEnd).clickable(onClick = onClose).padding(16.dp))
            }
        }
    }
}

// Локальная страница получает только статистику, без токена и доступа к файловой системе.
@SuppressLint("SetJavaScriptEnabled")
@Composable
private fun RecapPage(json: String, onClose: () -> Unit, onError: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var page by remember { mutableStateOf<WebView?>(null) }
    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("image/png")) { uri ->
        if (uri != null) page?.evaluateJavascript("window.posterPNG()") { encoded ->
            scope.launch {
                val ok = withContext(Dispatchers.IO) {
                    runCatching {
                        val bytes = Base64.decode(encoded.trim('"'), Base64.DEFAULT)
                        require(bytes.size > 8 && bytes[0] == 0x89.toByte() && String(bytes, 1, 3) == "PNG")
                        checkNotNull(context.contentResolver.openOutputStream(uri)).use { it.write(bytes) }
                    }.isSuccess
                }
                Toast.makeText(context, if (ok) "Постер сохранён" else "Не удалось сохранить постер", Toast.LENGTH_SHORT).show()
            }
        }
    }
    AndroidView(modifier = Modifier.fillMaxSize(), factory = { ctx ->
        WebView(ctx).apply {
            page = this
            setBackgroundColor(0xff16121d.toInt())
            settings.apply {
                javaScriptEnabled = true
                allowFileAccess = false
                allowContentAccess = false
                textZoom = 100
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            }
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true
                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                    val url = request.url
                    if (url.host != "appassets.androidplatform.net") return null
                    fun asset(type: String, name: String) = WebResourceResponse(type, "utf-8", ctx.assets.open("recap/$name"))
                    val response = when (url.path) {
                        "/index.html" -> asset("text/html", "index.html")
                        "/recap.css" -> asset("text/css", "recap.css")
                        "/recap.js" -> asset("text/javascript", "recap.js")
                        "/mobile.js" -> asset("text/javascript", "mobile.js")
                        "/stats.json" -> WebResourceResponse("application/json", "utf-8", json.byteInputStream())
                        "/onest.ttf" -> WebResourceResponse("font/ttf", null, ctx.resources.openRawResource(R.font.onest))
                        "/unbounded.ttf" -> WebResourceResponse("font/ttf", null, ctx.resources.openRawResource(R.font.unbounded))
                        else -> WebResourceResponse("text/plain", "utf-8", null)
                    }
                    response.responseHeaders = mapOf("Cache-Control" to "no-store")
                    return response
                }
            }
            WebViewCompat.addWebMessageListener(this, "recapHost", setOf(ORIGIN)) { _, message, _, main, _ ->
                if (main) when (message.data) {
                    "close" -> onClose()
                    "error" -> onError()
                    "save" -> save.launch("Nyao-2026.png")
                    else -> Unit
                }
            }
            loadUrl("$ORIGIN/index.html")
        }
    }, onReset = null, onRelease = { page = null; it.destroy() })
}
