package com.quoterbackflip.nighttv.live

/**
 * Zuschauer-Abstimmung während der Live-Sendung.
 *
 * Pro Clip stehen bis zu drei kommende Videos zur Wahl. Zuschauer schreiben „1“, „2“ oder „3“
 * (auch „!1“, „#2“ …) in den Twitch- oder Kick-Chat. Jede Person hat eine Stimme pro Runde
 * und kann sie ändern. „!skip“ bzw. „!weiter“ sammelt Stimmen zum Überspringen.
 * Reine Logik ohne Android – darum per Unit-Test prüfbar.
 */
class ChatPoll(val options: List<Option>, private val skipThreshold: Int = DEFAULT_SKIP_THRESHOLD) {
    data class Option(val id: String, val title: String)

    sealed interface Result {
        data object Ignored : Result
        data class Voted(val optionIndex: Int, val changed: Boolean) : Result
        data class SkipVote(val count: Int, val needed: Int, val reached: Boolean) : Result
    }

    private val votes = linkedMapOf<String, Int>()
    private val skippers = linkedSetOf<String>()
    private var skipFired = false

    val counts: List<Int> get() = options.indices.map { index -> votes.values.count { it == index } }
    val totalVotes: Int get() = votes.size
    val skipCount: Int get() = skippers.size
    val neededSkips: Int get() = skipThreshold

    /** user sollte plattformgebunden sein, z. B. „twitch:name“ oder „kick:name“. */
    fun handle(user: String, message: String): Result {
        val key = user.trim().lowercase()
        if (key.isBlank()) return Result.Ignored
        val text = message.trim().lowercase()
        if (text in SKIP_COMMANDS) {
            if (skipFired) return Result.Ignored
            if (!skippers.add(key)) return Result.Ignored
            val reached = skippers.size >= skipThreshold
            if (reached) skipFired = true
            return Result.SkipVote(skippers.size, skipThreshold, reached)
        }
        val match = VOTE.matchEntire(text) ?: return Result.Ignored
        val index = match.groupValues[1].toInt() - 1
        if (index !in options.indices) return Result.Ignored
        val previous = votes.put(key, index)
        if (previous == index) return Result.Ignored
        return Result.Voted(index, changed = previous != null)
    }

    /** Gewinner nur, wenn überhaupt abgestimmt wurde. Gleichstand: das früher gelistete Video gewinnt. */
    fun winner(): Option? {
        if (votes.isEmpty()) return null
        val c = counts
        val best = c.indices.maxByOrNull { c[it] * 10 - it } ?: return null
        return options.getOrNull(best)
    }

    companion object {
        const val DEFAULT_SKIP_THRESHOLD = 2
        private val VOTE = Regex("^[!#]?\\s*([1-9])$")
        private val SKIP_COMMANDS = setOf("!skip", "!weiter", "!next", "!nächstes")

        /** Die nächsten Videos der Sendereihenfolge als Wahlmöglichkeiten (ohne den laufenden Clip). */
        fun optionsFrom(upcomingIds: List<String>, titles: Map<String, String>, currentId: String?, max: Int = 3): List<Option> =
            upcomingIds.asSequence()
                .filter { it != currentId && titles.containsKey(it) }
                .distinct()
                .take(max)
                .map { Option(it, titles.getValue(it)) }
                .toList()
    }
}
