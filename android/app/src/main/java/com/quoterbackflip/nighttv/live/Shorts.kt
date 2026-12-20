package com.quoterbackflip.nighttv.live

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.time.LocalDateTime

/**
 * Automatische Shorts: Aus dem Stream entstehen 60-Sekunden-Clips (hochkant), immer dann,
 * wenn die KI ein Video einordnet. Der Clip endet genau dann, wenn die Einblendung verschwindet.
 *
 * Auswahl (Charles' Regel, auf unsere Themenblöcke übertragen):
 * - Pro Nacht aus jedem Thema das ZWEITE gespielte Video, bis das Tageslimit (6) voll ist.
 * - Rotation: Themen, die in der Nacht davor einen Clip bekommen haben, dürfen nur noch die letzten 2 Plätze nehmen –
 *   so kommen zuerst die Themen dran, die beim letzten Mal leer ausgingen.
 * - Nur Videos, deren Lizenz Bearbeitung erlaubt (keine „ND“/No-Derivatives).
 */
data class ShortClip(
    val id: String,
    val itemId: String,
    val title: String,
    val topic: String,
    val sourceUrl: String,
    val pageUrl: String,
    val rightsHolder: String,
    val licenseName: String,
    val licenseUrl: String,
    val startMs: Long,
    val endMs: Long,
    /** Ab hier (relativ zum Clip-Anfang) steht die KI-Einordnung im Bild – bis zum Ende. */
    val commentAtMs: Long,
    val comment: String,
    val label: String,
    val kickChannel: String,
    val createdAt: Long,
    val twitchChannel: String = "",
    val status: String = PENDING,
    val filePath: String = "",
    val error: String = "",
    val attempts: Int = 0
) {
    companion object {
        const val PENDING = "wartet"
        const val RENDERING = "wird geschnitten"
        const val READY = "fertig"
        const val FAILED = "fehlgeschlagen"
        const val UPLOADED = "hochgeladen"
    }

    /** Vorschlag für den YouTube-Titel (max. 100 Zeichen). */
    val youtubeTitle: String get() = "${title.take(70)} – Bubble Breaker #Shorts".take(100)

    /** Beschreibung mit Pflichtangaben der freien Lizenz und Link zum Live-Stream. */
    val youtubeDescription: String get() = buildString {
        appendLine(comment)
        appendLine()
        appendLine("Live rund um die Uhr: Bubble Breaker – alte Filme und Dokus, der Chat wählt das Programm.")
        if (kickChannel.isNotBlank()) appendLine("▶ Kick: https://kick.com/$kickChannel")
        if (twitchChannel.isNotBlank()) appendLine("▶ Twitch: https://twitch.tv/$twitchChannel")
        appendLine()
        appendLine("Original: $title")
        if (rightsHolder.isNotBlank()) appendLine("Urheber: $rightsHolder")
        if (licenseName.isNotBlank()) appendLine("Lizenz: $licenseName" + if (licenseUrl.isNotBlank()) " ($licenseUrl)" else "")
        if (pageUrl.isNotBlank()) appendLine("Quelle: $pageUrl")
        appendLine("Ausschnitt bearbeitet (Hochformat, Text eingeblendet).")
        appendLine()
        append("#Shorts #BubbleBreaker #Retro #Doku")
    }

    fun toJson(): JSONObject = JSONObject().apply {
        put("id", id); put("itemId", itemId); put("title", title); put("topic", topic)
        put("sourceUrl", sourceUrl); put("pageUrl", pageUrl); put("rightsHolder", rightsHolder)
        put("licenseName", licenseName); put("licenseUrl", licenseUrl)
        put("startMs", startMs); put("endMs", endMs); put("commentAtMs", commentAtMs)
        put("comment", comment); put("label", label); put("kickChannel", kickChannel); put("twitchChannel", twitchChannel)
        put("createdAt", createdAt); put("status", status); put("filePath", filePath)
        put("error", error); put("attempts", attempts)
    }
}

object ShortsPolicy {
    const val CLIP_MS = 60_000L
    /** Standard 2 pro Nacht – lieber wenige gute als viele, die keiner hochlädt. Einstellbar bis 6. */
    const val MAX_PER_NIGHT_DEFAULT = 2
    /** Speicher-Bremse: höchstens so viele fertige Clips aufheben, ältere als [KEEP_DAYS] Tage werden gelöscht. */
    const val KEEP_READY = 10
    const val KEEP_DAYS = 7
    const val LAST_NIGHT_RESERVED_SLOTS = 2

    /** „Nacht“: Tageswechsel mittags, damit eine Sendung von 22 bis 6 Uhr EINE Nacht ist. */
    fun nightKey(now: LocalDateTime = LocalDateTime.now()): String = now.minusHours(12).toLocalDate().toString()

    /** Lizenz erlaubt Bearbeitung? (Kein ND / No-Derivatives) */
    fun licenseAllowsEdit(noDerivatives: Boolean, licenseId: String, licenseName: String): Boolean {
        if (noDerivatives) return false
        val l = "$licenseId $licenseName".lowercase()
        return !(Regex("""(^|[\s\-_/])nd([\s\-_/.]|$)""").containsMatchIn(l) || "noderiv" in l.replace(" ", "") ||
            "no deriv" in l || "keine bearbeitung" in l)
    }

    /**
     * Soll aus diesem Video ein Clip werden?
     * @param topicPlayIndex das wievielte Video dieses Themas in dieser Nacht (1-basiert)
     */
    fun shouldClip(
        topicPlayIndex: Int,
        topic: String,
        clipsTonight: Int,
        maxPerNight: Int,
        clippedTopicsTonight: Set<String>,
        clippedTopicsLastNight: Set<String>,
        licenseOk: Boolean
    ): Boolean {
        if (!licenseOk || topicPlayIndex != 2 || clipsTonight >= maxPerNight) return false
        val key = topic.lowercase()
        if (key in clippedTopicsTonight) return false
        if (key in clippedTopicsLastNight && clipsTonight < maxPerNight - LAST_NIGHT_RESERVED_SLOTS) return false
        return true
    }

    /** Clip-Fenster: endet, wenn die Einblendung verschwindet; 60 s lang (kürzer nur, wenn das Video so früh ist). */
    fun window(positionAtShowMs: Long, showMs: Long): Triple<Long, Long, Long> {
        val end = positionAtShowMs + showMs
        val start = (end - CLIP_MS).coerceAtLeast(0)
        return Triple(start, end, positionAtShowMs - start)
    }
}

/** Zähler pro Nacht, Rotation und die Clip-Warteschlange – dauerhaft gespeichert. */
class ShortsStore(context: Context) {
    private val app = context.applicationContext
    private val prefs = app.getSharedPreferences("shorts", Context.MODE_PRIVATE)
    val dir: File get() = File(app.filesDir, "shorts").apply { mkdirs() }
    private val queueFile: File get() = File(dir, "queue.json")

    var enabled: Boolean
        get() = prefs.getBoolean("enabled", true)
        set(v) = prefs.edit().putBoolean("enabled", v).apply()
    /** Clips auch während der Sendung schneiden (belastet das Handy zusätzlich). Standard: erst nach der Sendung. */
    var renderWhileLive: Boolean
        get() = prefs.getBoolean("renderWhileLive", false)
        set(v) = prefs.edit().putBoolean("renderWhileLive", v).apply()
    var maxPerNight: Int
        get() = prefs.getInt("maxPerNight", ShortsPolicy.MAX_PER_NIGHT_DEFAULT)
        set(v) = prefs.edit().putInt("maxPerNight", v.coerceIn(1, 20)).apply()

    private fun rollNight() {
        val key = ShortsPolicy.nightKey()
        val stored = prefs.getString("night", "")
        if (stored == key) return
        val lastClipped = prefs.getStringSet("clippedTonight", emptySet()).orEmpty()
        prefs.edit()
            .putString("night", key)
            .putStringSet("clippedLastNight", if (stored.isNullOrBlank()) emptySet() else lastClipped)
            .putStringSet("clippedTonight", emptySet())
            .putString("topicCounts", "{}")
            .putStringSet("clippedItemsTonight", emptySet())
            .apply()
    }

    /** Ein Video läuft: gibt zurück, das wievielte Video dieses Themas es heute Nacht ist. */
    fun notePlayed(topic: String): Int {
        rollNight()
        val o = JSONObject(prefs.getString("topicCounts", "{}") ?: "{}")
        val k = topic.lowercase()
        val n = o.optInt(k, 0) + 1
        o.put(k, n)
        prefs.edit().putString("topicCounts", o.toString()).apply()
        return n
    }

    fun clippedTonight(): Set<String> { rollNight(); return prefs.getStringSet("clippedTonight", emptySet()).orEmpty() }
    fun clippedLastNight(): Set<String> { rollNight(); return prefs.getStringSet("clippedLastNight", emptySet()).orEmpty() }
    fun clipsTonight(): Int = clippedTonight().size
    fun itemClippedTonight(itemId: String) = itemId in prefs.getStringSet("clippedItemsTonight", emptySet()).orEmpty()

    fun enqueue(clip: ShortClip) {
        rollNight()
        prefs.edit()
            .putStringSet("clippedTonight", clippedTonight() + clip.topic.lowercase())
            .putStringSet("clippedItemsTonight", prefs.getStringSet("clippedItemsTonight", emptySet()).orEmpty() + clip.itemId)
            .apply()
        save(load() + clip)
    }

    @Synchronized fun load(): List<ShortClip> = runCatching {
        if (!queueFile.exists()) return emptyList()
        val a = JSONArray(queueFile.readText())
        (0 until a.length()).mapNotNull { i -> a.optJSONObject(i)?.let(::fromJson) }
    }.getOrDefault(emptyList())

    @Synchronized fun save(list: List<ShortClip>) {
        val kept = list.takeLast(60)
        // Dateien von Einträgen, die aus der Liste fallen, mitlöschen (sonst bleiben Videos verwaist liegen).
        (list - kept.toSet()).forEach { it.filePath.takeIf { p -> p.isNotBlank() }?.let { p -> File(p).delete() } }
        val a = JSONArray(); kept.forEach { a.put(it.toJson()) }
        queueFile.writeText(a.toString())
    }

    /**
     * Aufräumen: fertige Clips älter als 7 Tage löschen, höchstens 10 fertige behalten (die neuesten),
     * verwaiste Videodateien entfernen. Gibt zurück, wie viele gelöscht wurden.
     */
    @Synchronized fun cleanup(now: Long = System.currentTimeMillis()): Int {
        val all = load()
        val maxAge = ShortsPolicy.KEEP_DAYS * 24 * 60 * 60 * 1000L
        val ready = all.filter { it.status == ShortClip.READY || it.status == ShortClip.UPLOADED }.sortedByDescending { it.createdAt }
        val drop = ready.drop(ShortsPolicy.KEEP_READY).toMutableSet()
        drop += all.filter { now - it.createdAt > maxAge }
        drop.forEach { c -> c.filePath.takeIf { it.isNotBlank() }?.let { File(it).delete() } }
        val remaining = all - drop
        val known = remaining.map { it.filePath }.toSet()
        dir.listFiles { f -> f.extension == "mp4" }?.forEach { f -> if (f.absolutePath !in known) f.delete() }
        if (drop.isNotEmpty()) save(remaining)
        return drop.size
    }

    /** Belegter Speicher aller Clips in MB. */
    fun usedMb(): Long = (dir.listFiles { f -> f.extension == "mp4" }?.sumOf { it.length() } ?: 0L) / (1024 * 1024)

    fun update(id: String, change: (ShortClip) -> ShortClip) = save(load().map { if (it.id == id) change(it) else it })

    fun delete(id: String) {
        load().firstOrNull { it.id == id }?.filePath?.takeIf { it.isNotBlank() }?.let { File(it).delete() }
        save(load().filterNot { it.id == id })
    }

    private fun fromJson(o: JSONObject) = ShortClip(
        id = o.optString("id"), itemId = o.optString("itemId"), title = o.optString("title"), topic = o.optString("topic"),
        sourceUrl = o.optString("sourceUrl"), pageUrl = o.optString("pageUrl"), rightsHolder = o.optString("rightsHolder"),
        licenseName = o.optString("licenseName"), licenseUrl = o.optString("licenseUrl"),
        startMs = o.optLong("startMs"), endMs = o.optLong("endMs"), commentAtMs = o.optLong("commentAtMs"),
        comment = o.optString("comment"), label = o.optString("label"), kickChannel = o.optString("kickChannel"),
        twitchChannel = o.optString("twitchChannel"),
        createdAt = o.optLong("createdAt"), status = o.optString("status", ShortClip.PENDING),
        filePath = o.optString("filePath"), error = o.optString("error"), attempts = o.optInt("attempts")
    )
}
