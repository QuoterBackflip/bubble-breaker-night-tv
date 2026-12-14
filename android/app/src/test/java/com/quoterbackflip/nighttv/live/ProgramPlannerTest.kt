package com.quoterbackflip.nighttv.live

import com.quoterbackflip.nighttv.live.ProgramPlanner.Clip
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ProgramPlannerTest {
    private val clips = listOf(
        Clip("a1", "weltraum"), Clip("a2", "Weltraum"), Clip("a3", "Weltraum"), Clip("a4", "Weltraum"),
        Clip("b1", "Tiere"), Clip("c1", ""), Clip("w1", "Dinosaurier", wishBy = "anna")
    )

    @Test
    fun topicsAreNormalized() {
        assertEquals("Weltraum", ProgramPlanner.normalizeTopic("  weltraum "))
        assertEquals("Gemischt", ProgramPlanner.normalizeTopic(""))
        assertTrue(ProgramPlanner.sameTopic("WELTRAUM", "weltraum"))
    }

    @Test
    fun wishComesFirstOnlyOnce() {
        assertEquals("w1", ProgramPlanner.nextWish(clips, emptySet())?.id)
        assertNull(ProgramPlanner.nextWish(clips, setOf("w1")))
    }

    @Test
    fun pickStaysInTopicAndSkipsPlayed() {
        val played = setOf("a1", "a2", "a3")
        assertEquals("a4", ProgramPlanner.pickInTopic(clips, "Weltraum", played, emptyList(), emptyMap()) { 0 }?.id)
        assertNull(ProgramPlanner.pickInTopic(clips, "Weltraum", played + "a4", emptyList(), emptyMap()) { 0 })
        assertEquals(1, ProgramPlanner.remainingInTopic(clips, "weltraum", played))
    }

    @Test
    fun popularClipsWeighMore() {
        // a1 hat 7 Punkte → Gewicht 10, a2 Gewicht 3. Wurf 0..9 trifft a1, 10..12 a2.
        val two = listOf(Clip("a1", "X"), Clip("a2", "X"))
        val scores = mapOf("a1" to 7)
        assertEquals("a1", ProgramPlanner.pickInTopic(two, "X", emptySet(), emptyList(), scores) { 9 }?.id)
        assertEquals("a2", ProgramPlanner.pickInTopic(two, "X", emptySet(), emptyList(), scores) { 10 }?.id)
    }

    @Test
    fun topicOptionsExcludeCurrentAndAreDistinct() {
        val options = ProgramPlanner.topicOptions(clips, "weltraum", emptyMap(), { 0 })
        assertEquals(3, options.size)
        assertTrue(options.none { it.equals("Weltraum", true) })
        assertEquals(options.size, options.map { it.lowercase() }.toSet().size)
    }

    @Test
    fun wishCommandIsParsed() {
        assertEquals("Dinosaurier im Eis", ViewerStore.parseWish("!wunsch dinosaurier im Eis"))
        assertEquals("Mond", ViewerStore.parseWish("!thema Mond!"))
        assertNull(ViewerStore.parseWish("!wunsch x"))
        assertNull(ViewerStore.parseWish("wunsch Mond"))
    }
}
