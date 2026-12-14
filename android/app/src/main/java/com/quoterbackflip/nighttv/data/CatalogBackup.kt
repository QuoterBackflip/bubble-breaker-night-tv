package com.quoterbackflip.nighttv.data

import com.quoterbackflip.nighttv.model.MediaItem

/** Inhalt einer Sicherungsdatei: Katalog (Kandidaten, Bibliothek, Sendeliste, Prüfungen) und Ausschlüsse. */
data class CatalogBackup(
    val items: List<MediaItem>,
    val rejectedKeys: Set<String>,
    val exportedAt: String = ""
)

data class BackupMergeResult(
    val catalog: List<MediaItem>,
    val rejectedKeys: Set<String>,
    val added: Int,
    val replaced: Int
)

/**
 * Reine Regeln für Export/Import (ohne Android-Abhängigkeiten, per Unit-Test prüfbar).
 * Streamschlüssel und Twitch-Zugänge sind bewusst NICHT Teil der Sicherung.
 */
object BackupPolicy {
    const val FORMAT = "nighttv-backup"
    const val VERSION = 1
    const val MAX_BYTES = 25L * 1024 * 1024

    fun fileName(isoTimestamp: String): String {
        val stamp = isoTimestamp.take(16).replace(Regex("[^0-9]"), "").ifBlank { "export" }
        return "night-tv-sicherung-$stamp.json"
    }

    /**
     * Einspielen ohne Datenverlust: Einträge der Sicherung ersetzen gleiche Einträge
     * (gleiche ID oder gleicher externer Schlüssel), alles andere bleibt erhalten.
     */
    fun merge(current: List<MediaItem>, currentRejected: Set<String>, backup: CatalogBackup): BackupMergeResult {
        val incoming = backup.items
            .filter { it.id.isNotBlank() && it.externalKey.isNotBlank() }
            .distinctBy { it.externalKey }
        val incomingIds = incoming.map { it.id }.toSet()
        val incomingKeys = incoming.map { it.externalKey }.toSet()
        val replacedCount = current.count { it.id in incomingIds || it.externalKey in incomingKeys }
        val replacements = incoming.associateBy { it.externalKey }
        val usedKeys = mutableSetOf<String>()
        val merged = mutableListOf<MediaItem>()
        current.forEach { existing ->
            val match = replacements[existing.externalKey] ?: incoming.firstOrNull { it.id == existing.id }
            if (match == null) {
                merged += existing
            } else if (usedKeys.add(match.externalKey)) {
                merged += match
            }
        }
        incoming.forEach { if (usedKeys.add(it.externalKey)) merged += it }
        val rejected = (currentRejected + backup.rejectedKeys.filter { it.isNotBlank() }) - incomingKeys
        val added = incoming.count { item -> current.none { it.externalKey == item.externalKey || it.id == item.id } }
        return BackupMergeResult(merged, rejected, added = added, replaced = replacedCount)
    }
}
