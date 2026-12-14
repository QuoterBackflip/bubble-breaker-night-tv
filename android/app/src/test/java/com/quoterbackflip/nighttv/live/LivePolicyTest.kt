package com.quoterbackflip.nighttv.live

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class LivePolicyTest {
    private fun assertRejected(block: () -> Unit) {
        try { block(); fail("Eingabe hätte abgelehnt werden müssen") } catch (_: IllegalArgumentException) { }
    }

    @Test
    fun kickEndpointIsRepairedForOldSavedAddress() {
        val kick = LiveDestinationSettings(LiveDestinationId.KICK, true, "rtmps://abc.global-contribute.live-video.net/", "sk_us-west-2_ABCdef123")
        assertEquals("rtmps://abc.global-contribute.live-video.net:443/app/sk_us-west-2_ABCdef123", kick.endpoint)
    }

    @Test
    fun ingestUrlAcceptsOnlyRtmpWithoutCredentials() {
        assertEquals("rtmp://live.twitch.tv/app", LivePolicy.normalizeIngestUrl(" rtmp://live.twitch.tv/app/ "))
        assertEquals("rtmps://abc.global-contribute.live-video.net:443/app", LivePolicy.normalizeIngestUrl("rtmps://abc.global-contribute.live-video.net/app"))
        // Kick-Dashboard-Varianten: ohne /app, ohne Port, mit Schrägstrich, rtmp statt rtmps
        assertEquals("rtmps://abc.global-contribute.live-video.net:443/app", LivePolicy.normalizeIngestUrl("rtmps://abc.global-contribute.live-video.net/"))
        assertEquals("rtmps://abc.global-contribute.live-video.net:443/app", LivePolicy.normalizeIngestUrl("rtmps://abc.global-contribute.live-video.net:443/app/"))
        assertEquals("rtmps://abc.global-contribute.live-video.net:443/app", LivePolicy.normalizeIngestUrl("rtmp://abc.global-contribute.live-video.net"))
        assertEquals("", LivePolicy.normalizeIngestUrl("  "))
        assertRejected { LivePolicy.normalizeIngestUrl("https://twitch.tv/app") }
        assertRejected { LivePolicy.normalizeIngestUrl("rtmp://user:pw@host/app") }
        assertRejected { LivePolicy.normalizeIngestUrl("rtmp://host/app?x=1") }
    }

    @Test
    fun streamKeysAreValidatedAndMasked() {
        assertEquals("live_123456_abcDEF", LivePolicy.normalizeStreamKey(" live_123456_abcDEF "))
        assertRejected { LivePolicy.normalizeStreamKey("short") }
        assertRejected { LivePolicy.normalizeStreamKey("key with space") }
        assertEquals("••••cDEF", LivePolicy.maskKey("live_123456_abcDEF"))
        assertEquals("connect rtmp://x/app/••••cDEF failed", LivePolicy.redact("connect rtmp://x/app/live_123456_abcDEF failed", listOf("live_123456_abcDEF")))
    }

    @Test
    fun onlyEnabledDestinationsWithUrlAndKeyAreReady() {
        val settings = LiveSettings(destinations = listOf(
            LiveDestinationSettings(LiveDestinationId.TWITCH, enabled = true, streamKey = "live_123456_abc"),
            LiveDestinationSettings(LiveDestinationId.KICK, enabled = true, ingestUrl = "", streamKey = "sk_us-west_abc123")
        ))
        assertEquals(listOf(LiveDestinationId.TWITCH), settings.ready.map { it.id })
        assertEquals("rtmp://live.twitch.tv/app/live_123456_abc", settings.ready.first().endpoint)
        assertFalse(LiveSettings().ready.isNotEmpty())
        assertEquals(LivePolicy.MAX_VIDEO_KBPS, LivePolicy.clampVideoKbps(50_000))
    }

    @Test
    fun lowerThirdMatchesBroadcastCreditLine() {
        assertEquals("Titel: T  ·  Quelle: IA  ·  Lizenz: CC BY 4.0", LivePolicy.lowerThirdText("T", "IA", "", "CC BY 4.0"))
    }

    @Test
    fun liveOrderPlaysEachApprovedClipOnceThenRepeats() {
        val approved = listOf("a", "b", "c")
        var order = emptyList<String>()
        var previous: String? = null
        val played = mutableListOf<String>()
        repeat(4) {
            val (next, rest) = LivePolicy.nextOrder(order, approved, previous, shuffle = false) { 0 }
            played += next!!
            order = rest; previous = next
        }
        assertEquals(listOf("a", "b", "c", "a"), played)
        // Ein von der Sendeliste entfernter Clip wird nicht mehr gesendet.
        val (afterRemoval, _) = LivePolicy.nextOrder(listOf("b", "c"), listOf("a", "c"), "a", shuffle = false) { 0 }
        assertEquals("c", afterRemoval)
        assertNull(LivePolicy.nextOrder(listOf("a"), emptyList(), null, shuffle = false) { 0 }.first)
        // Ein einzelner Clip läuft in Schleife.
        assertEquals("a", LivePolicy.nextOrder(emptyList(), listOf("a"), "a", shuffle = true) { 0 }.first)
        assertTrue(LivePolicy.nextOrder(emptyList(), approved, null, shuffle = true) { it - 1 }.first in approved)
    }
}
