package com.quoterbackflip.nighttv.live

import com.quoterbackflip.nighttv.model.MediaItem
import com.quoterbackflip.nighttv.model.ProviderId
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PlayHistoryTest {
    private fun item(provider: ProviderId, license: String, url: String = "") = MediaItem(
        id = "x", externalKey = "x", title = "T", provider = provider, source = "S",
        licenseName = license, licenseUrl = url
    )

    @Test
    fun publicDomainDetection() {
        assertTrue(LicenseFilter.isPublicDomain(item(ProviderId.PRELINGER, "Public domain")))
        assertTrue(LicenseFilter.isPublicDomain(item(ProviderId.INTERNET_ARCHIVE, "", "http://creativecommons.org/publicdomain/mark/1.0/")))
        assertTrue(LicenseFilter.isPublicDomain(item(ProviderId.COMMONS, "CC0 1.0")))
        assertTrue(LicenseFilter.isPublicDomain(item(ProviderId.NASA, "NASA-Material")))
        assertFalse(LicenseFilter.isPublicDomain(item(ProviderId.COMMONS_CC, "CC BY-SA 4.0")))
        assertFalse(LicenseFilter.isPublicDomain(item(ProviderId.INTERNET_ARCHIVE, "Keine maschinenlesbare Freigabe")))
    }

    @Test
    fun formatParseRoundTripAndLookup() {
        val e = PlayEntry(1_766_332_800_000, "Film\tmit Tab", "Prelinger", "Public domain", true, "https://archive.org/details/a", "https://archive.org/download/a/a.mp4", "Twitch+Kick")
        val back = PlayHistory.parse(PlayHistory.format(e))!!
        assertEquals("Film mit Tab", back.title)
        assertEquals(e.startedAtMs, back.startedAtMs)
        assertTrue(back.publicDomain)
        val list = listOf(e.copy(startedAtMs = 1000, title = "A"), e.copy(startedAtMs = 5000, title = "B"))
        assertEquals("A", PlayHistory.findAt(list, 4999)?.title)
        assertEquals("B", PlayHistory.findAt(list, 9000)?.title)
        assertNull(PlayHistory.findAt(list, 10))
    }

    @Test
    fun parsesGermanAndUtcTimes() {
        val now = 1_766_336_400_000L // 2025-12-21 17:00 UTC-ish reference
        val berlin = PlayHistory.parseTime("20.12. 17:00", now)!!
        val utc = PlayHistory.parseTime("20.12. 16:00 UTC", now)!!
        assertEquals(berlin, utc)
        assertNull(PlayHistory.parseTime("quatsch", now))
    }
}
