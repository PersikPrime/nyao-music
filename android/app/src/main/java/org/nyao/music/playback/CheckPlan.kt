package org.nyao.music.playback

import org.nyao.music.data.ALL_SOURCES
import org.nyao.music.data.SOURCE_SP
import org.nyao.music.data.Track

internal object CheckPlan {
    val sources = ALL_SOURCES + SOURCE_SP
    val counts = listOf(5, 10, 15)

    val durations = listOf(350L, 4000L, 5000L, 10000L)

    fun ordered(tracks: List<Track>, selected: Set<String>) = tracks.filter {
        it.available && it.source in selected && it.source in sources &&
            it.srcId.isNotBlank() && it.id == "${it.source}:${it.srcId}"
    }

    /** Never queue across service boundaries or ambiguous, repeated Spotify IDs. */
    fun spotifyBatch(plan: List<Track>, start: Int): List<String> {
        val batch = mutableListOf<String>()
        for (i in start until minOf(start + 20, plan.size)) {
            val t = plan[i]
            if (t.source != SOURCE_SP || t.srcId in batch) break
            batch += t.srcId
        }
        return batch
    }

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

    /** Same Spotify sample per service, rotated so a pair need not replay the same track twice. */
    fun compare(pools: Map<String, List<Track>>, selected: Set<String>, count: Int): List<Track> {
        require(count in counts)
        val targets = pools[SOURCE_SP].orEmpty().take(count)
        val others = ALL_SOURCES.filter { it in selected }.mapNotNull { pools[it] }.filter { it.isNotEmpty() }
        if (SOURCE_SP !in selected || targets.isEmpty() || others.isEmpty()) return emptyList()
        return buildList {
            repeat(count) { i ->
                others.forEachIndexed { index, pool ->
                    add(pool[i % pool.size])
                    add(targets[((i + index * maxOf(1, targets.size / 2)) % count) % targets.size])
                }
            }
        }
    }

    fun build(pools: Map<String, List<Track>>, selected: Set<String>, count: Int): List<Track> {
        require(count in counts)
        val active = sources.filter { it in selected }.mapNotNull { pools[it] }.filter { it.isNotEmpty() }
        return buildList {
            repeat(count) { i -> active.forEach { add(it[i % it.size]) } }
        }
    }
}
