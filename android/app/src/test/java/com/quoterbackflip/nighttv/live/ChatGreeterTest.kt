package com.quoterbackflip.nighttv.live

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ChatGreeterTest {
    private val min = 60_000L

    @Test
    fun firstNewcomerIsGreetedRightAway() {
        val g = ChatGreeter()
        assertNull(g.due(0))
        assertTrue(g.onChatter("twitch", "Anna"))
        assertEquals("Anna", g.due(1_000))
    }

    @Test
    fun atMostEveryFiveMinutesAndOnlyTheNewest() {
        val g = ChatGreeter()
        g.onChatter("twitch", "Anna"); g.due(0)
        g.onChatter("kick", "Ben"); g.onChatter("kick", "Carla")
        assertNull(g.due(4 * min))
        assertEquals("Carla", g.due(5 * min))
        assertNull(g.due(11 * min))
    }

    @Test
    fun repeatedChattersAndBotsAreNotNew() {
        val g = ChatGreeter(ignoredNames = setOf("MeinKanal"))
        assertTrue(g.onChatter("twitch", "Anna"))
        assertFalse(g.onChatter("twitch", "anna"))
        assertFalse(g.onChatter("twitch", "Nightbot"))
        assertFalse(g.onChatter("kick", "meinkanal"))
        assertTrue(g.onChatter("kick", "Anna"))
    }
}
