package org.nyao.music.playback

import org.junit.Assert.assertTrue
import org.junit.Test
import org.nyao.music.data.SOURCE_SC
import org.nyao.music.data.SOURCE_SP
import org.nyao.music.playback.PlaybackPerformance.Sample

class PlaybackPerformanceTest {
    @Test fun limitsAreInclusiveAndFailuresAreNotFastStarts() {
        val rows = listOf(
            Sample(SOURCE_SP, true, null, 850L, true),
            Sample(SOURCE_SP, true, null, 851L, true),
            Sample(SOURCE_SP, true, null, 50L, false),
            Sample(SOURCE_SC, true, null, 1000L, true),
            Sample(SOURCE_SC, false, null, 2000L, true)
        )
        val report = PlaybackPerformance.report(rows)
        assertTrue(report.contains("850 / 851 / 851 мс"))
        assertTrue(report.contains("ошибок 1"))
        assertTrue(report.contains("Дольше 850 мс · 1"))
        assertTrue(report.contains("Дольше 1000 мс · 0"))
        assertTrue(report.contains("SoundCloud · холодный"))
    }

    @Test fun emptyAndUnsuccessfulSessions() {
        assertTrue(PlaybackPerformance.report(emptyList()).isEmpty())
        val report = PlaybackPerformance.report(listOf(Sample(SOURCE_SC, true, null, 1L, false)))
        assertTrue(report.contains("— / — / —"))
    }
}
