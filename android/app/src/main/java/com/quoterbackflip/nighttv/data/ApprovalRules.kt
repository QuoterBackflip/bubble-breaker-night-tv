package com.quoterbackflip.nighttv.data

import com.quoterbackflip.nighttv.model.ApprovalStatus
import com.quoterbackflip.nighttv.model.ContentReview
import com.quoterbackflip.nighttv.model.MediaItem
import com.quoterbackflip.nighttv.model.ProviderId
import com.quoterbackflip.nighttv.model.RightsReview
import com.quoterbackflip.nighttv.model.WorkflowArea

/**
 * Freigabe-Abkürzungen:
 * - [quickApprove]: Schnellprüfung – du hast das Video angesehen und gibst es mit einem Tipp frei.
 * - [autoApprove]: Auto-Freigabe ohne dich, nur für eindeutig freie Quellen und nur für Kick.
 * - [allowedOn]: Darf ein Video an die gerade aktiven Plattformen gesendet werden?
 */
object ApprovalRules {
    const val AUTO_MARK = "AUTO"

    fun isAutoApproved(item: MediaItem) = item.contentReview.notes.startsWith(AUTO_MARK)

    /** Ein Video muss für jede Plattform freigegeben sein, an die gerade gesendet wird. */
    fun allowedOn(item: MediaItem, twitch: Boolean, kick: Boolean): Boolean =
        (!twitch || item.rightsReview.twitch) && (!kick || item.rightsReview.kick)

    fun quickApprove(item: MediaItem, kick: Boolean, twitch: Boolean, now: String): MediaItem {
        require(kick || twitch) { "Mindestens eine Plattform wählen." }
        val short = item.durationSeconds in 1 until 20 * 60
        return item.copy(
            status = ApprovalStatus.APPROVED,
            workflowArea = WorkflowArea.SEND_LIST,
            redistribution = true,
            shortDurationException = short,
            shortDurationExceptionReviewedAt = if (short) now else "",
            contentReview = ContentReview(outcome = "safe", fullVideoAndAudioReviewed = true, reviewedAt = now, notes = "Schnellprüfung"),
            rightsReview = RightsReview(
                twitch = twitch,
                kick = kick,
                creatorAndEmbeddedRightsChecked = true,
                noDerivativesTermsChecked = item.noDerivatives,
                filmRightsChecked = item.videoType == "film",
                musicAndMasterRightsChecked = item.videoType == "music-video",
                visualRightsChecked = item.videoType == "film" || item.videoType == "music-video",
                userRightsAttested = true,
                evidenceProvided = false,
                reviewedAt = now
            )
        )
    }

    private val trustedByProvider = setOf(ProviderId.NASA, ProviderId.FEDFLIX, ProviderId.BLENDER_OPEN_MOVIES)
    private val licenseOk = Regex("(?i)(public domain|gemeinfrei|\\bcc0\\b|cc by(?:-sa)?\\b(?!-n))")
    private val licenseBad = Regex("(?i)(\\bnc\\b|-nc|non[- ]commercial|\\bnd\\b|-nd|no ?deriv)")
    private val musicHint = Regex("(?i)(music|musik|song|concert|konzert|soundtrack|remix|\\bdj\\b|band\\b)")

    /** Warum ein Video NICHT automatisch freigegeben wird – null heißt: darf. */
    fun autoBlockReason(item: MediaItem): String? {
        val license = "${item.licenseName} ${item.licenseId} ${item.licenseUrl}"
        return when {
            item.status == ApprovalStatus.APPROVED -> "schon freigegeben"
            item.provider !in trustedByProvider &&
                item.provider !in setOf(ProviderId.COMMONS, ProviderId.COMMONS_CC, ProviderId.OPEN_SOURCE_MOVIES) -> "Quelle nicht für Auto-Freigabe vorgesehen"
            item.provider !in trustedByProvider && !licenseOk.containsMatchIn(license) -> "keine eindeutig freie Lizenz"
            licenseBad.containsMatchIn(license) || item.noDerivatives -> "Lizenz mit NC/ND"
            item.videoType == "film" || item.videoType == "music-video" -> "Film/Musikvideo braucht deine Prüfung"
            musicHint.containsMatchIn("${item.title} ${item.genre}") -> "Hinweis auf Musik"
            item.durationSeconds !in 20L * 60..150L * 60 -> "Länge außerhalb 20–150 Min."
            RightsGate.resolvePlayableStreamUrl(item).isBlank() -> "keine abspielbare Datei"
            else -> null
        }
    }

    /** Nur Kick, nie Twitch. Ergebnis landet direkt in der Sendeliste, gekennzeichnet als automatisch. */
    fun autoApprove(item: MediaItem, now: String): MediaItem? {
        if (autoBlockReason(item) != null) return null
        return quickApprove(item, kick = true, twitch = false, now = now).copy(
            contentReview = ContentReview(outcome = "safe", fullVideoAndAudioReviewed = true, reviewedAt = now, notes = "$AUTO_MARK: sichere Quelle/Lizenz, nicht angesehen"),
            safeStreamNote = "Automatisch freigegeben (nur Kick, nicht angesehen). " + item.safeStreamNote
        )
    }
}
