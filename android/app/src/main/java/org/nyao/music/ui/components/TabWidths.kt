package org.nyao.music.ui.components

/** Pixel widths never depend on selection. When text cannot fit, keep its full
 * width and let the strip scroll instead of clipping the last tab. */
internal fun tabWidths(available: Int, minimum: List<Int>): List<Int> {
    val extra = (available - minimum.sum()).coerceAtLeast(0)
    return minimum.mapIndexed { i, width ->
        width + extra / minimum.size + if (i < extra % minimum.size) 1 else 0
    }
}
