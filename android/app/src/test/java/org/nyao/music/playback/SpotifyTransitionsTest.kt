package org.nyao.music.playback

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.nyao.music.data.Track
import org.nyao.music.playback.PlaybackPerformance.Sample
import org.nyao.music.spotify.SpotifyPause

class SpotifyTransitionsTest {
    @Test fun onlyConfirmedPauseCounts() {
        val clock = SpotifyPause()
        clock.observe(true, false, 1)
        assertNull(clock.elapsed(5))
        clock.observe(false, false, 10)
        clock.observe(true, true, 15)
        assertNull(clock.elapsed(19))
        clock.observe(true, false, 20)
        clock.observe(true, false, 55)
        assertEquals(80L, clock.elapsed(100))
        clock.observe(false, false, 101)
        assertNull(clock.elapsed(102))
        clock.observe(true, false, 120)
        clock.reset()
        clock.observe(true, false, 130)
        assertNull(clock.elapsed(200))
    }

    @Test fun pairedPlanUsesSameSpotifyPoolEvenWhenShort() {
        fun track(s: String, i: Int) = Track("$s:$i", s, "$i", "", "")
        val pools = CheckPlan.pools(sequenceOf(track("ya", 1), track("sc", 2)) +
            (1..3).asSequence().map { track("sp", it) })
        val plan = CheckPlan.compare(pools, pools.keys, 5)
        assertEquals(20, plan.size)
        val pairs = plan.chunked(2)
        assertTrue(pairs.all { it.last().source == "sp" })
        val ids = pairs.groupBy({ it.first().source }, { it.last().id })
        assertEquals(5, ids.getValue("ya").size)
        assertEquals(ids.getValue("ya").sorted(), ids.getValue("sc").sorted())
        assertNotEquals(ids["ya"], ids["sc"])
        assertTrue(CheckPlan.compare(pools, setOf("ya", "sc"), 5).isEmpty())
    }

    @Test fun routesSeparateOriginActionDurationAndWarmth() {
        val a = Sample("sp", true, null, 640, true, automatic = true, previous = "ya",
            action = "play", pauseMs = 4100, sdkMs = 635, listenMs = 4000)
        val rows = listOf(a, a.copy(ms = 890, pauseMs = null), a.copy(ok = false), a.copy(previous = "sc"),
            a.copy(automatic = false, listenMs = null), a.copy(previous = null), a.copy(warm = false),
            a.copy(listenMs = 10000), a.copy(previous = "sp", action = "next"), a.copy(previous = "sp"))
        val json = JSONObject(PlaybackPerformance.json(rows))
        val routes = json.getJSONArray("transitions")
        assertEquals(7, routes.length())
        val first = routes.getJSONObject(0)
        assertEquals(50, first.getInt("within"))
        assertEquals(1, first.getInt("failures"))
        assertEquals(4100, first.getInt("pauseP50"))
        assertEquals(1, first.getInt("pauseCount"))
        assertEquals(635, json.getJSONArray("samples").getJSONObject(0).getJSONObject("stages").getInt("sdk"))
        assertTrue(PlaybackPerformance.report(rows).contains("Яндекс Музыка → Spotify"))
    }
}
