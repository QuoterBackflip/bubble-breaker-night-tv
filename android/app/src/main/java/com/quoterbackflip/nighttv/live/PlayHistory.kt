package com.quoterbackflip.nighttv.live

import android.content.Context
import com.quoterbackflip.nighttv.model.MediaItem
import com.quoterbackflip.nighttv.model.ProviderId
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * Lizenz-Filter („Nur gemeinfrei“): Schalter, keine Löschung.
 * Ist er an, spielt die Sendung nur Videos mit eindeutig gemeinfreier Lizenz (Public Domain / CC0)
 * bzw. Werke von US-Bundesbehörden (NASA, FedFlix). Alle anderen bleiben auf der Sendeliste,
 * werden nur übersprungen – Schalter aus, und alles läuft wieder.
 */
object LicenseFilter {
    private val freeLicense = Regex(
        "(?i)(public ?domain|gemeinfrei|\\bcc0\\b|cc-?zero|publicdomain/(zero|mark)|no known copyright)"
    )
    private val usGovernment = setOf(ProviderId.NASA, ProviderId.FEDFLIX)

    fun isPublicDomain(item: MediaItem): Boolean =
        item.provider in usGovernment ||
            !item.licenseName.contains(com.quoterbackflip.nighttv.data.LicenseRules.UNPROVEN, true) && freeLicense.containsMatchIn("${item.licenseName} ${item.licenseId} ${item.licenseUrl}")

    /** Lesbare Lizenz für Log und Anzeige. */
    fun licenseLabel(item: MediaItem): String =
        item.licenseName.ifBlank { item.licenseId }.ifBlank { "unbekannt" }
}

/** Ein Eintrag im Video-Log: wann lief welches Video mit welcher Lizenz. */
data class PlayEntry(
    val startedAtMs: Long,
    val title: String,
    val provider: String,
    val license: String,
    val publicDomain: Boolean,
    val pageUrl: String,
    val mediaUrl: String,
    val platforms: String
)

/**
 * Video-Log: jedes gesendete Video mit Uhrzeit (deutsch + UTC), Titel, Quelle und Lizenz.
 * Bei einem Copyright-Strike („um 16:00 UTC“) findet man so sofort, welches Video lief.
 * Datei: files/video-log.tsv (Tab-getrennt, max. 20.000 Einträge).
 */
object PlayHistory {
    private const val FILE = "video-log.tsv"
    private const val MAX_LINES = 20_000
    private const val HEADER = "start_berlin\tstart_utc\tstart_ms\ttitel\tquelle\tlizenz\tgemeinfrei\tseite\tdatei\tplattformen"

    fun file(context: Context) = File(context.applicationContext.filesDir, FILE)

    fun record(context: Context, item: MediaItem, platforms: String, nowMs: Long = System.currentTimeMillis()) {
        val entry = PlayEntry(
            startedAtMs = nowMs,
            title = item.title,
            provider = item.provider.shortName,
            license = LicenseFilter.licenseLabel(item),
            publicDomain = LicenseFilter.isPublicDomain(item),
            pageUrl = item.originalPageUrl,
            mediaUrl = com.quoterbackflip.nighttv.data.RightsGate.resolvePlayableStreamUrl(item),
            platforms = platforms
        )
        runCatching {
            val f = file(context)
            if (!f.exists() || f.length() == 0L) f.writeText(HEADER + "\n")
            if (f.length() > 6_000_000) {
                val keep = f.readLines().drop(1).takeLast(MAX_LINES / 2)
                f.writeText((listOf(HEADER) + keep).joinToString("\n", postfix = "\n"))
            }
            f.appendText(format(entry) + "\n")
        }
    }

    fun load(context: Context, limit: Int = 200): List<PlayEntry> = runCatching {
        val f = file(context)
        if (!f.exists()) return emptyList()
        f.readLines().drop(1).takeLast(limit).mapNotNull(::parse)
    }.getOrDefault(emptyList())

    /** Komplettes Log als Text (zum Teilen per Mail/Messenger). */
    fun exportText(context: Context, limit: Int = 2_000): String = runCatching {
        val f = file(context)
        if (!f.exists()) "" else (listOf(HEADER) + f.readLines().drop(1).takeLast(limit)).joinToString("\n")
    }.getOrDefault("")

    fun format(e: PlayEntry): String = listOf(
        berlin(e.startedAtMs), utc(e.startedAtMs), e.startedAtMs.toString(), e.title, e.provider,
        e.license, if (e.publicDomain) "ja" else "nein", e.pageUrl, e.mediaUrl, e.platforms
    ).joinToString("\t") { it.replace('\t', ' ').replace('\n', ' ') }

    fun parse(line: String): PlayEntry? {
        val p = line.split('\t')
        if (p.size < 10) return null
        val ms = p[2].toLongOrNull() ?: return null
        return PlayEntry(ms, p[3], p[4], p[5], p[6] == "ja", p[7], p[8], p[9])
    }

    /** Welches Video lief zum Zeitpunkt [atMs]? Das letzte, das davor gestartet ist. */
    fun findAt(entries: List<PlayEntry>, atMs: Long): PlayEntry? =
        entries.filter { it.startedAtMs <= atMs }.maxByOrNull { it.startedAtMs }

    /**
     * Zeit-Eingabe wie „21.12. 17:00“, „21.12.2026 17:00“ oder „17:00“ (heute), deutsche Zeit.
     * Mit „UTC“ am Ende wird die Zeit als UTC gelesen (so steht es in den Twitch-Mails).
     */
    fun parseTime(input: String, nowMs: Long = System.currentTimeMillis()): Long? {
        var text = input.trim()
        val isUtc = text.endsWith("utc", ignoreCase = true)
        if (isUtc) text = text.dropLast(3).trim()
        val zone = TimeZone.getTimeZone(if (isUtc) "UTC" else "Europe/Berlin")
        val year = SimpleDateFormat("yyyy", Locale.GERMANY).apply { timeZone = zone }.format(Date(nowMs))
        val today = SimpleDateFormat("dd.MM.yyyy", Locale.GERMANY).apply { timeZone = zone }.format(Date(nowMs))
        val normalized = when {
            Regex("^\\d{1,2}:\\d{2}$").matches(text) -> "$today $text"
            Regex("^\\d{1,2}\\.\\d{1,2}\\.\\s*\\d{1,2}:\\d{2}$").matches(text) ->
                text.replace(Regex("^(\\d{1,2}\\.\\d{1,2}\\.)\\s*"), "$1$year ")
            else -> text
        }
        return runCatching {
            SimpleDateFormat("d.M.yyyy H:mm", Locale.GERMANY).apply { timeZone = zone; isLenient = false }.parse(normalized)?.time
        }.getOrNull()
    }

    fun berlin(ms: Long): String = SimpleDateFormat("dd.MM.yyyy HH:mm:ss", Locale.GERMANY)
        .apply { timeZone = TimeZone.getTimeZone("Europe/Berlin") }.format(Date(ms))

    fun utc(ms: Long): String = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US)
        .apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date(ms))
}
