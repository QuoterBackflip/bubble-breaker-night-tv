package com.quoterbackflip.nighttv.data

import com.quoterbackflip.nighttv.model.ApprovalStatus
import com.quoterbackflip.nighttv.model.MediaItem
import com.quoterbackflip.nighttv.model.ProviderId
import com.quoterbackflip.nighttv.model.WorkflowArea
import java.net.URI

/** Enforces the same safe-source and manual-rights gate as the web app. */
object RightsGate {
    private const val MAX_BITRATE = 5_000_000L
    private val peerTubeInstances = setOf(
        "framatube.org",
        "tilvids.com",
        "peertube.tv",
        "diode.zone",
        "peertube.debian.social",
        "peertube.linuxrocks.online",
        "videos.trom.tf",
        "video.liberta.vip"
    )
    // Kein .ogv/.ogg: Theora kann der Android-Player (ExoPlayer) nicht abspielen.
    private val videoExtensions = Regex("\\.(mp4|webm|m4v)$", RegexOption.IGNORE_CASE)

    fun normalizeHttps(value: String): String {
        val uri = parse(value.trim()) ?: return ""
        if (uri.scheme != "https" || uri.host.isNullOrBlank() || uri.userInfo != null || uri.port != -1) return ""
        return uri.toASCIIString()
    }

    fun resolvePlayableStreamUrl(item: MediaItem): String {
        val safeDirect = isSafeMediaUrl(item.provider, item.directMediaUrl)
        val eligible = item.directSources.filter { source ->
            isSafeMediaUrl(item.provider, source.url) && source.bitrate in 1..MAX_BITRATE
        }
        val preferred = eligible.firstOrNull { it.url == item.selectedDirectSourceUrl }
            ?: eligible.minByOrNull { it.bitrate }
        if (preferred != null) return preferred.url
        val sourceDoesNotExposeBitrate = item.provider !in setOf(
            ProviderId.COMMONS,
            ProviderId.COMMONS_CC,
            ProviderId.INTERNET_ARCHIVE,
            ProviderId.OPEN_SOURCE_MOVIES,
            ProviderId.FEDFLIX,
            ProviderId.PRELINGER,
            ProviderId.NASA
        )
        return if (safeDirect && (item.directSources.isEmpty() || sourceDoesNotExposeBitrate)) item.directMediaUrl else ""
    }

    fun isSafeMediaUrl(provider: ProviderId, value: String): Boolean {
        val uri = parse(value) ?: return false
        if (uri.scheme != "https" || uri.host.isNullOrBlank() || uri.userInfo != null || uri.port != -1 || uri.query != null || uri.fragment != null) return false
        val host = uri.host.lowercase()
        val path = uri.path ?: return false
        return when (provider) {
            ProviderId.COMMONS, ProviderId.COMMONS_CC -> host == "upload.wikimedia.org" && videoExtensions.containsMatchIn(path)
            ProviderId.INTERNET_ARCHIVE, ProviderId.PRELINGER, ProviderId.OPEN_SOURCE_MOVIES, ProviderId.FEDFLIX -> {
                // archive.org/download/<id>/<datei> – Dateien dürfen auch in Unterordnern liegen.
                val parts = path.split('/').filter(String::isNotBlank)
                host == "archive.org" && parts.size in 3..6 && parts[0] == "download" &&
                    parts[1].matches(Regex("[A-Za-z0-9._-]{1,120}")) && parts.none { it == ".." || it == "." } &&
                    videoExtensions.containsMatchIn(parts.last())
            }
            ProviderId.CCC_MEDIA -> host == "cdn.media.ccc.de" && path.endsWith(".mp4", ignoreCase = true)
            ProviderId.PEERTUBE -> host in peerTubeInstances && validPeerTubeFilePath(path)
            ProviderId.BLENDER_OPEN_MOVIES -> host == "video.blender.org" &&
                Regex("^/object-storage/web_videos/[0-9a-f-]{36}-[0-9]{3,4}\\.mp4$", RegexOption.IGNORE_CASE).matches(path)
            ProviderId.NASA -> host == "images-assets.nasa.gov" && path.endsWith(".mp4", ignoreCase = true)
        }
    }

    /** Erster Grund, warum ein Video nicht gesendet werden darf – null heißt: darf. Für verständliche Meldungen. */
    fun blockReason(item: MediaItem): String? {
        val review = item.rightsReview
        val license = "${item.licenseName} ${item.licenseId} ${item.licenseUrl}"
        return when {
            canPlay(item) -> null
            resolvePlayableStreamUrl(item).isBlank() -> "keine Datei, die am Handy läuft"
            item.durationSeconds <= 0 -> "Länge unbekannt"
            item.durationSeconds > 150L * 60L -> "länger als 150 Minuten (${item.durationSeconds / 60} Min.)"
            item.durationSeconds < 20L * 60L && !(item.shortDurationException && item.shortDurationExceptionReviewedAt.isNotBlank()) -> "kürzer als 20 Minuten"
            Regex("(?i)(creativecommons\\.org/licenses/by-nc|\\bnon[- ]commercial\\b|\\bnc[- ]by\\b)").containsMatchIn(license) -> "Lizenz verbietet kommerzielle Nutzung (NC)"
            item.rightsEvidenceUrl.isNotBlank() && normalizeHttps(item.rightsEvidenceUrl).isBlank() -> "Rechte-Nachweis-Link ungültig"
            item.source.isBlank() -> "Quelle fehlt"
            item.noDerivatives && !review.noDerivativesTermsChecked -> "ND-Lizenz nicht geprüft"
            item.workflowArea == WorkflowArea.ARCHIVE -> "liegt im Archiv"
            else -> "Freigabe unvollständig"
        }
    }

    fun canPlay(item: MediaItem): Boolean {
        val runtimeAllowed = item.durationSeconds in 1L..(20L * 60L - 1L) &&
            item.shortDurationException && item.shortDurationExceptionReviewedAt.isNotBlank() ||
            item.durationSeconds in (20L * 60L)..(150L * 60L)
        val review = item.rightsReview
        val formatRightsOkay = when (item.videoType) {
            "music-video" -> review.musicAndMasterRightsChecked && review.visualRightsChecked
            "film" -> review.filmRightsChecked && review.visualRightsChecked
            else -> true
        }
        val rightsEvidenceOkay = item.provider != ProviderId.CCC_MEDIA && item.provider != ProviderId.NASA ||
            (review.userRightsAttested && !review.evidenceProvided) ||
            (item.rightsEvidenceUrl.isNotBlank() && item.rightsHolder.isNotBlank() &&
                item.rightsEvidenceUrl != item.originalPageUrl)
        val evidenceUrlOkay = item.rightsEvidenceUrl.isBlank() || normalizeHttps(item.rightsEvidenceUrl).isNotBlank()
        val nonCommercial = Regex("(?i)(creativecommons\\.org/licenses/by-nc|\\bnon[- ]commercial\\b|\\bnc[- ]by\\b)")
            .containsMatchIn("${item.licenseName} ${item.licenseId} ${item.licenseUrl}")
        return item.status == ApprovalStatus.APPROVED && item.workflowArea != WorkflowArea.ARCHIVE &&
            item.redistribution && runtimeAllowed && !nonCommercial && evidenceUrlOkay &&
            (!item.noDerivatives || review.noDerivativesTermsChecked) &&
            item.contentReview.outcome == "safe" && item.contentReview.reviewedAt.isNotBlank() &&
            item.contentReview.fullVideoAndAudioReviewed && (review.twitch || review.kick) &&
            review.creatorAndEmbeddedRightsChecked && review.reviewedAt.isNotBlank() &&
            formatRightsOkay && rightsEvidenceOkay && item.source.isNotBlank() && resolvePlayableStreamUrl(item).isNotBlank()
    }

    private fun validPeerTubeFilePath(path: String): Boolean =
        Regex("^/static/web-videos/[A-Za-z0-9._-]+\\.mp4$", RegexOption.IGNORE_CASE).matches(path) ||
            Regex("^/static/streaming-playlists/(hls|web-videos)/[0-9a-f-]{36}/[A-Za-z0-9._-]+\\.mp4$", RegexOption.IGNORE_CASE).matches(path)

    private fun parse(value: String): URI? = runCatching { URI(value) }.getOrNull()
}
