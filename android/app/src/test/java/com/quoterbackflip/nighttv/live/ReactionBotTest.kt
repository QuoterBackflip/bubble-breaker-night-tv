package com.quoterbackflip.nighttv.live

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ReactionBotTest {
    private val info = ReactionBot.ClipInfo("Date with Angels 1950 Family Sitcom Christmas Episode", "Internet Archive", "Comedy", 125_000, 1_500_000)

    @Test
    fun promptEnthaeltVideoStelleUndFruehereKommentare() {
        val p = ReactionBot.buildUserPrompt(info, listOf("Erster Kommentar."), hasAudio = true, askChat = false)
        assertTrue(p.contains("Date with Angels"))
        assertTrue(p.contains("Stelle: 2:05 von 25:00"))
        assertTrue(p.contains("- Erster Kommentar."))
        assertTrue(p.contains("Ton an dieser Stelle"))
        assertTrue(p.contains("ohne Frage an den Chat"))
    }

    @Test
    fun promptOhneTonMitChatFrage() {
        val p = ReactionBot.buildUserPrompt(info, emptyList(), hasAudio = false, askChat = true)
        assertTrue(p.contains("Kein Ton beigefügt"))
        assertTrue(p.contains("Frage an den Chat."))
        assertFalse(p.contains("Schon gesagt"))
    }

    @Test
    fun cleanEntferntMarkdownUndAnfuehrungszeichen() {
        assertEquals("Damals war das normal.", ReactionBot.clean("\"**Damals** war\n das normal.\""))
    }

    @Test
    fun cleanKuerztAmSatzende() {
        val long = "Erster Satz ist ziemlich lang und erzählt etwas über die Fünfziger und die Familie. " + "x".repeat(300)
        val out = ReactionBot.clean(long)
        assertTrue(out.length <= ReactionBot.MAX_CHARS + 1)
        assertTrue(out.endsWith("Familie."))
    }
}
