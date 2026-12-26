package org.nyao.music.ui.screens

import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import org.nyao.music.ui.LibraryState
import org.nyao.music.ui.components.ConnectedGroup
import org.nyao.music.ui.theme.Look
import org.nyao.music.ui.theme.NyaoColors

private val sections = listOf("Мне нравится", "Плейлисты", "Исполнители")

@Composable
internal fun LibraryPager(
    state: LibraryState,
    search: @Composable () -> Unit,
    content: @Composable (Int) -> Unit,
) {
    val pager = rememberPagerState(initialPage = state.tab) { sections.size }
    val scope = rememberCoroutineScope()
    val focus = LocalFocusManager.current
    LaunchedEffect(pager.settledPage) {
        if (state.tab != pager.settledPage) focus.clearFocus()
        state.tab = pager.settledPage
    }
    val mono = Look.current.mono
    BoxWithConstraints(Modifier.fillMaxSize().statusBarsPadding()) {
        val compact = maxHeight < 420.dp
        Column(Modifier.fillMaxSize()) {
            Row(
                Modifier.fillMaxWidth().padding(start = 20.dp, end = 12.dp, top = if (compact) 0.dp else 12.dp,
                    bottom = if (compact) 2.dp else 12.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                val style = when {
                    compact -> MaterialTheme.typography.headlineSmall
                    mono -> MaterialTheme.typography.displaySmall
                    else -> MaterialTheme.typography.displayMedium
                }
                BasicText("Медиатека", modifier = Modifier.weight(1f), style = style.copy(color = NyaoColors.Text),
                    maxLines = 1, overflow = TextOverflow.Clip,
                    autoSize = TextAutoSize.StepBased(minFontSize = 14.sp, maxFontSize = style.fontSize))
                search()
            }
            ConnectedGroup(
                sections, pager.currentPage, { page ->
                    focus.clearFocus()
                    scope.launch { pager.animateScrollToPage(page, animationSpec = tween(if (mono) 250 else 280)) }
                },
                Modifier.padding(horizontal = 16.dp).padding(bottom = if (compact) 6.dp else 14.dp),
                height = 48.dp,
                position = { pager.currentPage + pager.currentPageOffsetFraction },
            )
            HorizontalPager(state = pager, modifier = Modifier.weight(1f).fillMaxWidth()) { page ->
                content(page)
            }
        }
    }
}
