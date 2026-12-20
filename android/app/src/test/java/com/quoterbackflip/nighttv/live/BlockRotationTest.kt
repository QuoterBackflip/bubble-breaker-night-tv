package com.quoterbackflip.nighttv.live

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

class BlockRotationTest {
    private val rnd = Random(42)
    private val r: (Int) -> Int = { rnd.nextInt(it) }
    private val ids = listOf("a1", "a2", "a3", "a4", "a5")

    @Test fun blockContinuesWhereItStopped() {
        val a = BlockRotation("Tiere")
        val first = List(2) { BlockRotationPolicy.next(a, ids, emptyMap(), 0, r)!!.id }
        // Block B läuft dazwischen – berührt den Zustand von A nicht.
        BlockRotationPolicy.next(BlockRotation("Technik"), listOf("b1", "b2"), emptyMap(), 0, r)
        val next3 = List(3) { BlockRotationPolicy.next(a, ids, emptyMap(), 0, r)!!.id }
        assertEquals(ids.toSet() - first.toSet(), next3.toSet())
        assertEquals(1, a.cycle)
    }

    @Test fun reshufflesAfterAllPlayedAndLastNotFirst() {
        repeat(20) { seed ->
            val rr = Random(seed)
            val a = BlockRotation("Tiere")
            val firstCycle = List(5) { BlockRotationPolicy.next(a, ids, emptyMap(), 0) { rr.nextInt(it) }!!.id }
            val pick = BlockRotationPolicy.next(a, ids, emptyMap(), 0) { rr.nextInt(it) }!!
            assertEquals(2, a.cycle)
            assertTrue(pick.reshuffled)
            assertNotEquals(firstCycle.last(), pick.id)
        }
    }

    @Test fun newVideoJoinsCurrentCycle() {
        val a = BlockRotation("Tiere")
        val first = List(2) { BlockRotationPolicy.next(a, ids, emptyMap(), 0, r)!!.id }
        val more = ids + "a6"
        val rest = List(4) { BlockRotationPolicy.next(a, more, emptyMap(), 0, r)!!.id }
        assertTrue("a6" in rest)
        assertTrue(rest.none { it in first })
        assertEquals(1, a.cycle)
    }

    @Test fun removedVideosAreSkipped() {
        val a = BlockRotation("Tiere", queue = mutableListOf("x", "a1"), played = mutableListOf())
        assertEquals("a1", BlockRotationPolicy.next(a, listOf("a1"), emptyMap(), 0, r)!!.id)
    }

    @Test fun recentlyPlayedElsewhereIsSkippedIfPossible() {
        val a = BlockRotation("Tiere", queue = mutableListOf("a1", "a2"))
        val now = 10 * BlockRotationPolicy.DAY_MS
        assertEquals("a2", BlockRotationPolicy.next(a, listOf("a1", "a2"), mapOf("a1" to now - 1000), now, r)!!.id)
    }

    @Test fun duplicatesByKeyOrUrl() {
        val c = BlockRotationPolicy.canonicalIds(listOf(
            Triple("1", "archive:film1", "https://x/a.mp4"),
            Triple("2", "archive:film1", "https://y/b.mp4"),
            Triple("3", "commons:z", "https://x/a.mp4?t=1"),
            Triple("4", "commons:q", "https://q.mp4")
        ))
        assertEquals("1", c["2"]); assertEquals("1", c["3"]); assertEquals("4", c["4"])
    }
}
