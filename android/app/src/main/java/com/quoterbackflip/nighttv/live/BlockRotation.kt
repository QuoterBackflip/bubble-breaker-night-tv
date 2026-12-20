package com.quoterbackflip.nighttv.live

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * Gedächtnis eines Themenblocks: gemischter „Kartenstapel“ der noch offenen Videos und die in diesem
 * Durchlauf schon gespielten. Kommt der Block wieder dran, geht es dort weiter – es wird nicht neu gewürfelt.
 */
data class BlockRotation(
    val blockId: String,
    var queue: MutableList<String> = mutableListOf(),
    var played: MutableList<String> = mutableListOf(),
    var cycle: Int = 1
)

object BlockRotationPolicy {
    const val DAY_MS = 24 * 60 * 60 * 1000L
    const val RECENT_KEEP_MS = 3 * DAY_MS

    /** Ergebnis von [next]: gewählte ID plus Infos fürs Protokoll. */
    data class Pick(val id: String, val position: Int, val total: Int, val cycle: Int, val reshuffled: Boolean)

    /**
     * Nächste Video-ID für den Block; aktualisiert [state].
     * - Nicht mehr verfügbare Videos fallen raus, neue werden zufällig in den offenen Stapel gemischt.
     * - Ist der Stapel leer, wird neu gemischt (das zuletzt gespielte Video liegt dann nicht vorne).
     * - Blockübergreifend: was in den letzten 24 h lief, wird übersprungen, solange es Alternativen gibt.
     */
    fun next(
        state: BlockRotation,
        availableIds: List<String>,
        recentlyPlayed: Map<String, Long>,
        now: Long,
        random: (Int) -> Int
    ): Pick? {
        val available = availableIds.distinct()
        if (available.isEmpty()) return null
        val availableSet = available.toSet()

        state.queue.retainAll(availableSet)
        state.played.retainAll(availableSet)
        state.queue = state.queue.distinct().toMutableList()

        val known = (state.queue + state.played).toSet()
        available.filter { it !in known }.forEach { id -> state.queue.add(random(state.queue.size + 1), id) }

        var reshuffled = false
        if (state.queue.isEmpty()) {
            val last = state.played.lastOrNull()
            val fresh = available.toMutableList()
            for (i in fresh.indices.reversed()) {
                val j = random(i + 1); val t = fresh[i]; fresh[i] = fresh[j]; fresh[j] = t
            }
            if (fresh.size > 1 && fresh.first() == last) fresh.add(fresh.removeAt(0))
            state.queue = fresh
            state.played.clear()
            state.cycle += 1
            reshuffled = true
        }

        val idx = state.queue.indexOfFirst { id ->
            val t = recentlyPlayed[id]; t == null || now - t > DAY_MS
        }.let { if (it < 0) 0 else it }

        val id = state.queue.removeAt(idx)
        state.played.add(id)
        return Pick(id, state.played.size, state.played.size + state.queue.size, state.cycle, reshuffled)
    }

    /**
     * Doppelte erkennen: gleiche Archive-/Quellen-ID oder gleiche Video-URL = dasselbe Video.
     * Liefert für jede Item-ID die ID des ersten gleichen Eintrags (den „Stellvertreter“).
     */
    fun canonicalIds(items: List<Triple<String, String, String>>): Map<String, String> {
        val byKey = mutableMapOf<String, String>()
        val result = mutableMapOf<String, String>()
        for ((id, externalKey, url) in items) {
            val keys = listOfNotNull(
                externalKey.trim().lowercase().takeIf { it.isNotBlank() }?.let { "k:$it" },
                url.trim().lowercase().substringBefore('?').takeIf { it.isNotBlank() }?.let { "u:$it" }
            )
            val canonical = keys.firstNotNullOfOrNull { byKey[it] } ?: id
            keys.forEach { byKey.putIfAbsent(it, canonical) }
            result[id] = canonical
        }
        return result
    }
}

/** Speichert Stapel, gespielte IDs und Zeitstempel dauerhaft (übersteht Neustart und Stream-Abbruch). */
class BlockRotationStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("block_rotation", Context.MODE_PRIVATE)

    fun load(blockId: String): BlockRotation = runCatching {
        val o = JSONObject(prefs.getString("blocks", "{}")).optJSONObject(blockId.lowercase()) ?: return BlockRotation(blockId)
        BlockRotation(blockId, o.optJSONArray("queue").toList(), o.optJSONArray("played").toList(), o.optInt("cycle", 1))
    }.getOrDefault(BlockRotation(blockId))

    fun save(state: BlockRotation) {
        val all = runCatching { JSONObject(prefs.getString("blocks", "{}")) }.getOrDefault(JSONObject())
        all.put(state.blockId.lowercase(), JSONObject().apply {
            put("queue", JSONArray(state.queue)); put("played", JSONArray(state.played)); put("cycle", state.cycle)
        })
        prefs.edit().putString("blocks", all.toString()).apply()
    }

    fun recentlyPlayed(): Map<String, Long> = runCatching {
        val o = JSONObject(prefs.getString("recent", "{}"))
        o.keys().asSequence().associateWith { o.optLong(it) }
    }.getOrDefault(emptyMap())

    /** Nach jedem Video: Zeitpunkt merken, Einträge älter als 3 Tage löschen. */
    fun markPlayed(id: String, now: Long) {
        val next = recentlyPlayed().filterValues { now - it <= BlockRotationPolicy.RECENT_KEEP_MS } + (id to now)
        val o = JSONObject(); next.forEach { (k, v) -> o.put(k, v) }
        prefs.edit().putString("recent", o.toString()).apply()
    }

    private fun JSONArray?.toList(): MutableList<String> =
        if (this == null) mutableListOf() else (0 until length()).map { optString(it) }.filter { it.isNotBlank() }.toMutableList()
}
