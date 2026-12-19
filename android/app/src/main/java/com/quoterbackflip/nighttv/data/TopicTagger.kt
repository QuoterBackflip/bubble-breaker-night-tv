package com.quoterbackflip.nighttv.data

/**
 * Ordnet Videos automatisch einem Thema (für Themenblöcke) und einer Videoart zu –
 * anhand von Titel, Beschreibung und Suchbegriff. Deutsche und englische Stichwörter.
 * Reine Logik ohne Android – darum per Unit-Test prüfbar.
 */
object TopicTagger {
    /** Thema → Stichwörter (klein geschrieben, Wortanfang). Reihenfolge = Vorrang bei Gleichstand. */
    val topics: List<Pair<String, List<String>>> = listOf(
        "Weltraum" to listOf("space", "weltraum", "nasa", "rocket", "rakete", "moon", "mond", "mars", "apollo", "astronaut", "orbit", "satellit", "planet", "galax", "shuttle", "iss ", "spacex", "comet", "komet", "sterne", "universe", "universum"),
        "Tiere & Natur" to listOf("animal", "tier", "wildlife", "bird", "vogel", "vögel", "insect", "insekt", "forest", "wald", "nature", "natur", "dog", "hund", "cat ", "katze", "horse", "pferd", "bear", "bär", "fish", "fisch", "zoo", "flower", "blume", "plant", "pflanze"),
        "Meer & Ozean" to listOf("ocean", "ozean", "sea ", "meer", "underwater", "unterwasser", "coral", "koralle", "whale", "wal ", "shark", "hai ", "ship", "schiff", "boat", "boot", "harbor", "hafen", "navy"),
        "Wetter & Erde" to listOf("weather", "wetter", "storm", "sturm", "volcano", "vulkan", "earthquake", "erdbeben", "glacier", "gletscher", "climate", "klima", "desert", "wüste", "winter", "snow", "schnee", "flood", "flut"),
        "Technik & Maschinen" to listOf("machine", "maschine", "engine", "motor", "technology", "technik", "robot", "roboter", "electric", "elektr", "invention", "erfindung", "factory", "fabrik", "industr", "steel", "stahl", "manufactur", "atomic", "atom"),
        "Computer & Internet" to listOf("computer", "software", "hacker", "hacking", "internet", "linux", "programm", "coding", "security", "sicherheit", "crypto", "krypto", "chaos computer", "ccc", "algorithm", "algorithmus", "data ", "daten", "ki ", "artificial intelligence", "künstliche intelligenz"),
        "Wissenschaft" to listOf("science", "wissenschaft", "physics", "physik", "chemistry", "chemie", "biology", "biologie", "experiment", "laboratory", "labor", "research", "forschung", "math", "mathe"),
        "Medizin & Körper" to listOf("medic", "medizin", "health", "gesundheit", "doctor", "arzt", "hospital", "krankenhaus", "body", "körper", "nutrition", "ernährung", "hygiene"),
        "Verkehr & Reisen" to listOf("train", "zug", "railway", "eisenbahn", "car ", "auto ", "automobile", "highway", "autobahn", "airplane", "flugzeug", "aviation", "luftfahrt", "travel", "reise", "tourism", "tourismus", "traffic", "verkehr", "bicycle", "fahrrad"),
        "Städte & Leben" to listOf("city", "stadt", "town", "street", "straße", "people", "menschen", "family", "familie", "home", "house", "haus", "school", "schule", "work", "arbeit", "society", "gesellschaft"),
        "Geschichte" to listOf("history", "geschichte", "historic", "histor", "war ", "krieg", "ancient", "antike", "medieval", "mittelalter", "century", "jahrhundert", "wwii", "world war", "weltkrieg", "1900", "1910", "1920", "1930", "1940",
            "deutsches reich", "deutschen reich", "dritte reich", "drittes reich", "third reich", "reichstag", "kaiserreich", "kaiser", "weimar", "nazi", "hitler", "nationalsozial",
            "empire", "imperial", "revolution", "soldat", "soldier", "army", "armee", "wehrmacht", "front ", "1914", "1918", "1933", "1945", "dynast", "könig", "king", "queen", "königin"),
        "Retro & Werbung" to listOf("advertis", "werbung", "commercial", "reklame", "prelinger", "1950", "1960", "1970", "vintage", "retro", "educational film", "lehrfilm", "newsreel", "wochenschau", "propaganda", "social guidance"),
        "Animation & Cartoon" to listOf("animation", "animated", "animiert", "cartoon", "zeichentrick", "anime", "stop motion", "trickfilm", "blender", "3d"),
        "Musik & Tanz" to listOf("music", "musik", "concert", "konzert", "song", "jazz", "orchestra", "orchester", "dance", "tanz", "band ", "piano", "klavier"),
        "Sport & Spiel" to listOf("sport", "football", "fußball", "soccer", "olymp", "race", "rennen", "game", "spiel", "gaming", "boxing", "boxen", "tennis", "chess", "schach"),
        "Essen & Trinken" to listOf("food", "essen", "cook", "kochen", "kitchen", "küche", "recipe", "rezept", "bread", "brot", "coffee", "kaffee", "beer", "bier", "farm", "bauernhof", "agricultur", "landwirtschaft"),
        "Kunst & Kultur" to listOf("art ", "kunst", "museum", "painting", "malerei", "theater", "theatre", "film festival", "photograph", "fotograf", "design", "architecture", "architektur", "literatur", "poetry"),
        "Kurioses" to listOf("strange", "seltsam", "weird", "kurios", "mystery", "rätsel", "ufo", "magic", "zauber", "funny", "lustig", "comedy", "komödie")
    )

    /** Videoarten wie im Prüfen-Tab (documentary / film / music-video / other). */
    fun guessVideoType(text: String): String {
        val t = " ${text.lowercase()} "
        return when {
            listOf("music video", "musikvideo", "official video").any { it in t } -> "music-video"
            listOf("feature film", "spielfilm", "short film", "kurzfilm", "fiction", "movie", "silent film", "stummfilm").any { it in t } -> "film"
            listOf("documentary", "doku", "dokumentation", "lecture", "vortrag", "talk", "educational", "lehrfilm", "newsreel", "wochenschau", "report").any { it in t } -> "documentary"
            else -> "other"
        }
    }

    /**
     * Bestes Thema für ein Video. Titel zählt vierfach, Beschreibung einfach (höchstens 2 Treffer je Thema).
     * Der Suchbegriff entscheidet NIE allein: Er gibt nur einen Bonus für Themen, die Titel/Beschreibung schon nahelegen.
     * (Vorher landete z. B. ein Film über das Deutsche Reich unter „Medizin & Körper“, nur weil er bei der Suche
     * nach „medicine“ auftauchte.) Ohne jeden Treffer: „Gemischt“.
     */
    fun guessTopic(title: String, description: String, searchTerm: String): String {
        fun norm(t: String) = " ${t.lowercase().replace(Regex("[^\\p{L}\\p{N}]+"), " ")} "
        val t = norm(title); val d = norm(description.take(800)); val q = norm(searchTerm)
        var best: String? = null
        var bestScore = 0
        for ((topic, keywords) in topics) {
            fun hits(text: String) = keywords.count { kw -> text.contains(" ${kw.trimEnd()}") }
            val base = hits(t) * 4 + minOf(hits(d), 2)
            if (base == 0) continue
            val score = base + (if (hits(q) > 0) 1 else 0)
            if (score > bestScore) { best = topic; bestScore = score }
        }
        return best ?: com.quoterbackflip.nighttv.live.ProgramPlanner.FALLBACK_TOPIC
    }

}
