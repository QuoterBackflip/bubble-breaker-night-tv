package com.quoterbackflip.nighttv.live

import java.net.URI

/** Ziele für die Live-Sendung. Server-Adresse und Streamschlüssel kommen aus den Plattform-Dashboards. */
enum class LiveDestinationId(val label: String, val defaultIngestUrl: String) {
    TWITCH("Twitch", LivePolicy.TWITCH_INGEST),
    KICK("Kick", "rtmps://fa723fc1b171.global-contribute.live-video.net:443/app")
}

data class LiveDestinationSettings(
    val id: LiveDestinationId,
    val enabled: Boolean = false,
    val ingestUrl: String = id.defaultIngestUrl,
    val streamKey: String = ""
) {
    val isReady: Boolean get() = enabled && ingestUrl.isNotBlank() && streamKey.isNotBlank()
    /** Auch alte, vor dem Kick-Fix gespeicherte Adressen werden hier nachträglich korrigiert. */
    val effectiveIngestUrl: String get() = runCatching { LivePolicy.normalizeIngestUrl(ingestUrl) }.getOrDefault(ingestUrl.trim())
    val endpoint: String get() = "${effectiveIngestUrl.trimEnd('/')}/$streamKey"
}

data class LiveSettings(
    val destinations: List<LiveDestinationSettings> = LiveDestinationId.entries.map { LiveDestinationSettings(it) },
    val videoKbps: Int = LivePolicy.DEFAULT_VIDEO_KBPS,
    val phoneAudio: Boolean = false,
    /** Bild füllen: Videos in anderem Format (z. B. 4:3) werden auf 16:9 zugeschnitten statt schwarzer Ränder. */
    val fillScreen: Boolean = true,
    /** Nur gemeinfreie Videos (Public Domain / CC0 / NASA / FedFlix) senden. Schalter, keine Löschung. */
    val onlyPublicDomain: Boolean = false
) {
    fun destination(id: LiveDestinationId) = destinations.first { it.id == id }
    val ready: List<LiveDestinationSettings> get() = destinations.filter { it.isReady }
}

/** Reine Regeln ohne Android-Abhängigkeiten, damit sie per Unit-Test prüfbar sind. */
object LivePolicy {
    const val WIDTH = 1280
    const val HEIGHT = 720
    const val FPS = 30
    const val AUDIO_SAMPLE_RATE = 44_100
    const val AUDIO_KBPS = 128
    const val MIN_VIDEO_KBPS = 1000
    const val MAX_VIDEO_KBPS = 6000
    const val DEFAULT_VIDEO_KBPS = 2500
    const val BUMPER_MS = 6_000L
    const val TITLE_MS = 10_000L
    const val MAX_FAILURES_IN_ROW = 3
    const val TWITCH_INGEST = "rtmps://ingest.global-contribute.live-video.net:443/app"

    private val keyPattern = Regex("^[A-Za-z0-9_\\-.?=&]{8,256}$")

    /** Nur rtmp:// oder rtmps://, keine Zugangsdaten, Parameter oder Anker. Leer bleibt leer. */
    fun normalizeIngestUrl(value: String): String {
        val text = value.trim()
        if (text.isEmpty()) return ""
        val uri = runCatching { URI(text) }.getOrNull() ?: throw IllegalArgumentException("Die Server-Adresse ist keine gültige URL.")
        val scheme = uri.scheme?.lowercase()
        require(scheme == "rtmp" || scheme == "rtmps") { "Die Server-Adresse muss mit rtmp:// oder rtmps:// beginnen." }
        require(!uri.host.isNullOrBlank()) { "Die Server-Adresse braucht einen Hostnamen." }
        require(uri.rawUserInfo == null && uri.rawQuery == null && uri.rawFragment == null) {
            "Die Server-Adresse darf keine Zugangsdaten, Parameter oder Anker enthalten."
        }
        val host = uri.host.lowercase()
        // Twitch: Die alte Adresse live.twitch.tv (unverschlüsselt, Port 1935) brach bei uns regelmäßig nach
        // 1–2 Std. ab, während Kick über dieselbe Amazon-Infrastruktur (verschlüsselt, Port 443) stabil lief.
        // Twitch selbst verteilt heute ingest.global-contribute.live-video.net → alte Adresse automatisch umstellen.
        if (host == "live.twitch.tv" || host.endsWith(".twitch.tv")) return TWITCH_INGEST
        // Kick läuft über Amazon IVS (*.live-video.net). Das Dashboard zeigt die Adresse oft ohne
        // Port und ohne „/app“. Ohne „/app“ landet der Streamschlüssel als App-Name beim Server,
        // die Verbindung sieht „verbunden“ aus, aber Kick zeigt nie „live“. Deshalb hier ergänzen.
        if (host.endsWith(".live-video.net")) {
            val segments = uri.rawPath.orEmpty().split('/').filter { it.isNotBlank() }
            val app = segments.firstOrNull()?.takeIf { it.equals("app", ignoreCase = true) } ?: "app"
            return "rtmps://$host:443/$app"
        }
        return text.trimEnd('/')
    }

    /** Lesbare Form ohne Schlüssel, damit man im Log sieht, wohin gesendet wird. */
    fun describeEndpoint(ingestUrl: String): String = ingestUrl.trimEnd('/') + "/••••"

    fun normalizeStreamKey(value: String): String {
        val text = value.trim()
        if (text.isEmpty()) return ""
        require(keyPattern.matches(text)) { "Der Streamschlüssel enthält unerwartete Zeichen oder ist zu kurz." }
        return text
    }

    fun maskKey(key: String): String = if (key.isBlank()) "" else "••••${key.takeLast(4)}"

    fun redact(text: String, secrets: Collection<String>): String =
        secrets.filter { it.length >= 4 }.fold(text) { acc, secret -> acc.replace(secret, maskKey(secret)) }

    fun clampVideoKbps(value: Int): Int = value.coerceIn(MIN_VIDEO_KBPS, MAX_VIDEO_KBPS)

    fun lowerThirdText(title: String, source: String, creator: String, license: String): String = listOf(
        title.takeIf { it.isNotBlank() }?.let { "Titel: $it" },
        source.takeIf { it.isNotBlank() }?.let { "Quelle: $it" },
        creator.takeIf { it.isNotBlank() }?.let { "Urheber: $it" },
        license.takeIf { it.isNotBlank() }?.let { "Lizenz: $it" }
    ).filterNotNull().joinToString("  ·  ")

    /** Nächster Clip der Live-Reihenfolge: jeder Titel einmal, dann von vorn (bzw. neu gemischt). */
    fun nextOrder(currentOrder: List<String>, approvedIds: List<String>, previousId: String?, shuffle: Boolean, random: (Int) -> Int): Pair<String?, List<String>> {
        if (approvedIds.isEmpty()) return null to emptyList()
        val allowed = approvedIds.toSet()
        var order = currentOrder.filter { it in allowed && it != previousId }
        if (order.isEmpty()) {
            order = approvedIds.filter { it != previousId || approvedIds.size == 1 }
            if (shuffle) {
                val mutable = order.toMutableList()
                for (i in mutable.lastIndex downTo 1) {
                    val j = random(i + 1)
                    val tmp = mutable[i]; mutable[i] = mutable[j]; mutable[j] = tmp
                }
                order = mutable
            }
        }
        return order.first() to order.drop(1)
    }
}
