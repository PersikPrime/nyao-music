package org.nyao.music.playback

import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.LoadControl
import org.nyao.music.data.Net
import org.nyao.music.data.Repo
import org.nyao.music.data.StreamPolicy

internal fun savingData() = StreamPolicy.saving(Repo.prefs.settings.value.saveData, Net.metered.value)

/** Keep Media3's normal startup and rebuffer thresholds. Stop reading ahead on metered networks. */
@OptIn(UnstableApi::class)
internal class PlaybackLoadControl : DefaultLoadControl() {
    override fun shouldContinueLoading(parameters: LoadControl.Parameters): Boolean {
        if (savingData() && parameters.bufferedDurationUs >= 12_000_000L * parameters.playbackSpeed.coerceAtLeast(1f)) {
            return false
        }
        return super.shouldContinueLoading(parameters)
    }
}
