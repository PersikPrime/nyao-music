package org.nyao.music.data

import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

internal object StreamPolicy {
    // Limit only speculative work. A requested track is still allowed to play.
    fun saving(enabled: Boolean, metered: Boolean) = enabled && metered

    fun lookAhead(smart: Boolean, shuffle: Boolean, saving: Boolean): Int = when {
        saving -> 0
        smart && !shuffle -> 3
        else -> 1
    }

    /** Convert the server deadline to a duration once. The cache uses elapsedRealtime. */
    fun lifetimeMs(url: String, nowMs: Long): Long {
        val max = 300_000L
        val parsed = url.toHttpUrlOrNull() ?: return 0
        val deadline = parsed.queryParameterNames.asSequence()
            .filter { it.equals("expires", true) || it.equals("exp", true) }
            .flatMap { parsed.queryParameterValues(it).asSequence() }
            .mapNotNull { it?.toLongOrNull() }
            .filter { it >= 0 }
            .map { if (it < 100_000_000_000L) it * 1000 else it }
            .minOrNull() ?: return max
        return (deadline - nowMs - 15_000).coerceIn(0L, max)
    }
}
