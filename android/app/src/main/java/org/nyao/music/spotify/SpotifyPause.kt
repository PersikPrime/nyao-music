package org.nyao.music.spotify

/** Main-thread SDK events only. An initial paused snapshot has no known start time. */
internal class SpotifyPause {
    private var played = false
    private var since: Long? = null

    fun reset() {
        played = false
        since = null
    }

    fun observe(paused: Boolean, loading: Boolean, at: Long) {
        if (loading) return
        if (!paused) {
            played = true
            since = null
        } else if (played && since == null) {
            since = at
        }
    }

    fun elapsed(at: Long): Long? = since?.let { (at - it).takeIf { ms -> ms >= 0 } }
}
