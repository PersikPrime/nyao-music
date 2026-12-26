package org.nyao.music.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import org.nyao.music.data.Repo
import org.nyao.music.data.Track
import org.nyao.music.playback.Friends
import org.nyao.music.playback.PlayerConnection
import org.nyao.music.ui.theme.NyaoColors
import org.nyao.music.ui.theme.coverShape

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun TrackActionsSheet(
    track: Track,
    liked: Boolean,
    onPlayNext: () -> Unit,
    onLike: (Boolean) -> Unit,
    onArtist: (() -> Unit)?,
    onAlbum: (() -> Unit)?,
    onDismiss: () -> Unit,
) {
    // В Glass поверхности полупрозрачные. Подложка не даёт списку просвечивать.
    val surface = NyaoColors.S1.compositeOver(NyaoColors.Bg)
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = surface,
        contentColor = NyaoColors.Text,
        scrimColor = Color.Black.copy(alpha = 0.62f),
        shape = RoundedCornerShape(topStart = 32.dp, topEnd = 32.dp),
    ) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState())
                .padding(start = 16.dp, end = 16.dp, bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Row(
                Modifier.fillMaxWidth().padding(start = 4.dp, bottom = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Cover(track.cover, Modifier.size(56.dp), coverShape(16.dp))
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text(track.title, style = MaterialTheme.typography.titleMedium,
                        maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Text(track.artist, style = MaterialTheme.typography.bodyMedium, color = NyaoColors.Muted,
                        maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                IconButton(onClick = onDismiss) { Icon(NyaoIcons.Close, "Закрыть") }
            }
            ActionGroup {
                TrackAction(NyaoIcons.SkipNext, "Играть следующим") { onDismiss(); onPlayNext() }
                TrackAction(NyaoIcons.QueueMusic, "В конец очереди") { onDismiss(); PlayerConnection.addToQueue(track) }
                TrackAction(NyaoIcons.Radio, "Радио по треку") { onDismiss(); PlayerConnection.startRadio(track) }
            }
            ActionGroup {
                if (onArtist != null) TrackAction(NyaoIcons.Person, "Исполнитель") { onDismiss(); onArtist() }
                if (onAlbum != null) TrackAction(NyaoIcons.Album, "Альбом") { onDismiss(); onAlbum() }
                if (Repo.cloud.loggedIn) TrackAction(NyaoIcons.Send, "Отправить другу") {
                    onDismiss()
                    Friends.shareRequest.value = track
                }
                TrackAction(
                    if (liked) NyaoIcons.Favorite else NyaoIcons.FavoriteBorder,
                    if (liked) "Убрать из «Мне нравится»" else "Мне нравится",
                ) { onDismiss(); onLike(!liked) }
            }
        }
    }
}

@Composable
private fun ActionGroup(content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(22.dp)).background(NyaoColors.S3), content = content)
}

@Composable
private fun TrackAction(icon: ImageVector, label: String, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 52.dp).clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 18.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Icon(icon, null, tint = NyaoColors.Lavender)
        Text(label, style = MaterialTheme.typography.titleSmall)
    }
}
