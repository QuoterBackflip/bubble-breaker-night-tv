package com.quoterbackflip.nighttv.live

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class TwitchAuthPolicyTest {
    @Test
    fun clientIdIsValidatedAndTrimmed() {
        assertEquals("abcdefghij0123456789xyz", TwitchAuthPolicy.normalizeClientId("  abcdefghij0123456789xyz "))
        assertEquals("", TwitchAuthPolicy.normalizeClientId("   "))
        try { TwitchAuthPolicy.normalizeClientId("zu-kurz"); fail() } catch (_: IllegalArgumentException) { }
        try { TwitchAuthPolicy.normalizeClientId("abcdefghij0123456789\"; drop"); fail() } catch (_: IllegalArgumentException) { }
    }

    @Test
    fun pollResponsesAreClassified() {
        assertEquals(TwitchPollState.OK, TwitchAuthPolicy.classifyPoll(200, "{\"access_token\":\"a\",\"refresh_token\":\"b\"}"))
        assertEquals(TwitchPollState.PENDING, TwitchAuthPolicy.classifyPoll(400, "{\"status\":400,\"message\":\"authorization_pending\"}"))
        assertEquals(TwitchPollState.SLOW_DOWN, TwitchAuthPolicy.classifyPoll(400, "{\"message\":\"slow_down\"}"))
        assertEquals(TwitchPollState.DENIED, TwitchAuthPolicy.classifyPoll(400, "{\"message\":\"access_denied\"}"))
        assertEquals(TwitchPollState.EXPIRED, TwitchAuthPolicy.classifyPoll(400, "{\"message\":\"Invalid device code\"}"))
        assertEquals(TwitchPollState.ERROR, TwitchAuthPolicy.classifyPoll(500, "Gateway"))
    }

    @Test
    fun formEncodingEscapesValues() {
        assertEquals("a=b+c&scopes=channel%3Aread%3Astream_key", TwitchAuthPolicy.formEncode(mapOf("a" to "b c", "scopes" to TwitchAuthPolicy.SCOPES)))
    }

    @Test
    fun accountIsLinkedOnlyWithTokenAndUser() {
        assertFalse(TwitchAccount(clientId = "x").isLinked)
        assertTrue(TwitchAccount(clientId = "x", refreshToken = "r", userId = "1").isLinked)
    }
}
