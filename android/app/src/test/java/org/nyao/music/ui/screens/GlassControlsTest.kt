package org.nyao.music.ui.screens

import org.junit.Assert.*
import org.junit.Test

class GlassControlsTest {
    @Test fun startStretchAndDetach() {
        val closed = transportLenses(0f, 0f)
        assertEquals(listOf(Lens(0f, 0f, 96f, 72f, 36f)), closed)
        val middle = transportLenses(0.45f, 0f)
        assertTrue(middle.last().h > middle.first().h)
        assertTrue(middle.last().x < (middle.first().w + middle.last().w) / 2)
        val open = transportLenses(1f, 0f)
        assertEquals(18f, open.first().r, 0.001f)
        assertEquals(8f, open.last().x - (open.first().w + open.last().w) / 2, 0.001f)
    }

    @Test fun symmetricAndClearOfSkipButtons() {
        for (width in listOf(48f, 56f, 80f, 96f)) {
            for (frame in 1..120) {
                val (center, left, right) = transportLenses(frame / 120f, 0f, width)
                assertEquals(left, right.copy(x = -right.x))
                assertTrue(right.x + right.w / 2 <= width / 2 + 58f)
                assertTrue(right.h <= 96f)
                assertTrue(center.r <= minOf(center.w, center.h) / 2)
                assertTrue(right.r <= minOf(right.w, right.h) / 2)
            }
        }
    }
}
