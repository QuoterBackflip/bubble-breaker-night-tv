package com.quoterbackflip.nighttv.data

import com.quoterbackflip.nighttv.model.DiscoveryHit
import com.quoterbackflip.nighttv.model.LicenseSignalFilter
import com.quoterbackflip.nighttv.model.ProviderId

enum class LicenseClass { PUBLIC_DOMAIN, ATTRIBUTION, RESTRICTED, UNKNOWN }

/** Eine Stelle für die Frage: Dürfen wir ein gefundenes Video nach seiner Lizenzangabe vorschlagen? */
object LicenseRules {
    /** Kennzeichen für PD-Angaben, die nur ein Uploader gemacht hat (auf archive.org auch bei TV-Serien üblich). */
    const val UNPROVEN = "unbelegt"
    const val UNPROVEN_LABEL = "PD-Angabe nur vom Uploader, $UNPROVEN"

    /** Betreute Archive-Sammlungen, deren PD-Angabe nicht von beliebigen Uploadern stammt. */
    val trustedCollections = setOf("prelinger", "fedflix", "universal_newsreels")

    private val usGovernment = setOf(ProviderId.NASA, ProviderId.FEDFLIX)
    private val restricted = Regex("(?i)(\\bnc\\b|non[- ]?commercial|\\bnd\\b|no ?-?deriv)")
    private val publicDomain = Regex("(?i)(public ?domain|gemeinfrei|\\bcc0\\b|cc-?zero)")
    private val attribution = Regex("(?i)(\\bcc[ -]by\\b|licenses/by(-sa)?/|\\battribution\\b)")

    fun classify(provider: ProviderId, name: String, id: String, url: String): LicenseClass {
        val text = "$name $id $url"
        return when {
            text.contains(UNPROVEN, true) -> LicenseClass.UNKNOWN
            restricted.containsMatchIn(text) -> LicenseClass.RESTRICTED
            provider in usGovernment || publicDomain.containsMatchIn(text) -> LicenseClass.PUBLIC_DOMAIN
            attribution.containsMatchIn(text) -> LicenseClass.ATTRIBUTION
            else -> LicenseClass.UNKNOWN
        }
    }

    fun classify(hit: DiscoveryHit): LicenseClass =
        if (hit.noDerivatives) LicenseClass.RESTRICTED else classify(hit.provider, hit.licenseName, hit.licenseId, hit.licenseUrl)

    fun accepts(hit: DiscoveryHit, filter: LicenseSignalFilter): Boolean = when (filter) {
        LicenseSignalFilter.ALLOWED -> classify(hit).let { it == LicenseClass.PUBLIC_DOMAIN || it == LicenseClass.ATTRIBUTION }
        LicenseSignalFilter.PUBLIC_DOMAIN_ONLY -> classify(hit) == LicenseClass.PUBLIC_DOMAIN
        LicenseSignalFilter.ALLOW_DERIVATIVES_ONLY -> !hit.noDerivatives
        LicenseSignalFilter.ALL -> true
    }

    /** Nach US-Recht gemeinfrei: Veröffentlichung vor mehr als 95 Jahren (2026: bis einschließlich 1930). */
    fun lastPublicDomainYear(currentYear: Int): Int = currentYear - 96

    fun isPlausiblePublicDomain(collections: List<String>, year: Int?, currentYear: Int): Boolean =
        collections.any { it.lowercase() in trustedCollections } ||
            (year != null && year in 1880..lastPublicDomainYear(currentYear))

    fun identify(name: String, url: String): String {
        val text = "$name $url"
        val version = Regex("(1\\.0|2\\.0|2\\.5|3\\.0|4\\.0)").find(text)?.value ?: ""
        return when {
            text.contains("publicdomain/zero", true) || Regex("(?i)\\bcc0\\b").containsMatchIn(text) -> "CC0 1.0"
            Regex("(?i)public ?domain").containsMatchIn(text) -> "Public domain"
            text.contains("by-nc", true) -> "CC BY-NC $version".trim()
            text.contains("by-nd", true) -> "CC BY-ND $version".trim()
            text.contains("by-sa", true) -> "CC BY-SA $version".trim()
            text.contains("licenses/by/", true) || Regex("(?i)\\bcc by\\b").containsMatchIn(text) -> "CC BY $version".trim()
            else -> ""
        }
    }

    /**
     * Zusätze für die archive.org-Suche, damit die Trefferplätze nicht mit unbrauchbaren Videos gefüllt werden.
     * Je Zusatz eine eigene, flache Abfrage: erst gemeinfrei, dann CC BY / BY-SA.
     */
    fun archiveClauses(filter: LicenseSignalFilter, provider: ProviderId, currentYear: Int): List<String> {
        if (filter != LicenseSignalFilter.ALLOWED && filter != LicenseSignalFilter.PUBLIC_DOMAIN_ONLY) return listOf("")
        if (provider == ProviderId.FEDFLIX) return listOf("") // US-Behörden, meist ohne Lizenzfeld
        val pd = " AND licenseurl:*publicdomain*" +
            if (provider == ProviderId.PRELINGER) "" else " AND year:[1880 TO ${lastPublicDomainYear(currentYear)}]"
        if (filter == LicenseSignalFilter.PUBLIC_DOMAIN_ONLY) return listOf(pd)
        return listOf(pd, " AND licenseurl:(*licenses\\/by\\/* OR *licenses\\/by-sa\\/*)")
    }
}
