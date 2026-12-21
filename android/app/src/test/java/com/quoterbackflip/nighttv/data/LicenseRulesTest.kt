package com.quoterbackflip.nighttv.data

import com.quoterbackflip.nighttv.live.LicenseFilter
import com.quoterbackflip.nighttv.model.DiscoveryHit
import com.quoterbackflip.nighttv.model.LicenseSignalFilter
import com.quoterbackflip.nighttv.model.MediaItem
import com.quoterbackflip.nighttv.model.ProviderId
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LicenseRulesTest {
    private fun cls(name: String, url: String = "", p: ProviderId = ProviderId.INTERNET_ARCHIVE) = LicenseRules.classify(p, name, "", url)

    @Test
    fun recognisesArchivePublicDomainUrls() {
        assertEquals("Public domain", LicenseRules.identify("", "http://creativecommons.org/publicdomain/mark/1.0/"))
        assertEquals("Public domain", LicenseRules.identify("", "http://creativecommons.org/licenses/publicdomain/"))
        assertEquals("CC0 1.0", LicenseRules.identify("", "https://creativecommons.org/publicdomain/zero/1.0/"))
        assertEquals("CC BY 3.0", LicenseRules.identify("", "https://creativecommons.org/licenses/by/3.0/ch/deed.de"))
        assertEquals("CC BY-NC 4.0", LicenseRules.identify("", "https://creativecommons.org/licenses/by-nc-sa/4.0/"))
        assertEquals("", LicenseRules.identify("", ""))
    }

    @Test
    fun classifiesLicenses() {
        assertEquals(LicenseClass.PUBLIC_DOMAIN, cls("Public domain"))
        assertEquals(LicenseClass.PUBLIC_DOMAIN, cls("Public Domain Dedication", p = ProviderId.PEERTUBE))
        assertEquals(LicenseClass.PUBLIC_DOMAIN, cls("Keine maschinenlesbare Freigabe", p = ProviderId.FEDFLIX))
        assertEquals(LicenseClass.ATTRIBUTION, cls("CC BY-SA 4.0"))
        assertEquals(LicenseClass.ATTRIBUTION, cls("Attribution - Share Alike", p = ProviderId.PEERTUBE))
        assertEquals(LicenseClass.RESTRICTED, cls("CC BY-NC 4.0"))
        assertEquals(LicenseClass.RESTRICTED, cls("Attribution - Non Commercial", p = ProviderId.PEERTUBE))
        assertEquals(LicenseClass.RESTRICTED, cls("CC BY-ND 4.0"))
        assertEquals(LicenseClass.UNKNOWN, cls("Keine maschinenlesbare Freigabe"))
        assertEquals(LicenseClass.UNKNOWN, cls("Lizenz im Video oder beim Veranstalter einzeln prüfen", p = ProviderId.CCC_MEDIA))
    }

    @Test
    fun uploaderClaimAloneIsNotTrusted() {
        assertFalse(LicenseRules.isPlausiblePublicDomain(listOf("childrenstelevision", "television"), 2009, 2026))
        assertFalse(LicenseRules.isPlausiblePublicDomain(listOf("opensource_movies"), null, 2026))
        assertTrue(LicenseRules.isPlausiblePublicDomain(listOf("Prelinger"), 1955, 2026))
        assertTrue(LicenseRules.isPlausiblePublicDomain(listOf("silent_films"), 1930, 2026))
        assertFalse(LicenseRules.isPlausiblePublicDomain(listOf("silent_films"), 1931, 2026))
        val url = "http://creativecommons.org/publicdomain/mark/1.0/"
        assertEquals(LicenseClass.UNKNOWN, cls(LicenseRules.UNPROVEN_LABEL, url))
        val item = MediaItem(id = "x", externalKey = "ia:x", title = "Serie", provider = ProviderId.INTERNET_ARCHIVE, source = "IA",
            durationSeconds = 1800, licenseName = LicenseRules.UNPROVEN_LABEL, licenseUrl = url)
        assertFalse(LicenseFilter.isPublicDomain(item))
        assertTrue(LicenseFilter.isPublicDomain(item.copy(licenseName = "Public domain")))
    }

    @Test
    fun filterLevels() {
        fun hit(license: String) = DiscoveryHit(externalKey = "k", title = "t", provider = ProviderId.COMMONS, sourceLabel = "",
            durationSeconds = 1800, originalPageUrl = "", directMediaUrl = "", directSources = emptyList(), licenseId = "", licenseName = license,
            licenseUrl = "", rightsEvidenceUrl = "", rightsHolder = "", description = "", noDerivatives = false)
        assertTrue(LicenseRules.accepts(hit("CC BY 4.0"), LicenseSignalFilter.ALLOWED))
        assertFalse(LicenseRules.accepts(hit("CC BY 4.0"), LicenseSignalFilter.PUBLIC_DOMAIN_ONLY))
        assertTrue(LicenseRules.accepts(hit("Public domain"), LicenseSignalFilter.PUBLIC_DOMAIN_ONLY))
        assertFalse(LicenseRules.accepts(hit(""), LicenseSignalFilter.ALLOWED))
        assertTrue(LicenseRules.accepts(hit(""), LicenseSignalFilter.ALL))
    }

    @Test
    fun archiveClauses() {
        assertEquals(listOf(""), LicenseRules.archiveClauses(LicenseSignalFilter.ALL, ProviderId.INTERNET_ARCHIVE, 2026))
        assertEquals(listOf(""), LicenseRules.archiveClauses(LicenseSignalFilter.ALLOWED, ProviderId.FEDFLIX, 2026))
        assertEquals(listOf(" AND licenseurl:*publicdomain*"), LicenseRules.archiveClauses(LicenseSignalFilter.PUBLIC_DOMAIN_ONLY, ProviderId.PRELINGER, 2026))
        val general = LicenseRules.archiveClauses(LicenseSignalFilter.ALLOWED, ProviderId.INTERNET_ARCHIVE, 2026)
        assertEquals(" AND licenseurl:*publicdomain* AND year:[1880 TO 1930]", general[0])
        assertEquals(" AND licenseurl:(*licenses\\/by\\/* OR *licenses\\/by-sa\\/*)", general[1])
    }
}
