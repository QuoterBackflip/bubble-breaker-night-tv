package com.quoterbackflip.nighttv.live

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Base64
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.TimeUnit

/**
 * Reaktions-Bot (Test): Alle paar Minuten ordnet eine KI (Google Gemini) das laufende Video ein –
 * vor allem sozial: Was zeigt es über die Gesellschaft damals, und wie ist das heute?
 * Grundlage sind Titel, Quelle, Thema und (wenn eingeschaltet) ein kurzer Tonausschnitt.
 * Kostenkontrolle: Schalter vor dem Stream, Abstand in Minuten, Tageslimit an Anfragen.
 */
data class ReactionSettings(
    val enabled: Boolean = false,
    val apiKey: String = "",
    val model: String = DEFAULT_MODEL,
    val intervalMinutes: Int = 4,
    val dailyLimit: Int = 300,
    val withAudio: Boolean = true
) {
    val ready: Boolean get() = enabled && apiKey.isNotBlank()

    companion object {
        /** Alias von Google, zeigt immer auf das aktuelle Flash-Modell. */
        const val DEFAULT_MODEL = "gemini-flash-latest"
    }
}

class ReactionSettingsStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("reaction_bot", Context.MODE_PRIVATE)
    private val crypto = LiveSettingsStore(context)

    fun load() = ReactionSettings(
        enabled = prefs.getBoolean("enabled", false),
        apiKey = prefs.getString("apiKey", null)?.let { crypto.decrypt(it) }.orEmpty(),
        model = prefs.getString("model", ReactionSettings.DEFAULT_MODEL).orEmpty().ifBlank { ReactionSettings.DEFAULT_MODEL },
        intervalMinutes = prefs.getInt("intervalMinutes", 4).coerceIn(1, 60),
        dailyLimit = prefs.getInt("dailyLimit", 300).coerceIn(1, 5000),
        withAudio = prefs.getBoolean("withAudio", true)
    )

    fun save(s: ReactionSettings) {
        val e = prefs.edit()
            .putBoolean("enabled", s.enabled)
            .putString("model", s.model.trim())
            .putInt("intervalMinutes", s.intervalMinutes.coerceIn(1, 60))
            .putInt("dailyLimit", s.dailyLimit.coerceIn(1, 5000))
            .putBoolean("withAudio", s.withAudio)
        if (s.apiKey.isBlank()) e.remove("apiKey") else e.putString("apiKey", crypto.encrypt(s.apiKey.trim()))
        e.apply()
    }

    /** Anfragen heute (setzt sich um Mitternacht zurück). */
    fun usedToday(): Int = if (prefs.getString("usageDay", "") == today()) prefs.getInt("usageCount", 0) else 0

    fun countRequest() {
        prefs.edit().putString("usageDay", today()).putInt("usageCount", usedToday() + 1).apply()
    }

    private fun today() = SimpleDateFormat("yyyy-MM-dd", Locale.GERMANY).format(Date())
}

object ReactionBot {
    data class ClipInfo(
        val title: String,
        val source: String,
        val topic: String,
        val positionMs: Long,
        val durationMs: Long
    )

    private val main by lazy { Handler(Looper.getMainLooper()) }
    private val client by lazy {
        OkHttpClient.Builder()
            .connectTimeout(20, TimeUnit.SECONDS).readTimeout(60, TimeUnit.SECONDS).writeTimeout(60, TimeUnit.SECONDS)
            .build()
    }

    /**
     * Kommentar-Arten – sie wechseln sich ab, damit der Bot nicht immer nur „damals & heute“ sagt.
     * [label] erscheint klein über dem Kommentar im Bild.
     */
    enum class Style(val label: String, val instruction: String) {
        DAMALS_HEUTE("DAMALS & HEUTE", "Art: Damals & heute. Was zeigt das Video über die Gesellschaft seiner Zeit (Rollenbilder, Familie, Arbeit, Umgangsformen, Technik im Alltag) – und wie ist das heute?"),
        HINTERGRUND("HINTERGRUND", "Art: Hintergrund. Ordne ein, was für eine Art Film das ist und wozu solche Filme damals gemacht und gezeigt wurden (Kino, Schule, Werbung, Wochenschau, Fernsehen). Nur sicheres Allgemeinwissen."),
        ACHTET_MAL("ACHTET MAL AUF …", "Art: Hinschauen. Lenk den Blick der Zuschauer auf etwas, worauf man in so einem Film achten kann: Mode, Sprache, Musik, Tonfall, Kameraarbeit, Technik. Nur Dinge, die zu Titel und Ton plausibel passen."),
        AUGENZWINKERN("AUGENZWINKERN", "Art: Augenzwinkern. Eine freundliche, humorvolle Beobachtung zum Video – witzig, aber nie spöttisch über Menschen."),
        ZEITREISE("ZEITREISE", "Art: Zeitreise. Versetz dich in einen Zuschauer von damals: Wie hätte er diesen Film erlebt, was wäre ihm neu oder selbstverständlich gewesen?");

        companion object {
            /** Reihum, damit jede Art drankommt. */
            fun forIndex(i: Int): Style = entries[Math.floorMod(i, entries.size)]
        }
    }

    const val CHAT_LABEL = "FRAGE AN DEN CHAT"

    const val SYSTEM_PROMPT =
        "Du kommentierst für Bubble Breaker, einen deutschen 24/7-Livestream mit alten, gemeinfreien Filmen und Aufnahmen " +
            "(Sitcoms, Wochenschauen, Lehrfilme, NASA-Aufnahmen, Werbung, Musik, Dokus). Deine Kommentare erscheinen als kurze Einblendung im Bild.\n" +
            "Jede Anfrage nennt eine Kommentar-Art – halte dich an diese Art und such dir den Aspekt, der zu genau diesem Video passt.\n" +
            "Worum es im Video geht, entnimmst du dem Titel und dem Tonausschnitt. Der Programm-Block ist nur eine grobe, automatische Einordnung " +
            "und kann falsch sein – passt er nicht zum Titel, ignoriere ihn.\n" +
            "Regeln: Deutsch. 1 bis 2 Sätze, höchstens 200 Zeichen. Kein Markdown, keine Anführungszeichen, keine Hashtags, keine Emojis. " +
            "Sachlich und neugierig: vergleichen statt werten, nicht belehren, nicht moralisieren, keine Tagespolitik. " +
            "Nichts erfinden: keine genauen Zahlen, Jahreszahlen, Namen oder Handlungsdetails, die du nicht sicher weißt oder im Tonausschnitt hörst. " +
            "Kennst du das konkrete Video nicht, ordne Genre und Epoche ein. Wiederhole keine früheren Kommentare."

    /** Baut die Anfrage für den nächsten Kommentar (ohne Android – per Unit-Test prüfbar). */
    fun buildUserPrompt(info: ClipInfo, previous: List<String>, hasAudio: Boolean, askChat: Boolean, style: Style = Style.DAMALS_HEUTE): String = buildString {
        appendLine("Video: ${info.title}")
        if (info.source.isNotBlank()) appendLine("Quelle: ${info.source}")
        if (info.topic.isNotBlank()) appendLine("Programm-Block (nur grobe Einordnung, kann falsch sein): ${info.topic}")
        appendLine(style.instruction)
        if (info.durationMs > 0) appendLine("Stelle: ${mmss(info.positionMs)} von ${mmss(info.durationMs)}")
        if (previous.isNotEmpty()) {
            appendLine("Schon gesagt zu diesem Video:")
            previous.forEach { appendLine("- $it") }
        }
        appendLine(
            if (hasAudio) "Beigefügt: die letzten Sekunden Ton an dieser Stelle. Beziehe dich darauf, wenn es passt."
            else "Kein Ton beigefügt – halte dich an Titel, Genre und Epoche."
        )
        append(
            if (askChat) "Schreib den nächsten Kommentar und ende mit einer kurzen Frage an den Chat."
            else "Schreib den nächsten Kommentar, ohne Frage an den Chat."
        )
    }

    /** Antwort säubern: Anführungszeichen, Markdown und Zeilenumbrüche weg, Länge begrenzen. */
    fun clean(raw: String): String {
        val text = raw.replace(Regex("[*_#`]"), "").replace(Regex("\\s+"), " ").trim()
            .trim('"', '„', '“', '”', '\'', '«', '»').trim()
        if (text.length <= MAX_CHARS) return text
        val cut = text.take(MAX_CHARS)
        val sentenceEnd = cut.lastIndexOfAny(charArrayOf('.', '!', '?'))
        return if (sentenceEnd > 60) cut.take(sentenceEnd + 1) else cut.trimEnd() + "…"
    }

    /** Anfrage im Hintergrund; das Ergebnis kommt auf dem Main-Thread. */
    fun request(settings: ReactionSettings, info: ClipInfo, previous: List<String>, wav: ByteArray?, askChat: Boolean, style: Style = Style.DAMALS_HEUTE, done: (Result<String>) -> Unit) {
        val prompt = buildUserPrompt(info, previous, wav != null, askChat, style)
        Thread {
            val result = runCatching {
                val first = call(settings, prompt, wav, withThinkingLevel = true)
                // Ältere Modelle kennen „thinkingLevel“ nicht → einmal ohne versuchen.
                val (code, body) = if (first.first == 400 && first.second.contains("thinking", ignoreCase = true)) {
                    call(settings, prompt, wav, withThinkingLevel = false)
                } else first
                if (code !in 200..299) error(errorMessage(code, body))
                val text = extractText(body)
                if (text.isBlank()) error("leere Antwort (${blockReason(body)})")
                clean(text)
            }
            main.post { done(result) }
        }.start()
    }

    private fun call(settings: ReactionSettings, prompt: String, wav: ByteArray?, withThinkingLevel: Boolean): Pair<Int, String> {
        val parts = JSONArray().put(JSONObject().put("text", prompt))
        if (wav != null) {
            parts.put(JSONObject().put("inline_data", JSONObject()
                .put("mime_type", "audio/wav")
                .put("data", Base64.encodeToString(wav, Base64.NO_WRAP))))
        }
        val generation = JSONObject().put("temperature", 0.9).put("maxOutputTokens", 1024)
        if (withThinkingLevel) generation.put("thinkingConfig", JSONObject().put("thinkingLevel", "low"))
        val json = JSONObject()
            .put("system_instruction", JSONObject().put("parts", JSONArray().put(JSONObject().put("text", SYSTEM_PROMPT))))
            .put("contents", JSONArray().put(JSONObject().put("role", "user").put("parts", parts)))
            .put("generationConfig", generation)
        val model = settings.model.trim().ifBlank { ReactionSettings.DEFAULT_MODEL }.removePrefix("models/")
        val request = Request.Builder()
            .url("https://generativelanguage.googleapis.com/v1beta/models/$model:generateContent")
            .header("x-goog-api-key", settings.apiKey.trim())
            .post(json.toString().toRequestBody("application/json".toMediaType()))
            .build()
        client.newCall(request).execute().use { response -> return response.code to response.body?.string().orEmpty() }
    }

    private fun extractText(body: String): String = runCatching {
        val parts = JSONObject(body).getJSONArray("candidates").getJSONObject(0).getJSONObject("content").getJSONArray("parts")
        buildString {
            for (i in 0 until parts.length()) {
                val part = parts.getJSONObject(i)
                if (part.optBoolean("thought", false)) continue
                append(part.optString("text"))
            }
        }
    }.getOrDefault("")

    private fun blockReason(body: String): String = runCatching {
        val json = JSONObject(body)
        json.optJSONObject("promptFeedback")?.optString("blockReason")?.takeIf { it.isNotBlank() }
            ?: json.optJSONArray("candidates")?.optJSONObject(0)?.optString("finishReason").orEmpty()
    }.getOrDefault("").ifBlank { "unbekannt" }

    private fun errorMessage(code: Int, body: String): String {
        val message = runCatching { JSONObject(body).getJSONObject("error").optString("message") }.getOrDefault("").take(160)
        return when (code) {
            400 -> if (message.contains("API key", ignoreCase = true)) "API-Schlüssel ungültig" else "Anfrage abgelehnt: $message"
            401, 403 -> "API-Schlüssel ungültig oder ohne Berechtigung"
            404 -> "Modell nicht gefunden – Modellname prüfen"
            429 -> "Kontingent erschöpft (zu viele Anfragen) – später wieder"
            else -> "HTTP $code ${message}".trim()
        }
    }

    private fun mmss(ms: Long): String { val s = ms / 1000; return "%d:%02d".format(s / 60, s % 60) }

    const val MAX_CHARS = 220
}

/**
 * Merkt sich die letzten Sekunden Sendeton als 16 kHz Mono (klein genug zum Hochladen).
 * Wird vom Ton-Abgriff des Live-Players gefüttert; snapshotWav() liefert eine WAV-Datei.
 */
object AudioSnippetRecorder {
    private const val OUT_RATE = 16_000
    private const val SECONDS = 20
    private val ring = ShortArray(OUT_RATE * SECONDS)
    private var writePos = 0
    private var filled = 0
    private var phase = 0
    private var sum = 0L
    private var count = 0
    private val lock = Object()

    fun clear() = synchronized(lock) { writePos = 0; filled = 0; phase = 0; sum = 0; count = 0 }

    /** Stereo, 16 Bit, little-endian, [inRate] Hz. Mittelt auf 16 kHz Mono herunter. */
    fun feed(buffer: java.nio.ByteBuffer, inRate: Int) {
        val b = buffer.duplicate().order(java.nio.ByteOrder.LITTLE_ENDIAN)
        synchronized(lock) {
            while (b.remaining() >= 4) {
                val mono = (b.short.toInt() + b.short.toInt()) / 2
                sum += mono; count += 1
                phase += OUT_RATE
                if (phase >= inRate) {
                    phase -= inRate
                    ring[writePos] = (sum / count).toInt().toShort()
                    writePos = (writePos + 1) % ring.size
                    if (filled < ring.size) filled += 1
                    sum = 0; count = 0
                }
            }
        }
    }

    fun availableSeconds(): Int = synchronized(lock) { filled / OUT_RATE }

    /** WAV mit dem bisher Aufgenommenen (höchstens 20 s) oder null, wenn weniger als [minSeconds] da sind. */
    fun snapshotWav(minSeconds: Int = 6): ByteArray? {
        val samples: ShortArray = synchronized(lock) {
            if (filled < OUT_RATE * minSeconds) return null
            ShortArray(filled) { i -> ring[(writePos - filled + i + ring.size) % ring.size] }
        }
        val dataBytes = samples.size * 2
        val out = java.nio.ByteBuffer.allocate(44 + dataBytes).order(java.nio.ByteOrder.LITTLE_ENDIAN)
        out.put("RIFF".toByteArray()); out.putInt(36 + dataBytes); out.put("WAVE".toByteArray())
        out.put("fmt ".toByteArray()); out.putInt(16); out.putShort(1); out.putShort(1)
        out.putInt(OUT_RATE); out.putInt(OUT_RATE * 2); out.putShort(2); out.putShort(16)
        out.put("data".toByteArray()); out.putInt(dataBytes)
        samples.forEach { out.putShort(it) }
        return out.array()
    }
}
