package com.quoterbackflip.nighttv.data

import com.quoterbackflip.nighttv.model.DirectSource
import com.quoterbackflip.nighttv.model.DiscoveryHit
import com.quoterbackflip.nighttv.model.LicenseSignalFilter
import com.quoterbackflip.nighttv.model.ProviderId
import com.quoterbackflip.nighttv.model.SourceFetchOutcome
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.nio.charset.StandardCharsets

/** Android equivalents of the project's discovery adapters. Every result remains a blocked candidate. */
class DiscoveryAdapters {
    val surpriseTopics = listOf(
        // Weltraum nur noch einmal drin (früher space/moon/rocket/mars/earth → zu viel Weltraum).
        "space", "ocean", "nature", "history", "animation", "science", "documentary",
        "weather", "volcano", "city", "train", "car", "airplane", "railroad", "farming", "fashion",
        "sailing", "circus", "theater", "comedy", "school", "family", "work", "advertising",
        "industry", "factory", "food", "cooking", "travel", "music", "dance", "sport", "education",
        "technology", "computer", "robot", "medicine", "animals", "birds", "sea", "desert", "winter",
        "newsreel", "1950s", "1960s", "cartoon", "film", "experiment", "physics", "chemistry", "art"
    )

    private enum class ArchiveScope {
        GENERAL,
        PRELINGER,
        OPEN_SOURCE_MOVIES,
        FEDFLIX
    }

    suspend fun searchProvider(
        provider: ProviderId,
        query: String,
        limit: Int = 6,
        filter: LicenseSignalFilter = LicenseSignalFilter.ALLOWED
    ): SourceFetchOutcome = withContext(Dispatchers.IO) {
        try {
            val found = when (provider) {
                ProviderId.COMMONS_CC -> searchCommons(query, limit, ccRestreamOnly = true, filter = filter)
                ProviderId.COMMONS -> searchCommons(query, limit, ccRestreamOnly = false)
                ProviderId.OPEN_SOURCE_MOVIES -> searchArchive(query, limit, ArchiveScope.OPEN_SOURCE_MOVIES, filter)
                ProviderId.FEDFLIX -> searchArchive(query, limit, ArchiveScope.FEDFLIX, filter)
                ProviderId.INTERNET_ARCHIVE -> searchArchive(query, limit, ArchiveScope.GENERAL, filter)
                ProviderId.PRELINGER -> searchArchive(query, limit, ArchiveScope.PRELINGER, filter)
                ProviderId.CCC_MEDIA -> searchCcc(query, limit)
                ProviderId.BLENDER_OPEN_MOVIES -> searchBlender(limit)
                ProviderId.PEERTUBE -> searchPeerTube(query, limit)
                ProviderId.NASA -> searchNasa(query, limit)
            }
            // Gemeinfreies zuerst vorschlagen, alles ohne passende Lizenz gar nicht erst.
            val hits = found.filter { LicenseRules.accepts(it, filter) }
                .sortedBy { if (LicenseRules.classify(it) == LicenseClass.PUBLIC_DOMAIN) 0 else 1 }
            val skipped = found.size - hits.size
            val note = if (skipped > 0) " $skipped ohne passende Lizenz aussortiert." else ""
            SourceFetchOutcome(provider, true, hits, (if (hits.isEmpty()) "Keine passenden Treffer gefunden." else "${hits.size} Treffer geladen.") + note)
        } catch (error: Exception) {
            SourceFetchOutcome(provider, false, emptyList(), error.message ?: "Quelle momentan nicht erreichbar.")
        }
    }

    private fun commonsPages(searchTerm: String): List<JSONObject> {
        val url = "https://commons.wikimedia.org/w/api.php?action=query&format=json&formatversion=2&generator=search" +
            "&gsrnamespace=6&gsrsearch=${enc(searchTerm)}&gsrlimit=50" +
            "&prop=imageinfo%7Cvideoinfo&iiprop=url%7Cmime%7Csize%7Cwidth%7Cheight%7Cmetadata%7Cextmetadata%7Cmediatype&viprop=duration%7Csize%7Cmime%7Cderivatives&origin=*"
        val pages = getJson(url).optJSONObject("query")?.optJSONArray("pages") ?: JSONArray()
        return (0 until pages.length()).mapNotNull { pages.optJSONObject(it) }
    }

    private fun searchCommons(query: String, limit: Int, ccRestreamOnly: Boolean = false, filter: LicenseSignalFilter = LicenseSignalFilter.ALL): List<DiscoveryHit> {
        // Commons speichert die Lizenz als strukturierte Angabe: P6216 = Urheberrechtsstatus, P275 = Lizenz.
        // Zwei getrennte Suchen, damit Gemeinfreies nicht zwischen CC-Videos untergeht.
        val base = "filetype:video filesize:>30000"
        val searches = if (!ccRestreamOnly) listOf("filetype:video $query") else buildList {
            add("$base haswbstatement:P6216=Q19652|P6216=Q88088423|P275=Q6938433 $query") // gemeinfrei, PD-gewidmet, CC0
            if (filter != LicenseSignalFilter.PUBLIC_DOMAIN_ONLY) {
                add("$base haswbstatement:P275=Q20007257|P275=Q18199165|P275=Q14947546|P275=Q14946043 $query") // CC BY / BY-SA 4.0 und 3.0
            }
        }
        var pages = searches.flatMap { commonsPages(it) }.distinctBy { it.optString("pageid") }
        // Ohne strukturierte Angaben normal suchen; die Lizenz wird unten ohnehin einzeln geprüft.
        if (pages.isEmpty() && ccRestreamOnly) pages = commonsPages("$base $query")
        val targetProvider = if (ccRestreamOnly) ProviderId.COMMONS_CC else ProviderId.COMMONS
        return pages.mapNotNull { page ->
            val info = page.optJSONArray("imageinfo")?.optJSONObject(0) ?: page.optJSONArray("videoinfo")?.optJSONObject(0) ?: return@mapNotNull null
            val meta = info.optJSONObject("extmetadata") ?: JSONObject()
            val metadata = info.optJSONObject("metadata") ?: JSONObject()
            val title = clean(page.optString("title").removePrefix("File:"))
            // Commons-Originale sind oft Theora (.ogv) oder hochbitratige WebM – das kann der Handy-Player nicht.
            // Darum die von Wikimedia umgewandelten Fassungen nehmen (MP4/H.264, sonst VP9/VP8-WebM bis 720p).
            val derivatives = page.optJSONArray("videoinfo")?.optJSONObject(0)?.optJSONArray("derivatives")
            val playable = commonsPlayable(derivatives, targetProvider)
            val original = info.optString("url")
            val originalOk = RightsGate.isSafeMediaUrl(targetProvider, original) &&
                !original.endsWith(".ogv", true) && !original.endsWith(".ogg", true)
            val direct = playable?.url ?: if (originalOk) original else return@mapNotNull null
            val duration = number(info.opt("duration")).toLong().takeIf { it > 0 } ?: parseDuration(meta.optJSONObject("Duration")?.optString("value") ?: "")
            // Wie bei allen anderen Quellen: nur 20–150 Minuten (Commons lieferte sonst viele 2-Minuten-Clips)
            if (duration !in 20L * 60..150L * 60) return@mapNotNull null
            val licenseName = meta.value("LicenseShortName")
            val licenseUrl = meta.value("LicenseUrl")
            val licenseId = LicenseRules.identify(licenseName, licenseUrl)
            if (licenseId.contains("NC", true) || licenseName.contains("non-commercial", true) || licenseUrl.contains("by-nc", true)) {
                return@mapNotNull null
            }
            if (ccRestreamOnly && licenseId.isBlank()) return@mapNotNull null
            val size = number(info.opt("size")).toLong().takeIf { it > 0 }
            val bitrate = size?.let { it * 8 / duration } ?: 0L
            val fileSources = when {
                playable != null -> listOf(playable)
                bitrate in 1..5_000_000 -> listOf(DirectSource(direct, "Original", bitrate, info.optInt("width"), info.optInt("height")))
                else -> emptyList()
            }
            val wikiTitle = page.optString("title").replace(" ", "_")
            DiscoveryHit(
                externalKey = "${if (ccRestreamOnly) "commons-cc" else "commons"}:${page.optString("pageid")}",
                title = title,
                provider = targetProvider,
                sourceLabel = if (ccRestreamOnly) "Wikimedia Commons · CC BY/SA/CC0" else "Wikimedia Commons",
                durationSeconds = duration,
                originalPageUrl = "https://commons.wikimedia.org/wiki/${enc(wikiTitle)}",
                directMediaUrl = direct,
                directSources = fileSources,
                licenseId = licenseId,
                licenseName = licenseName,
                licenseUrl = licenseUrl,
                rightsEvidenceUrl = licenseUrl,
                rightsHolder = meta.value("Artist"),
                description = meta.value("ImageDescription").ifBlank { metadata.optString("comment") },
                noDerivatives = licenseId.contains("ND", true),
                hasClearLicenseSignal = licenseId.isNotBlank(),
                videoType = "other",
                safeStreamWarning = "Commons-Metadaten sind nur ein Rechtehinweis; Musik, Drittmaterial und Weiterübertragung manuell prüfen."
            )
        }
    }

    private suspend fun searchArchive(query: String, limit: Int, scopeMode: ArchiveScope, filter: LicenseSignalFilter): List<DiscoveryHit> = coroutineScope {
        val currentYear = java.util.Calendar.getInstance().get(java.util.Calendar.YEAR)
        val terms = archiveTerms(query)
        val scope = when (scopeMode) {
            ArchiveScope.PRELINGER -> "collection:prelinger AND mediatype:movies AND ($terms)"
            ArchiveScope.OPEN_SOURCE_MOVIES -> "collection:opensource_movies AND mediatype:movies AND ($terms)"
            ArchiveScope.FEDFLIX -> "collection:FedFlix AND mediatype:movies AND ($terms)"
            ArchiveScope.GENERAL -> "mediatype:movies AND ($terms)"
        } +
            " AND NOT access-restricted-item:true AND NOT collection:stream_only"
        val targetProvider = when (scopeMode) {
            ArchiveScope.PRELINGER -> ProviderId.PRELINGER
            ArchiveScope.OPEN_SOURCE_MOVIES -> ProviderId.OPEN_SOURCE_MOVIES
            ArchiveScope.FEDFLIX -> ProviderId.FEDFLIX
            ArchiveScope.GENERAL -> ProviderId.INTERNET_ARCHIVE
        }
        val prefix = when (scopeMode) {
            ArchiveScope.PRELINGER -> "prelinger"
            ArchiveScope.OPEN_SOURCE_MOVIES -> "osm"
            ArchiveScope.FEDFLIX -> "fedflix"
            ArchiveScope.GENERAL -> "ia"
        }
        // Beliebteste zuerst (meist echte Filme statt Upload-Schrott), dazu ein Zufalls-Versatz,
        // damit nicht jede Suche dieselben Titel liefert.
        val rows = (limit * 3).coerceIn(1, 40)
        val page = if (query.isBlank()) 1 else (1..2).random()
        fun docsFor(clause: String): List<JSONObject> {
            val searchUrl = "https://archive.org/advancedsearch.php?q=${enc(scope + clause)}&fl%5B%5D=identifier&fl%5B%5D=title&fl%5B%5D=creator&fl%5B%5D=licenseurl" +
                "&sort%5B%5D=downloads+desc&rows=$rows&page=$page&output=json"
            var docs = getJson(searchUrl).optJSONObject("response")?.optJSONArray("docs") ?: JSONArray()
            if (docs.length() == 0 && page > 1) {
                docs = getJson(searchUrl.replace("&page=$page", "&page=1")).optJSONObject("response")?.optJSONArray("docs") ?: JSONArray()
            }
            return (0 until docs.length()).mapNotNull { docs.optJSONObject(it) }
        }
        // Gemeinfrei und CC BY/SA abwechselnd, höchstens 40 zusammen (jeder Treffer kostet eine weitere Abfrage).
        val lists = LicenseRules.archiveClauses(filter, targetProvider, currentYear).map { docsFor(it) }
        val docList = (0 until (lists.maxOfOrNull { it.size } ?: 0)).flatMap { i -> lists.mapNotNull { it.getOrNull(i) } }
            .distinctBy { it.optString("identifier") }
            .take(40)
            .filter { it.optString("identifier").matches(Regex("[A-Za-z0-9._-]{1,120}")) }
        // Metadaten parallel laden (max. 6 gleichzeitig) – nacheinander dauerte das über eine Minute.
        val gate = Semaphore(6)
        val details = docList.map { doc ->
            async(Dispatchers.IO) {
                gate.withPermit {
                    doc to runCatching { getJson("https://archive.org/metadata/${enc(doc.optString("identifier"))}") }.getOrNull()
                }
            }
        }.awaitAll()
        val results = mutableListOf<DiscoveryHit>()
        for ((doc, detailOrNull) in details) {
            val id = doc.optString("identifier")
            val detail = detailOrNull ?: continue
            val metadata = detail.optJSONObject("metadata") ?: JSONObject()
            val collections = metadata.optJSONArray("collection")?.stringsOrSingle(metadata.optString("collection"))
                ?: listOf(metadata.optString("collection")).filter(String::isNotBlank)
            if (scopeMode == ArchiveScope.PRELINGER && collections.none { it.equals("prelinger", true) }) continue
            if (scopeMode == ArchiveScope.OPEN_SOURCE_MOVIES && collections.none { it.equals("opensource_movies", true) }) continue
            if (scopeMode == ArchiveScope.FEDFLIX && collections.none { it.equals("fedflix", true) }) continue
            val files = detail.optJSONArray("files") ?: continue
            val fileList = (0 until files.length()).mapNotNull { files.optJSONObject(it) }
            // Abgeleitete Dateien haben manchmal keine eigene Länge: dann die längste Angabe des Eintrags nehmen.
            val itemSeconds = fileList.maxOfOrNull { archiveSeconds(it.opt("length")) }?.takeIf { it > 0 }
                ?: archiveSeconds(metadata.optString("runtime"))
            fileList.forEach { f -> if (archiveSeconds(f.opt("length")) <= 0 && itemSeconds > 0) f.put("length", itemSeconds.toString()) }
            // ExoPlayer kann kein Theora (.ogv) dekodieren. Deshalb nur MP4/M4V/WebM,
            // bevorzugt die H.264-Ableitungen von archive.org, dann die kleinste Bitrate.
            val file = fileList
                .filter { f -> archivePlaybackRank(f) < Int.MAX_VALUE }
                .filter { f -> archiveSeconds(f.opt("length")) in 1200.0..9000.0 && number(f.opt("size")) > 0 }
                .sortedWith(compareBy<JSONObject>(
                    { if (archiveBitrate(it) in 1..5_000_000) 0 else 1 },
                    { archivePlaybackRank(it) },
                    { archiveBitrate(it) }
                ))
                .firstOrNull() ?: continue
            val duration = archiveSeconds(file.opt("length")).toLong()
            val filename = file.optString("name")
            if (filename.contains('/') || filename.contains("..")) continue
            val mediaUrl = "https://archive.org/download/${enc(id)}/${encPath(filename)}"
            if (!RightsGate.isSafeMediaUrl(targetProvider, mediaUrl)) continue
            val bitrate = archiveBitrate(file)
            val sources = if (bitrate in 1..5_000_000) listOf(DirectSource(mediaUrl, filename, bitrate)) else emptyList()
            val licenseUrl = clean(metadata.optString("licenseurl").ifBlank { doc.optString("licenseurl") })
            val licenseName = LicenseRules.identify(licenseUrl, licenseUrl)
            if (licenseName.contains("NC", true) || licenseUrl.contains("by-nc", true)) continue
            // „Public Domain“ kann auf archive.org jeder Uploader anklicken. Nur glauben, wenn Sammlung oder Alter passen.
            val year = Regex("(1[89]|20)\\d{2}").find(metadata.optString("year").ifBlank { metadata.optString("date") })?.value?.toIntOrNull()
            val unproven = (licenseName == "Public domain" || licenseName.startsWith("CC0")) &&
                !LicenseRules.isPlausiblePublicDomain(collections, year, currentYear)
            results += DiscoveryHit(
                externalKey = "$prefix:$id",
                title = clean(metadata.optString("title").ifBlank { doc.optString("title", id) }),
                provider = targetProvider,
                sourceLabel = targetProvider.displayName,
                durationSeconds = duration,
                originalPageUrl = "https://archive.org/details/${enc(id)}",
                directMediaUrl = mediaUrl,
                directSources = sources,
                licenseId = if (unproven) "" else licenseName,
                licenseName = if (unproven) LicenseRules.UNPROVEN_LABEL else licenseName.ifBlank { "Keine maschinenlesbare Freigabe" },
                licenseUrl = licenseUrl,
                rightsEvidenceUrl = licenseUrl,
                rightsHolder = clean(metadata.optString("creator")),
                description = clean(metadata.optString("description")),
                noDerivatives = licenseName.contains("ND", true),
                hasClearLicenseSignal = licenseName.isNotBlank() && !unproven,
                safeStreamWarning = "Internet-Archive-Lizenzangaben sind Suchhinweise; Rechtekette und Twitch-/Kick-Rechte gesondert prüfen."
            )
            if (results.size >= limit) break
        }
        results
    }

    /** Suchwort nur in Titel, Thema und Beschreibung suchen statt in allen Feldern. */
    private fun archiveTerms(query: String): String {
        val words = query.replace(Regex("[^\\p{L}\\p{N}\\s-]"), " ").trim().split(Regex("\\s+")).filter(String::isNotBlank).take(4)
        if (words.isEmpty()) return "mediatype:movies"
        val joined = words.joinToString(" AND ")
        return "title:($joined) OR subject:($joined) OR description:($joined)"
    }

    private fun searchCcc(query: String, limit: Int): List<DiscoveryHit> {
        val response = getJson("https://api.media.ccc.de/public/events/search?q=${enc(query)}&page=1")
        val events = response.optJSONArray("events") ?: JSONArray()
        return (0 until events.length()).mapNotNull { i ->
            var event = events.optJSONObject(i) ?: return@mapNotNull null
            val detailUrl = event.optString("url")
            if (detailUrl.startsWith("https://api.media.ccc.de/public/events/")) event = runCatching { getJson(detailUrl) }.getOrDefault(event)
            val recordings = event.optJSONArray("recordings") ?: return@mapNotNull null
            val recording = (0 until recordings.length()).mapNotNull { recordings.optJSONObject(it) }
                .filter { it.optString("mime_type") == "video/mp4" && RightsGate.isSafeMediaUrl(ProviderId.CCC_MEDIA, it.optString("recording_url")) }
                .maxByOrNull { it.optInt("width") } ?: return@mapNotNull null
            val duration = number(recording.opt("length")).toLong()
            if (duration !in 1200..9000) return@mapNotNull null
            val guid = event.optString("guid").ifBlank { event.optString("slug") }
            val media = recording.optString("recording_url")
            DiscoveryHit(
                externalKey = "ccc:$guid", title = clean(event.optString("title")).ifBlank { "CCC-Aufzeichnung" }, provider = ProviderId.CCC_MEDIA,
                sourceLabel = "CCC media.ccc.de", durationSeconds = duration,
                originalPageUrl = event.optString("frontend_link").ifBlank { "https://media.ccc.de/v/${enc(event.optString("slug"))}" },
                directMediaUrl = media, directSources = listOf(DirectSource(media, "MP4", 0)),
                licenseId = "", licenseName = "Lizenz im Video oder beim Veranstalter einzeln prüfen", licenseUrl = "",
                rightsEvidenceUrl = "", rightsHolder = event.optString("persons"), description = clean(event.optString("description")),
                noDerivatives = false, safeStreamWarning = "CCC nennt keine strukturierte Lizenz; Rechte müssen vor Freigabe manuell geklärt werden."
            )
        }.take(limit)
    }

    private fun searchBlender(limit: Int): List<DiscoveryHit> {
        val films = listOf(
            Triple("bf1f3fb5-b119-4f9f-9930-8e20e892b898", "Big Buck Bunny", "https://peach.blender.org/about/"),
            Triple("0eb052d0-fd51-43e6-aa33-ecdbf77a5d40", "Sintel", "https://durian.blender.org/sharing/"),
            Triple("8533ea43-4271-4a57-9694-e9d0b35e1aa1", "Tears of Steel", "https://mango.blender.org/about/")
        )
        return films.take(limit).mapNotNull { (uuid, expectedTitle, rightsUrl) ->
            val search = getJson("https://video.blender.org/api/v1/search/videos?search=${enc(expectedTitle)}&count=10").optJSONArray("data") ?: return@mapNotNull null
            val summary = (0 until search.length()).mapNotNull { search.optJSONObject(it) }.firstOrNull { it.optString("uuid").equals(uuid, true) } ?: return@mapNotNull null
            val detail = getJson("https://video.blender.org/api/v1/videos/${enc(uuid)}")
            val files = detail.optJSONArray("files") ?: return@mapNotNull null
            val file = (0 until files.length()).mapNotNull { files.optJSONObject(it) }
                .firstOrNull { RightsGate.isSafeMediaUrl(ProviderId.BLENDER_OPEN_MOVIES, it.optString("fileUrl").ifBlank { it.optString("fileDownloadUrl") }) }
                ?: return@mapNotNull null
            val media = file.optString("fileUrl").ifBlank { file.optString("fileDownloadUrl") }
            val duration = number(detail.opt("duration")).toLong()
            if (duration !in 300..9000) return@mapNotNull null
            DiscoveryHit(
                externalKey = "blender:$uuid", title = clean(detail.optString("name")).ifBlank { expectedTitle }, provider = ProviderId.BLENDER_OPEN_MOVIES,
                sourceLabel = "Blender Open Movies", durationSeconds = duration,
                originalPageUrl = "https://video.blender.org/videos/watch/$uuid", directMediaUrl = media,
                directSources = listOf(DirectSource(media, "Blender MP4", 0)), licenseId = "CC BY 3.0", licenseName = "CC BY 3.0 (Filmseite)",
                licenseUrl = rightsUrl, rightsEvidenceUrl = rightsUrl, rightsHolder = "Blender Foundation",
                description = clean(detail.optString("description")), noDerivatives = false, hasClearLicenseSignal = true,
                safeStreamWarning = "Abspann erhalten; Musik-, Drittmaterial- sowie Twitch-/Kick-Rechte zusätzlich prüfen."
            )
        }
    }

    private fun searchPeerTube(query: String, limit: Int): List<DiscoveryHit> {
        val hosts = listOf(
            "https://framatube.org",
            "https://tilvids.com",
            "https://peertube.tv",
            "https://diode.zone",
            "https://peertube.debian.social",
            "https://peertube.linuxrocks.online",
            "https://videos.trom.tf",
            "https://video.liberta.vip"
        )
        val perInstanceCap = ((limit + 2) / 3).coerceAtLeast(2)
        val results = mutableListOf<DiscoveryHit>()
        for (host in hosts) {
            if (results.size >= limit) break
            val search = runCatching {
                getJson("$host/api/v1/search/videos?search=${enc(query)}&count=${limit.coerceIn(1, 10)}&durationMin=1200&durationMax=9000&nsfw=false&isLocal=true&licenceOneOf=1&licenceOneOf=2&licenceOneOf=7&licenceOneOf=8&sort=-publishedAt")
            }.getOrNull() ?: continue
            val videos = search.optJSONArray("data") ?: continue
            var hostAdded = 0
            for (i in 0 until videos.length()) {
                val summary = videos.optJSONObject(i) ?: continue
                val uuid = summary.optString("uuid")
                val duration = number(summary.opt("duration")).toLong()
                if (!uuid.matches(Regex("[0-9a-fA-F-]{36}")) || duration !in 1200..9000 || summary.optBoolean("isLive")) continue
                val detail = runCatching { getJson("$host/api/v1/videos/${enc(uuid)}") }.getOrNull() ?: continue
                val files = detail.optJSONArray("files") ?: continue
                // Manche Instanzen haben nur HLS-Streams (keine Einzeldateien) → dann auch dort nach MP4 schauen.
                val allFiles = (0 until files.length()).mapNotNull { files.optJSONObject(it) } +
                    (detail.optJSONArray("streamingPlaylists")?.let { pls ->
                        (0 until pls.length()).flatMap { i ->
                            val pf = pls.optJSONObject(i)?.optJSONArray("files") ?: return@flatMap emptyList()
                            (0 until pf.length()).mapNotNull { pf.optJSONObject(it) }
                        }
                    } ?: emptyList())
                val playable = allFiles.filter { f ->
                    RightsGate.isSafeMediaUrl(ProviderId.PEERTUBE, f.optString("fileUrl").ifBlank { f.optString("fileDownloadUrl") }) &&
                        f.optJSONObject("resolution")?.optInt("id", 1) != 0 // 0 = nur Ton
                }
                fun res(f: JSONObject) = f.optJSONObject("resolution")?.optInt("id", 0) ?: 0
                // Höchstens 720p: 1080p/4K-Dateien ruckelten oder ließen sich auf dem Handy oft gar nicht abspielen.
                val file = playable.filter { res(it) in 1..720 }.maxByOrNull { res(it) }
                    ?: playable.minByOrNull { res(it).takeIf { r -> r > 0 } ?: Int.MAX_VALUE }
                    ?: continue
                val media = file.optString("fileUrl").ifBlank { file.optString("fileDownloadUrl") }
                val license = detail.optJSONObject("licence") ?: summary.optJSONObject("licence") ?: JSONObject()
                val licenseIdNum = license.optInt("id", -1)
                val licenseName = clean(license.optString("label")).ifBlank { "Lizenz unbekannt" }
                if (licenseIdNum in setOf(4, 5, 6) || licenseName.contains("non-commercial", true) || licenseName.contains("NC", true)) continue
                results += DiscoveryHit(
                    externalKey = "pt:${host.removePrefix("https://")}:$uuid",
                    title = clean(detail.optString("name")).ifBlank { clean(summary.optString("name")) },
                    provider = ProviderId.PEERTUBE,
                    sourceLabel = "PeerTube · ${host.removePrefix("https://")}",
                    durationSeconds = duration,
                    originalPageUrl = "$host/videos/watch/$uuid",
                    directMediaUrl = media,
                    directSources = listOf(DirectSource(media, "MP4", 0)),
                    licenseId = if (licenseIdNum > 0) "PeerTube:$licenseIdNum" else "",
                    licenseName = licenseName,
                    licenseUrl = "",
                    rightsEvidenceUrl = "",
                    rightsHolder = clean(detail.optJSONObject("account")?.optString("displayName").orEmpty()),
                    description = clean(detail.optString("description")),
                    noDerivatives = licenseIdNum == 3,
                    hasClearLicenseSignal = licenseIdNum in setOf(1, 2, 7, 8),
                    safeStreamWarning = "PeerTube-Lizenzfeld ist eine Uploaderangabe; Rechte und Musik manuell prüfen."
                )
                hostAdded += 1
                if (hostAdded >= perInstanceCap || results.size >= limit) break
            }
        }
        return results
    }

    private fun searchNasa(query: String, limit: Int): List<DiscoveryHit> {
        // Mehr anfragen als gebraucht: Ohne abspielbare MP4 fliegt ein Treffer raus.
        val search = getJson("https://images-api.nasa.gov/search?q=${enc(query)}&media_type=video&page_size=${(limit * 3).coerceIn(1, 60)}")
        val items = search.optJSONObject("collection")?.optJSONArray("items") ?: JSONArray()
        val results = mutableListOf<DiscoveryHit>()
        for (i in 0 until items.length()) {
            val item = items.optJSONObject(i) ?: continue
            val data = item.optJSONArray("data")?.optJSONObject(0) ?: continue
            val id = data.optString("nasa_id")
            if (id.isBlank() || data.optString("media_type") != "video") continue
            // Die Suche liefert keine Videodatei, sondern nur eine Liste (collection.json).
            // Daraus nehmen wir eine direkte MP4: mobile/medium zuerst (klein, H.264, läuft auf dem Handy).
            val assets = runCatching { getJson("https://images-api.nasa.gov/asset/${enc(id)}").optJSONObject("collection")?.optJSONArray("items") }.getOrNull() ?: continue
            val hrefs = (0 until assets.length()).mapNotNull { assets.optJSONObject(it)?.optString("href") }
                .map { it.replaceFirst("http://", "https://").replace(" ", "%20") }
            val mp4s = hrefs.filter { RightsGate.isSafeMediaUrl(ProviderId.NASA, it) }
            val media = mp4s.firstOrNull { it.endsWith("~mobile.mp4", true) }
                ?: mp4s.firstOrNull { it.endsWith("~medium.mp4", true) }
                ?: mp4s.firstOrNull { it.endsWith("~small.mp4", true) }
                ?: mp4s.firstOrNull { !it.endsWith("~orig.mp4", true) }
                ?: mp4s.firstOrNull()
                ?: continue
            var duration = number(data.opt("duration_seconds")).toLong()
            if (duration <= 0) {
                val metaUrl = hrefs.firstOrNull { it.endsWith("/metadata.json", true) }
                if (metaUrl != null) duration = runCatching { nasaDuration(getJson(metaUrl)) }.getOrDefault(0L)
            }
            // Wie bei allen Quellen: nur Sendungen ab 20 Min. (NASA lieferte fast nur 1–5-Min.-Clips → viel kurzer Weltraum-Inhalt).
            if (duration !in 20L * 60..150L * 60) continue
            val center = clean(data.optString("center"))
            results += DiscoveryHit(
                externalKey = "nasa:$id", title = clean(data.optString("title")).ifBlank { id }, provider = ProviderId.NASA,
                sourceLabel = ProviderId.NASA.displayName, durationSeconds = duration.coerceAtLeast(0),
                originalPageUrl = "https://images.nasa.gov/details/${enc(id)}", directMediaUrl = media,
                directSources = emptyList(),
                licenseId = "", licenseName = "NASA-Material (US-Regierung, i. d. R. gemeinfrei) – Fremdmaterial je Video prüfen",
                licenseUrl = "https://www.nasa.gov/nasa-brand-center/images-and-media/", rightsEvidenceUrl = "",
                rightsHolder = clean(data.optString("photographer")).ifBlank { if (center.isBlank()) "NASA" else "NASA ($center)" },
                description = clean(data.optString("description")), noDerivatives = false,
                discoveryOnly = false,
                safeStreamWarning = "NASA-Videos sind meist frei nutzbar, können aber fremde Musik, Logos oder Aufnahmen enthalten. Vor der Freigabe ganz ansehen und Rechte bestätigen."
            )
            if (results.size >= limit) break
        }
        return results
    }

    /** Dauer aus NASAs metadata.json (z. B. „0:02:31“, „151.2 s“ oder Sekunden als Zahl). */
    private fun nasaDuration(meta: JSONObject): Long {
        for (key in listOf("QuickTime:Duration", "Composite:Duration", "Media:Duration", "XMP:Duration", "Duration")) {
            val raw = meta.opt(key) ?: continue
            val text = raw.toString().trim()
            Regex("^(\\d{1,3}):(\\d{1,2}):(\\d{1,2}(?:\\.\\d+)?)$").find(text)?.let { m ->
                return (m.groupValues[1].toLong() * 3600 + m.groupValues[2].toLong() * 60 + m.groupValues[3].toDouble()).toLong()
            }
            Regex("^(\\d+(?:\\.\\d+)?)\\s*s").find(text)?.let { return it.groupValues[1].toDouble().toLong() }
            text.toDoubleOrNull()?.takeIf { it > 0 }?.let { return it.toLong() }
        }
        return 0L
    }

    private fun getJson(address: String): JSONObject {
        val connection = URL(address).openConnection() as HttpURLConnection
        connection.connectTimeout = 10_000
        connection.readTimeout = 15_000
        connection.setRequestProperty("Accept", "application/json")
        connection.setRequestProperty("User-Agent", "BubbleBreakerNightTV/0.1 (Android local discovery)")
        try {
            val code = connection.responseCode
            if (code !in 200..299) throw IllegalStateException("HTTP $code")
            val body = connection.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            return JSONObject(body)
        } finally {
            connection.disconnect()
        }
    }

    private fun JSONObject.value(key: String): String {
        val value = opt(key)
        return if (value is JSONObject) clean(value.optString("value")) else clean(optString(key))
    }

    private fun JSONArray.stringsOrSingle(single: String): List<String> =
        if (length() == 0) listOf(single).filter(String::isNotBlank) else (0 until length()).mapNotNull { optString(it).takeIf(String::isNotBlank) }

    private fun parseDuration(value: String): Long {
        val parts = value.trim().split(':').mapNotNull(String::toLongOrNull)
        return when (parts.size) {
            3 -> parts[0] * 3600 + parts[1] * 60 + parts[2]
            2 -> parts[0] * 60 + parts[1]
            1 -> parts[0]
            else -> 0
        }
    }

    private fun number(value: Any?): Double = value?.toString()?.toDoubleOrNull() ?: 0.0
    private fun clean(value: String): String = value.replace(Regex("<[^>]*>"), " ").replace("&amp;", "&").replace("&quot;", "\"")
        .replace("&#39;", "'").replace(Regex("\\s+"), " ").trim().take(1600)
    private fun enc(value: String): String = URLEncoder.encode(value, StandardCharsets.UTF_8.name())

    /** Pfadsegment kodieren: URLEncoder macht aus Leerzeichen "+", das in URL-Pfaden kein Leerzeichen ist. */
    private fun encPath(value: String): String = enc(value).replace("+", "%20")

    /** Beste abspielbare Commons-Umwandlung: MP4 (H.264) vor VP9 vor VP8, höchstens 720p. */
    private fun commonsPlayable(derivatives: JSONArray?, provider: ProviderId): DirectSource? {
        if (derivatives == null) return null
        val list = (0 until derivatives.length()).mapNotNull { derivatives.optJSONObject(it) }
            .map { d ->
                val src = d.optString("src").replaceFirst("http://", "https://")
                val type = d.optString("type").lowercase()
                val height = d.optInt("height").takeIf { it > 0 } ?: Regex("\\.(\\d{3,4})p\\.").find(src)?.groupValues?.get(1)?.toIntOrNull() ?: 0
                val rank = when {
                    type.contains("mp4") || src.endsWith(".mp4", true) -> 0
                    type.contains("vp9") || src.contains(".vp9.") -> 1
                    type.contains("webm") || src.endsWith(".webm", true) -> 2
                    else -> 9
                }
                Triple(d, src, rank to height)
            }
            .filter { (_, src, rh) -> rh.first < 9 && rh.second in 1..720 && RightsGate.isSafeMediaUrl(provider, src) }
            .sortedWith(compareBy({ it.third.first }, { -it.third.second }))
        val (d, src, rh) = list.firstOrNull() ?: return null
        val bandwidth = d.optLong("bandwidth").takeIf { it > 0 } ?: 1_500_000L
        return DirectSource(src, "Commons ${rh.second}p", bandwidth.coerceAtMost(5_000_000L), d.optInt("width"), rh.second)
    }

    /** archive.org liefert "length" als Sekunden ("1234.5") oder als "HH:MM:SS" / "MM:SS". */
    internal fun archiveSeconds(value: Any?): Double {
        val text = value?.toString()?.trim().orEmpty()
        text.toDoubleOrNull()?.let { return it }
        val parts = text.split(':')
        if (parts.size !in 2..3) return 0.0
        val numbers = parts.map { it.toDoubleOrNull() ?: return 0.0 }
        return numbers.fold(0.0) { total, part -> total * 60 + part }
    }

    private fun archiveBitrate(file: JSONObject): Long {
        val duration = archiveSeconds(file.opt("length"))
        return if (duration > 0) (number(file.opt("size")) * 8 / duration).toLong() else 0L
    }

    /** Kleinere Zahl = besser abspielbar. Int.MAX_VALUE = auf Android nicht abspielbar. */
    internal fun archivePlaybackRank(file: JSONObject): Int {
        val extension = file.optString("name").substringAfterLast('.', "").lowercase()
        val format = file.optString("format").lowercase()
        return when {
            // Nur Formate, die der Player am Handy sicher kann. Unbekannte MP4-Originale
            // (oft MPEG-2/HEVC/kaputte Container) sind der Hauptgrund für „spielt nicht ab“.
            extension in setOf("mp4", "m4v") && (format.contains("h.264") || format.contains("512kb")) -> 0
            extension in setOf("mp4", "m4v") && format == "mpeg4" -> 1
            extension == "webm" && (format.contains("webm") || format.contains("vp8") || format.contains("vp9")) -> 2
            else -> Int.MAX_VALUE
        }
    }
}
