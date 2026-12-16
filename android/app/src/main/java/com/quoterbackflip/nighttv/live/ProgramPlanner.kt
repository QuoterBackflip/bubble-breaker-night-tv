package com.quoterbackflip.nighttv.live

/**
 * Themenblöcke für die Live-Sendung: Ein Block = ein Thema mit bis zu [BLOCK_SIZE] Videos.
 * Auswahl ist reiner Zufall; Chat-Bewertungen werden nur erfasst (Gewichtung ist möglich, wird aber nicht genutzt).
 * Reine Logik ohne Android – darum per Unit-Test prüfbar.
 */
object ProgramPlanner {
    const val BLOCK_SIZE = 3
    const val FALLBACK_TOPIC = "Gemischt"

    data class Clip(val id: String, val topic: String, val wishBy: String = "")

    fun normalizeTopic(raw: String): String {
        val cleaned = raw.trim().replace(Regex("\\s+"), " ").take(40)
        if (cleaned.isBlank()) return FALLBACK_TOPIC
        return cleaned.replaceFirstChar { it.uppercase() }
    }

    fun sameTopic(a: String, b: String) = normalizeTopic(a).equals(normalizeTopic(b), ignoreCase = true)

    /** Offener Zuschauerwunsch hat Vorrang: freigegebenes Wunschvideo, das noch nicht lief. */
    fun nextWish(clips: List<Clip>, airedWishIds: Set<String>): Clip? =
        clips.firstOrNull { it.wishBy.isNotBlank() && it.id !in airedWishIds }

    /**
     * Nächstes Video im laufenden Thema, das in diesem Block noch nicht lief.
     * Gewichtet nach Beliebtheit: Gewicht = max(1, 3 + Punkte).
     */
    fun pickInTopic(clips: List<Clip>, topic: String, playedInBlock: Set<String>, recent: List<String>, scores: Map<String, Int>, random: (Int) -> Int): Clip? {
        val pool = clips.filter { sameTopic(it.topic, topic) && it.id !in playedInBlock }
        if (pool.isEmpty()) return null
        // Kürzlich gelaufene nach hinten, sofern es Alternativen gibt.
        val fresh = pool.filter { it.id !in recent }.ifEmpty { pool }
        return weightedPick(fresh, { (3 + (scores[it.id] ?: 0)).coerceAtLeast(1) }, random)
    }

    fun remainingInTopic(clips: List<Clip>, topic: String, playedInBlock: Set<String>): Int =
        clips.count { sameTopic(it.topic, topic) && it.id !in playedInBlock }

    /** Bis zu [max] Themen zur Abstimmung (ohne das laufende), beliebte Themen bevorzugt. */
    fun topicOptions(clips: List<Clip>, currentTopic: String, topicScores: Map<String, Int>, random: (Int) -> Int, max: Int = 3): List<String> {
        val topics = clips.map { normalizeTopic(it.topic) }.distinctBy { it.lowercase() }
            .filterNot { sameTopic(it, currentTopic) }
            .toMutableList()
        val result = mutableListOf<String>()
        while (result.size < max && topics.isNotEmpty()) {
            val pick = weightedPick(topics, { (3 + (topicScores[it.lowercase()] ?: 0)).coerceAtLeast(1) }, random) ?: break
            result += pick
            topics.remove(pick)
        }
        return result
    }

    fun <T> weightedPick(items: List<T>, weight: (T) -> Int, random: (Int) -> Int): T? {
        if (items.isEmpty()) return null
        val weights = items.map(weight)
        val total = weights.sum()
        if (total <= 0) return items.first()
        var roll = random(total)
        items.forEachIndexed { index, item ->
            roll -= weights[index]
            if (roll < 0) return item
        }
        return items.last()
    }
}
