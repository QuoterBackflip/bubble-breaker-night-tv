package com.quoterbackflip.nighttv.live

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ChatPollTest {
    private fun poll() = ChatPoll(listOf(ChatPoll.Option("a", "A"), ChatPoll.Option("b", "B"), ChatPoll.Option("c", "C")))

    @Test
    fun noVotesMeansNoWinner() {
        assertNull(poll().winner())
    }

    @Test
    fun oneVotePerUserAndChangeable() {
        val p = poll()
        p.handle("twitch:anna", "2")
        p.handle("twitch:anna", "!3")
        p.handle("kick:ben", "#3")
        p.handle("kick:carl", "1")
        assertEquals(listOf(1, 0, 2), p.counts)
        assertEquals("c", p.winner()?.id)
    }

    @Test
    fun invalidTextIsIgnored() {
        val p = poll()
        assertTrue(p.handle("twitch:x", "hallo 2") is ChatPoll.Result.Ignored)
        assertTrue(p.handle("twitch:x", "7") is ChatPoll.Result.Ignored)
        assertEquals(0, p.totalVotes)
    }

    @Test
    fun tieGoesToEarlierOption() {
        val p = poll()
        p.handle("a", "2"); p.handle("b", "1")
        assertEquals("a", p.winner()?.id)
    }

    @Test
    fun skipNeedsTwoDifferentViewersAndFiresOnce() {
        val p = poll()
        val first = p.handle("twitch:anna", "!skip") as ChatPoll.Result.SkipVote
        assertEquals(false, first.reached)
        assertTrue(p.handle("twitch:anna", "!skip") is ChatPoll.Result.Ignored)
        val second = p.handle("kick:ben", "!weiter") as ChatPoll.Result.SkipVote
        assertEquals(true, second.reached)
        assertTrue(p.handle("kick:carl", "!skip") is ChatPoll.Result.Ignored)
    }

    @Test
    fun optionsSkipCurrentAndUnknown() {
        val options = ChatPoll.optionsFrom(listOf("x", "a", "zz", "b", "c", "d"), mapOf("a" to "A", "b" to "B", "c" to "C", "d" to "D", "x" to "X"), currentId = "x")
        assertEquals(listOf("a", "b", "c"), options.map { it.id })
    }

    @Test
    fun twitchLineIsParsed() {
        assertEquals("anna" to "2", ChatBridge.parseTwitch(":anna!anna@anna.tmi.twitch.tv PRIVMSG #kanal :2"))
        assertEquals("ben" to "!skip jetzt", ChatBridge.parseTwitch("@badge-info=;color=#FF0000 :ben!ben@ben.tmi.twitch.tv PRIVMSG #kanal :!skip jetzt"))
        assertNull(ChatBridge.parseTwitch(":tmi.twitch.tv 001 justinfan1 :Welcome"))
    }

    @Test
    fun twitchModsAreRecognized() {
        assertTrue(ChatBridge.twitchIsMod("@badges=moderator/1,subscriber/12;mod=1 :ben!ben@ben.tmi.twitch.tv PRIVMSG #k :!skip"))
        assertTrue(ChatBridge.twitchIsMod("@badges=broadcaster/1;mod=0 :me!me@me.tmi.twitch.tv PRIVMSG #k :!skip"))
        assertFalse(ChatBridge.twitchIsMod("@badges=subscriber/3;mod=0 :x!x@x.tmi.twitch.tv PRIVMSG #k :!skip"))
        assertFalse(ChatBridge.twitchIsMod(":x!x@x.tmi.twitch.tv PRIVMSG #k :!skip"))
    }

    @Test
    fun channelNamesAreNormalized() {
        assertEquals("meinkanal", ChatSettingsStore.normalizeChannel("https://kick.com/MeinKanal"))
        assertEquals("abc_1", ChatSettingsStore.normalizeChannel("#abc_1 "))
    }
}
