package com.quoterbackflip.nighttv.model

enum class WorkflowArea(val wireValue: String) {
    REVIEW("review"),
    LIBRARY("library"),
    SEND_LIST("send-list"),
    ARCHIVE("archive");

    companion object {
        fun fromWire(value: String?): WorkflowArea =
            entries.firstOrNull { it.wireValue == value } ?: REVIEW
    }
}

enum class ApprovalStatus(val wireValue: String) {
    CANDIDATE("candidate"),
    APPROVED("approved"),
    BLOCKED("blocked");

    companion object {
        fun fromWire(value: String?): ApprovalStatus =
            entries.firstOrNull { it.wireValue == value } ?: CANDIDATE
    }
}

enum class ProviderId(
    val wireValue: String,
    val displayName: String,
    val shortName: String,
    val discoveryOnly: Boolean = false,
    val isCcRestreamFocused: Boolean = false
) {
    COMMONS_CC("commons-cc", "Commons · gemeinfrei + CC BY / SA", "Commons CC", isCcRestreamFocused = true),
    OPEN_SOURCE_MOVIES("opensource-movies", "Open Source Movies (IA · CC/PD)", "Open Source", isCcRestreamFocused = true),
    FEDFLIX("fedflix", "FedFlix / NARA (IA · PD)", "FedFlix", isCcRestreamFocused = true),
    PEERTUBE("peertube", "PeerTube · 8 CC-Instanzen", "PeerTube", isCcRestreamFocused = true),
    BLENDER_OPEN_MOVIES("blender-open-movies", "Blender Open Movies · CC BY 3.0", "Blender", isCcRestreamFocused = true),
    PRELINGER("prelinger", "Prelinger Archives", "Prelinger"),
    CCC_MEDIA("ccc-media", "CCC media.ccc.de", "CCC"),
    COMMONS("commons", "Wikimedia Commons (alle)", "Commons"),
    INTERNET_ARCHIVE("internet-archive", "Internet Archive", "Archive"),
    NASA("nasa", "NASA (Rechte je Video prüfen)", "NASA");

    companion object {
        fun fromWire(value: String?): ProviderId =
            entries.firstOrNull { it.wireValue == value } ?: INTERNET_ARCHIVE
    }
}

enum class VideoTypeOption(val wireValue: String, val label: String) {
    DOCUMENTARY("documentary", "Doku / Vortrag"),
    FILM("film", "Film"),
    MUSIC_VIDEO("music-video", "Musikvideo"),
    OTHER("other", "Sonstiges");

    companion object {
        fun fromWire(value: String?): VideoTypeOption =
            entries.firstOrNull { it.wireValue == value } ?: OTHER
    }
}

enum class LicenseSignalFilter(val label: String) {
    ALLOWED("Erlaubt (gemeinfrei + CC BY/SA)"),
    PUBLIC_DOMAIN_ONLY("Nur gemeinfrei"),
    ALLOW_DERIVATIVES_ONLY("Bearbeitung erlaubt (ohne ND)"),
    ALL("Alle Treffer (selbst prüfen)")
}

enum class ReviewFilter(val label: String) {
    ALL("Alle"),
    CANDIDATES("Gesperrt"),
    APPROVED("Freigegeben")
}

data class DirectSource(
    val url: String,
    val label: String,
    val bitrate: Long,
    val width: Int = 0,
    val height: Int = 0
)

data class ContentReview(
    val outcome: String = "pending",
    val fullVideoAndAudioReviewed: Boolean = false,
    val reviewedAt: String = "",
    val notes: String = ""
)

data class RightsReview(
    val twitch: Boolean = false,
    val kick: Boolean = false,
    val creatorAndEmbeddedRightsChecked: Boolean = false,
    val noDerivativesTermsChecked: Boolean = false,
    val filmRightsChecked: Boolean = false,
    val musicAndMasterRightsChecked: Boolean = false,
    val visualRightsChecked: Boolean = false,
    val userRightsAttested: Boolean = false,
    val evidenceProvided: Boolean = false,
    val reviewedAt: String = ""
)

data class MediaItem(
    val id: String,
    val externalKey: String,
    val title: String,
    val provider: ProviderId,
    val source: String,
    val genre: String = "",
    val videoType: String = "other",
    val status: ApprovalStatus = ApprovalStatus.CANDIDATE,
    val workflowArea: WorkflowArea = WorkflowArea.REVIEW,
    val redistribution: Boolean = false,
    val durationSeconds: Long = 0,
    val shortDurationException: Boolean = false,
    val shortDurationExceptionReviewedAt: String = "",
    val originalPageUrl: String = "",
    val directMediaUrl: String = "",
    val selectedDirectSourceUrl: String = "",
    val directSources: List<DirectSource> = emptyList(),
    val licenseId: String = "",
    val licenseName: String = "",
    val licenseUrl: String = "",
    val rightsEvidenceUrl: String = "",
    val rightsHolder: String = "",
    val noDerivatives: Boolean = false,
    val blockedReason: String = "",
    val safeStreamNote: String = "",
    val contentReview: ContentReview = ContentReview(),
    val rightsReview: RightsReview = RightsReview(),
    /** Name der Person, deren Chat-Wunsch („!wunsch …“) zu diesem Video geführt hat. */
    val wishBy: String = ""
)

data class DiscoveryHit(
    val externalKey: String,
    val title: String,
    val provider: ProviderId,
    val sourceLabel: String,
    val durationSeconds: Long,
    val originalPageUrl: String,
    val directMediaUrl: String,
    val directSources: List<DirectSource>,
    val licenseId: String,
    val licenseName: String,
    val licenseUrl: String,
    val rightsEvidenceUrl: String,
    val rightsHolder: String,
    val description: String,
    val noDerivatives: Boolean,
    val hasClearLicenseSignal: Boolean = false,
    val videoType: String = "other",
    val isShortFilmExceptionEligible: Boolean = false,
    val discoveryOnly: Boolean = false,
    val safeStreamWarning: String = "",
    val alreadyStagedOrRejected: Boolean = false,
    /** Suchbegriff, der zu diesem Treffer geführt hat – wird zum Thema des Videos. */
    val searchTopic: String = "",
    val wishBy: String = ""
)

data class SourceFetchOutcome(
    val provider: ProviderId,
    val ok: Boolean,
    val hits: List<DiscoveryHit> = emptyList(),
    val message: String = ""
)
