package com.quoterbackflip.nighttv.live

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ShortsPolicyTest {
    @Test fun onlySecondVideoOfTopic() {
        assertFalse(ShortsPolicy.shouldClip(1, "Geschichte", 0, 6, emptySet(), emptySet(), true))
        assertTrue(ShortsPolicy.shouldClip(2, "Geschichte", 0, 6, emptySet(), emptySet(), true))
        assertFalse(ShortsPolicy.shouldClip(3, "Geschichte", 0, 6, emptySet(), emptySet(), true))
    }

    @Test fun stopsAtLimitAndOncePerTopic() {
        assertFalse(ShortsPolicy.shouldClip(2, "Technik", 6, 6, emptySet(), emptySet(), true))
        assertFalse(ShortsPolicy.shouldClip(2, "Technik", 1, 6, setOf("technik"), emptySet(), true))
    }

    @Test fun lastNightTopicsOnlyGetTheLastSlots() {
        assertFalse(ShortsPolicy.shouldClip(2, "Technik", 2, 6, emptySet(), setOf("technik"), true))
        assertTrue(ShortsPolicy.shouldClip(2, "Technik", 4, 6, emptySet(), setOf("technik"), true))
    }

    @Test fun licenseWithoutDerivativesIsSkipped() {
        assertFalse(ShortsPolicy.licenseAllowsEdit(false, "CC-BY-ND-4.0", ""))
        assertFalse(ShortsPolicy.licenseAllowsEdit(true, "", ""))
        assertTrue(ShortsPolicy.licenseAllowsEdit(false, "CC-BY-SA-4.0", "Creative Commons Attribution-ShareAlike"))
        assertTrue(ShortsPolicy.licenseAllowsEdit(false, "PD", "Public Domain"))
    }

    @Test fun clipEndsWhenCommentDisappears() {
        val (start, end, commentAt) = ShortsPolicy.window(positionAtShowMs = 300_000, showMs = 25_000)
        assertEquals(325_000, end); assertEquals(265_000, start); assertEquals(35_000, commentAt)
        val (s2, e2, c2) = ShortsPolicy.window(positionAtShowMs = 10_000, showMs = 25_000)
        assertEquals(0, s2); assertEquals(35_000, e2); assertEquals(10_000, c2)
    }
}
