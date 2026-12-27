package org.nyao.music.playback

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.nyao.music.data.StreamPolicy
import org.nyao.music.data.Track
import org.nyao.music.playback.PlaybackPerformance.Sample

class PlaybackCheckTest {
    private fun track(source: String, id: Int) = Track("$source:$id", source, "$id", "private title", "private artist")

    @Test fun smallPoolsCycleAndInterleaveOnlySelectedSources() {
        val tracks = sequenceOf(track("ya", 1), track("sc", 2), track("sc", 2), track("sc", 3),
            track("sc", 4).copy(available = false), track("sp", 5), track("live", 6), track("yt", 7).copy(id = "sp:7"))
        val pools = CheckPlan.pools(tracks)
        assertEquals(setOf("ya", "sc", "sp"), pools.keys)
        val plan = CheckPlan.build(pools, setOf("sc", "sp", "vk"), 5)
        assertEquals(listOf(2, 5, 3, 5, 2, 5, 3, 5, 2, 5), plan.map { it.srcId.toInt() })
        assertTrue(CheckPlan.build(pools, emptySet(), 5).isEmpty())
    }

    @Test fun queueHasPriorityAndLibraryIsBounded() {
        val queue = sequenceOf(track("sc", 200))
        val pools = CheckPlan.pools(queue + (1..500).asSequence().map { track("sc", it) })
        assertEquals(15, pools.getValue("sc").size)
        assertEquals("sc:200", pools.getValue("sc").first().id)
        assertTrue(runCatching { CheckPlan.build(pools, setOf("sc"), 1000) }.isFailure)
    }

    @Test fun optInOnlyOnMeteredAndNoLookAheadWhenSaving() {
        assertFalse(StreamPolicy.saving(false, true))
        assertFalse(StreamPolicy.saving(true, false))
        assertFalse(StreamPolicy.saving(false, false))
        assertTrue(StreamPolicy.saving(true, true))
        assertEquals(0, StreamPolicy.lookAhead(true, false, true))
        assertEquals(1, StreamPolicy.lookAhead(true, true, false))
        assertEquals(1, StreamPolicy.lookAhead(false, false, false))
        assertEquals(3, StreamPolicy.lookAhead(true, false, false))
    }

    @Test fun shortLivedSignedLinksKeepASafetyMargin() {
        val now = 1_800_000_000_000L
        fun ttl(query: String) = StreamPolicy.lifetimeMs("https://example.test/m.m3u8?$query", now)
        assertEquals(300_000L, ttl("a=1"))
        assertEquals(300_000L, ttl("expires=1900000000"))
        assertEquals(0L, ttl("exp=1799999999"))
        assertEquals(0L, ttl("exp=1800000015"))
        assertEquals(12_000L, ttl("Expires=1800000027&exp=1800000045000"))
        assertEquals(30_000L, ttl("exp=1800000045000"))
        assertEquals(0L, StreamPolicy.lifetimeMs("invalid", now))
    }

    @Test fun checksAndManualResultsStaySeparateAndExportOnlyTimings() {
        val rows = listOf(
            Sample("sc", true, 318, 501, true, 12, true, linkAgeMs = 3289),
            Sample("sc", true, null, 15000, false, automatic = true, timeout = true),
            Sample("sc", true, null, 1010, true),
            Sample("ya", true, null, 317, true),
            Sample("sp", false, null, 900, true, 314),
        )
        val json = JSONObject(PlaybackPerformance.json(rows))
        val summary = json.getJSONArray("summary")
        assertEquals(4, summary.length())
        val check = summary.getJSONObject(0)
        assertEquals(1, check.getInt("count"))
        assertEquals(1, check.getInt("failures"))
        assertEquals(100, check.getInt("within"))
        assertEquals(501, check.getInt("max"))
        assertEquals(0, summary.getJSONObject(1).getInt("within"))
        assertFalse(summary.getJSONObject(2).has("limit"))
        assertFalse(summary.getJSONObject(3).has("limit"))
        val samples = json.getJSONArray("samples")
        assertEquals("check", samples.getJSONObject(0).getString("origin"))
        assertEquals("hit", samples.getJSONObject(0).getJSONObject("network").getString("cache"))
        assertEquals(3289, samples.getJSONObject(0).getJSONObject("network").getInt("linkAge"))
        assertEquals("timeout", samples.getJSONObject(1).getString("result"))
        assertEquals("input", samples.getJSONObject(2).getString("origin"))
        assertEquals("sdk", samples.getJSONObject(4).getString("result"))
        assertEquals(setOf("source", "warm", "origin", "ms", "result", "stages", "network"),
            samples.getJSONObject(0).keys().asSequence().toSet())
    }

    @Test fun keepsOnlyLastTwoHundredAndClearDoesNotSimulateAColdPlayer() {
        PlaybackPerformance.clear()
        repeat(210) { PlaybackPerformance.add(Sample("vk", true, null, it.toLong(), true)) }
        assertEquals(200, PlaybackPerformance.samples.value.size)
        assertEquals(10L, PlaybackPerformance.samples.value.first().ms)
        PlaybackPerformance.clear()
        assertTrue(PlaybackPerformance.samples.value.isEmpty())
        assertTrue(PlaybackPerformance.warm("vk"))
    }

    @Test fun ignoresStaleRequestsAndCancelledAttempts() {
        PlaybackPerformance.clear()
        var clock = 5000L
        val check = StartRecorder(true) { clock }
        val manual = StartRecorder(false) { clock }
        check.begin("sc:123")
        manual.begin("ya:1")
        manual.transition("ya:2", true)
        manual.playing("ya:1")
        check.network("sc:123", 4900, 100)
        check.network("sc:123", 5001, 10, 800)
        check.playing("sc:999")
        clock += 450
        check.ready("sc:123")
        clock += 25
        check.playing("sc:123")
        check.playing("sc:123")
        check.begin("sc:234")
        check.cancel()
        check.finish("sc:234", false)
        val row = PlaybackPerformance.samples.value.single()
        assertTrue(row.automatic)
        assertEquals(475L, row.ms)
        assertEquals(450L, row.readyMs)
        assertEquals(10L, row.networkMs)
        assertEquals(800L, row.linkAgeMs)
        assertFalse(PlaybackPerformance.json(listOf(row)).contains("sc:123"))
        PlaybackPerformance.clear()
    }
}
