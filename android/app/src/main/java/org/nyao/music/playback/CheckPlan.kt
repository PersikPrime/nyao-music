package org.nyao.music.playback

import org.nyao.music.data.ALL_SOURCES
import org.nyao.music.data.SOURCE_SP
import org.nyao.music.data.Track

internal object CheckPlan {
    val sources = ALL_SOURCES + SOURCE_SP
    val counts = listOf(5, 10, 15)

    /** Prefer the queue. Cycle short lists without multiplying the entire library. */
    fun pools(tracks: Sequence<Track>): Map<String, List<Track>> {
        val seen = hashSetOf<String>()
        val pools = linkedMapOf<String, MutableList<Track>>()
        for (t in tracks) {
            if (!t.available || t.source !in sources || t.srcId.isBlank() || t.id != "${t.source}:${t.srcId}") continue
            val pool = pools.getOrPut(t.source) { mutableListOf() }
            if (pool.size < counts.last() && seen.add(t.id)) pool.add(t)
        }
        return pools
    }

    fun build(pools: Map<String, List<Track>>, selected: Set<String>, count: Int): List<Track> {
        require(count in counts)
        val active = sources.filter { it in selected }.mapNotNull { pools[it] }.filter { it.isNotEmpty() }
        return buildList {
            repeat(count) { i -> active.forEach { add(it[i % it.size]) } }
        }
    }
}
