package org.nyao.music.ui.components

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class TabWidthsTest {
    @Test
    fun distributesLeftoverPixelsWithoutMovingTheRightEdge() {
        assertEquals(listOf(102, 82, 91), tabWidths(275, listOf(100, 80, 90)))
    }

    @Test
    fun narrowStripScrollsInsteadOfShrinkingLabels() {
        val labels = listOf(108, 94, 118)
        assertEquals(labels, tabWidths(280, labels))
        assertEquals(labels, tabWidths(320, labels))
    }

    @Test
    fun waveAndLibraryKeepAllTouchTargetsAcrossWidths() {
        for (minima in listOf(listOf(98, 76, 96), listOf(48, 73, 92, 83))) {
            for (room in 240..960) {
                val widths = tabWidths(room, minima)
                assertEquals(maxOf(room, minima.sum()), widths.sum())
                assertTrue(minima.indices.all { widths[it] >= minima[it] })
            }
        }
    }
}
