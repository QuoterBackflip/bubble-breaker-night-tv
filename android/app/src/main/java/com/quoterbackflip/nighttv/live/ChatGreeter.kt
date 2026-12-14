package com.quoterbackflip.nighttv.live

/**
 * Begrüßungs-Bot: Wer zum ersten Mal in den Chat schreibt, gilt als neuer Zuschauer.
 * Höchstens alle [intervalMs] (Standard 5 Minuten) wird der neueste noch nicht begrüßte
 * Zuschauer im Sendebild willkommen geheißen. Bekannte Bots und der eigene Kanal werden ignoriert.
 * Reine Logik ohne Android – darum per Unit-Test prüfbar.
 */
class ChatGreeter(
    private val intervalMs: Long = DEFAULT_INTERVAL_MS,
    ignoredNames: Set<String> = emptySet()
) {
    private val ignored = (KNOWN_BOTS + ignoredNames.map { it.lowercase() }).toSet()
    private val seen = mutableSetOf<String>()
    private val waiting = ArrayDeque<String>()
    private var lastGreetingAt: Long? = null

    /** Meldet eine Chat-Nachricht. Gibt true zurück, wenn die Person neu ist. */
    fun onChatter(platform: String, user: String): Boolean {
        val name = user.trim()
        if (name.isBlank() || name.lowercase() in ignored) return false
        if (!seen.add("$platform:${name.lowercase()}")) return false
        waiting.addLast(name)
        return true
    }

    /** Name zum Begrüßen, wenn es Zeit ist und jemand Neues da ist – sonst null. */
    fun due(nowMs: Long): String? {
        val last = lastGreetingAt
        if (last != null && nowMs - last < intervalMs) return null
        val newest = waiting.removeLastOrNull() ?: return null
        // Alle, die vor dem Neuesten kamen, gelten als mitbegrüßt.
        waiting.clear()
        lastGreetingAt = nowMs
        return newest
    }

    companion object {
        const val DEFAULT_INTERVAL_MS = 5 * 60_000L
        private val KNOWN_BOTS = setOf("nightbot", "streamelements", "streamlabs", "moobot", "fossabot", "botrixoficial", "kickbot", "sery_bot", "wizebot")
    }
}
