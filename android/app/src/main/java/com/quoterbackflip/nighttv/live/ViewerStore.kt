package com.quoterbackflip.nighttv.live

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** Ein Themenwunsch aus dem Chat („!wunsch Dinosaurier“). */
data class TopicWish(val topic: String, val user: String, val platform: String, val createdAt: Long)

/**
 * Gemeinsamer Speicher für Zuschauerdaten, den App-Oberfläche und Live-Sendung teilen:
 * Wunschliste, Beliebtheit pro Video und Thema, bereits gesendete Wunschvideos.
 */
class ViewerStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("viewer_prefs", Context.MODE_PRIVATE)

    // ---- Wunschliste -------------------------------------------------------------
    fun wishes(): List<TopicWish> = runCatching {
        val array = JSONArray(prefs.getString("wishes", "[]"))
        (0 until array.length()).mapNotNull { i ->
            val o = array.optJSONObject(i) ?: return@mapNotNull null
            TopicWish(o.optString("topic"), o.optString("user"), o.optString("platform"), o.optLong("createdAt"))
        }.filter { it.topic.isNotBlank() }
    }.getOrDefault(emptyList())

    /** Gibt false zurück, wenn das Thema schon auf der Liste steht. */
    fun addWish(wish: TopicWish): Boolean {
        val current = wishes()
        if (current.any { ProgramPlanner.sameTopic(it.topic, wish.topic) }) return false
        saveWishes((current + wish).takeLast(MAX_WISHES))
        return true
    }

    fun removeWish(topic: String) = saveWishes(wishes().filterNot { ProgramPlanner.sameTopic(it.topic, topic) })

    private fun saveWishes(list: List<TopicWish>) {
        val array = JSONArray()
        list.forEach { array.put(JSONObject().put("topic", it.topic).put("user", it.user).put("platform", it.platform).put("createdAt", it.createdAt)) }
        prefs.edit().putString("wishes", array.toString()).apply()
    }

    // ---- Beliebtheit -------------------------------------------------------------
    fun itemScores(): Map<String, Int> = readMap("itemScores")
    fun topicScores(): Map<String, Int> = readMap("topicScores")

    fun addScore(itemId: String, topic: String, delta: Int) {
        if (delta == 0) return
        writeMap("itemScores", itemScores().toMutableMap().apply { put(itemId, ((get(itemId) ?: 0) + delta).coerceIn(-20, 20)) })
        val key = ProgramPlanner.normalizeTopic(topic).lowercase()
        writeMap("topicScores", topicScores().toMutableMap().apply { put(key, ((get(key) ?: 0) + delta).coerceIn(-20, 20)) })
    }

    // ---- Stimmen je Video (top/neutral/flop) und automatisches Aussortieren ---------------
    /** Stimmen je Video: Triple(top, neutral, flop). */
    fun itemVotes(): Map<String, Triple<Int, Int, Int>> = runCatching {
        val o = JSONObject(prefs.getString("itemVotes", "{}"))
        o.keys().asSequence().associateWith { k ->
            val a = o.optJSONArray(k)
            Triple(a?.optInt(0) ?: 0, a?.optInt(1) ?: 0, a?.optInt(2) ?: 0)
        }
    }.getOrDefault(emptyMap())

    /** Stimmen einer Runde dazuzählen; gibt die neuen Gesamtstimmen zurück. */
    fun addVotes(itemId: String, top: Int, neutral: Int, flop: Int): Triple<Int, Int, Int> {
        val all = itemVotes().toMutableMap()
        val old = all[itemId] ?: Triple(0, 0, 0)
        val next = Triple(old.first + top, old.second + neutral, old.third + flop)
        all[itemId] = next
        val o = JSONObject()
        all.forEach { (k, v) -> o.put(k, org.json.JSONArray().put(v.first).put(v.second).put(v.third)) }
        prefs.edit().putString("itemVotes", o.toString()).apply()
        return next
    }

    /** Stimmen eines Videos zurücksetzen (z. B. wenn es von der Ruheliste zurück in die Sendeliste kommt). */
    fun resetVotes(itemId: String) {
        val all = itemVotes() - itemId
        val o = JSONObject()
        all.forEach { (k, v) -> o.put(k, org.json.JSONArray().put(v.first).put(v.second).put(v.third)) }
        prefs.edit().putString("itemVotes", o.toString()).apply()
    }

    /** Videos, die der Chat aussortiert hat – laufen nicht mehr, die App entfernt sie aus der Sendeliste. */
    fun autoRemovedIds(): Set<String> = prefs.getStringSet("autoRemovedIds", emptySet()).orEmpty().toSet()
    fun markAutoRemoved(itemId: String) = prefs.edit().putStringSet("autoRemovedIds", autoRemovedIds() + itemId).apply()
    fun clearAutoRemoved(ids: Set<String>) = prefs.edit().putStringSet("autoRemovedIds", autoRemovedIds() - ids).apply()

    // ---- Gesendete Wunschvideos ----------------------------------------------------
    fun airedWishIds(): Set<String> = prefs.getStringSet("airedWishIds", emptySet()).orEmpty().toSet()
    fun markWishAired(itemId: String) = prefs.edit().putStringSet("airedWishIds", airedWishIds() + itemId).apply()

    private fun readMap(key: String): Map<String, Int> = runCatching {
        val o = JSONObject(prefs.getString(key, "{}"))
        o.keys().asSequence().associateWith { o.optInt(it) }
    }.getOrDefault(emptyMap())

    private fun writeMap(key: String, map: Map<String, Int>) {
        val o = JSONObject()
        map.forEach { (k, v) -> o.put(k, v) }
        prefs.edit().putString(key, o.toString()).apply()
    }

    companion object {
        const val MAX_WISHES = 20
        /** Ab diesem Wert schlägt die App vor, ein Video aus der Sendeliste zu nehmen. */
        const val FLOP_HINT_SCORE = -3
        /** Erst ab so vielen Stimmen wird entschieden – neue Videos bekommen also erst eine faire Chance. */
        const val MIN_VOTES_FOR_REMOVAL = 5

        /**
         * Automatisch aussortieren, wenn genug Stimmen da sind und klar „flop“ überwiegt:
         * mindestens [MIN_VOTES_FOR_REMOVAL] Stimmen, mindestens 60 % flop und mehr flop als top.
         */
        fun shouldRemove(top: Int, neutral: Int, flop: Int): Boolean {
            val total = top + neutral + flop
            return total >= MIN_VOTES_FOR_REMOVAL && flop * 100 >= total * 60 && flop > top
        }

        /** „!wunsch Dinosaurier im Eis“ → „Dinosaurier im Eis“, sonst null. */
        fun parseWish(text: String): String? {
            val m = Regex("^!(wunsch|wish|thema)\\s+(.{2,40})$", RegexOption.IGNORE_CASE).matchEntire(text.trim()) ?: return null
            val topic = m.groupValues[2].replace(Regex("[^\\p{L}\\p{N} \\-]"), "").trim()
            return if (topic.length < 2) null else ProgramPlanner.normalizeTopic(topic)
        }
    }
}
