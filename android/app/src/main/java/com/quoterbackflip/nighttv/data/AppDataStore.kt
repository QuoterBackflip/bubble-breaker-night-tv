package com.quoterbackflip.nighttv.data

import android.content.Context
import android.util.AtomicFile
import com.quoterbackflip.nighttv.model.ApprovalStatus
import com.quoterbackflip.nighttv.model.ContentReview
import com.quoterbackflip.nighttv.model.DirectSource
import com.quoterbackflip.nighttv.model.MediaItem
import com.quoterbackflip.nighttv.model.ProviderId
import com.quoterbackflip.nighttv.model.RightsReview
import com.quoterbackflip.nighttv.model.WorkflowArea
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/** Small, dependency-free JSON store for the private app catalog. */
class AppDataStore(context: Context) {
    private val directory = File(context.filesDir, "night-tv-data").apply { mkdirs() }
    private val catalogFile = AtomicFile(File(directory, "catalog.json"))
    private val rejectedFile = AtomicFile(File(directory, "rejected_ids.json"))
    private val checkpointFile = AtomicFile(File(directory, "playback_checkpoint.json"))

    val storagePathDescription: String
        get() = directory.absolutePath

    fun loadCatalog(): List<MediaItem> = runCatching {
        val text = catalogFile.baseFile.takeIf(File::exists)?.readText(Charsets.UTF_8) ?: return emptyList()
        val json = JSONArray(text)
        (0 until json.length()).mapNotNull { index -> runCatching { json.getJSONObject(index).toMediaItem() }.getOrNull() }
    }.getOrDefault(emptyList())

    fun saveCatalog(items: List<MediaItem>) {
        writeAtomically(catalogFile, JSONArray().apply { items.forEach { put(it.toJson()) } }.toString())
    }

    fun loadRejectedKeys(): Set<String> = runCatching {
        val text = rejectedFile.baseFile.takeIf(File::exists)?.readText(Charsets.UTF_8) ?: return emptySet()
        val json = JSONArray(text)
        (0 until json.length()).mapNotNull { json.optString(it).takeIf(String::isNotBlank) }.toSet()
    }.getOrDefault(emptySet())

    fun saveRejectedKeys(keys: Set<String>) {
        writeAtomically(rejectedFile, JSONArray(keys.sorted()).toString())
    }

    fun loadPlaybackCheckpoint(): com.quoterbackflip.nighttv.ui.PlaybackCheckpoint? = runCatching {
        val text = checkpointFile.baseFile.takeIf(File::exists)?.readText(Charsets.UTF_8) ?: return null
        val json = JSONObject(text)
        com.quoterbackflip.nighttv.ui.PlaybackCheckpoint(
            itemId = json.optString("itemId"),
            streamUrl = json.optString("streamUrl"),
            positionMs = json.optLong("positionMs", 0L),
            savedAtEpochMs = json.optLong("savedAtEpochMs", 0L),
            wasPlaying = json.optBoolean("wasPlaying", false)
        )
    }.getOrNull()

    fun savePlaybackCheckpoint(checkpoint: com.quoterbackflip.nighttv.ui.PlaybackCheckpoint) {
        val json = JSONObject().apply {
            put("itemId", checkpoint.itemId)
            put("streamUrl", checkpoint.streamUrl)
            put("positionMs", checkpoint.positionMs)
            put("savedAtEpochMs", checkpoint.savedAtEpochMs)
            put("wasPlaying", checkpoint.wasPlaying)
        }
        writeAtomically(checkpointFile, json.toString())
    }

    fun clearPlaybackCheckpoint() {
        runCatching {
            if (checkpointFile.baseFile.exists()) checkpointFile.baseFile.delete()
        }
    }

    /** Sicherung als JSON-Text (ohne Streamschlüssel oder Konto-Zugänge). */
    fun exportBackup(items: List<MediaItem>, rejectedKeys: Set<String>, exportedAt: String): String =
        JSONObject().apply {
            put("format", BackupPolicy.FORMAT)
            put("version", BackupPolicy.VERSION)
            put("exportedAt", exportedAt)
            put("catalog", JSONArray().apply { items.forEach { put(it.toJson()) } })
            put("rejectedKeys", JSONArray(rejectedKeys.sorted()))
        }.toString(2)

    /** Liest eine Sicherung; wirft IllegalArgumentException mit verständlicher Meldung. */
    fun parseBackup(text: String): CatalogBackup {
        val json = runCatching { JSONObject(text) }.getOrNull()
            ?: throw IllegalArgumentException("Die Datei ist keine gültige Night-TV-Sicherung.")
        require(json.optString("format") == BackupPolicy.FORMAT) { "Die Datei ist keine Night-TV-Sicherung." }
        require(json.optInt("version", 0) in 1..BackupPolicy.VERSION) { "Diese Sicherung stammt aus einer neueren App-Version." }
        val catalogJson = json.optJSONArray("catalog") ?: JSONArray()
        val items = (0 until catalogJson.length()).mapNotNull { index ->
            runCatching { catalogJson.getJSONObject(index).toMediaItem() }.getOrNull()
        }
        val rejectedJson = json.optJSONArray("rejectedKeys") ?: JSONArray()
        val rejected = (0 until rejectedJson.length()).mapNotNull { rejectedJson.optString(it).takeIf(String::isNotBlank) }.toSet()
        return CatalogBackup(items, rejected, json.optString("exportedAt"))
    }

    private fun writeAtomically(file: AtomicFile, contents: String) {
        var stream: java.io.FileOutputStream? = null
        try {
            stream = file.startWrite()
            stream.write(contents.toByteArray(Charsets.UTF_8))
            stream.fd.sync()
            file.finishWrite(stream)
        } catch (error: Throwable) {
            stream?.let(file::failWrite)
            throw error
        }
    }

    private fun MediaItem.toJson() = JSONObject().apply {
        put("id", id); put("externalKey", externalKey); put("title", title)
        put("provider", provider.wireValue); put("source", source); put("genre", genre); put("videoType", videoType)
        put("status", status.wireValue); put("workflowArea", workflowArea.wireValue); put("redistribution", redistribution)
        put("durationSeconds", durationSeconds); put("shortDurationException", shortDurationException)
        put("shortDurationExceptionReviewedAt", shortDurationExceptionReviewedAt); put("originalPageUrl", originalPageUrl)
        put("directMediaUrl", directMediaUrl); put("selectedDirectSourceUrl", selectedDirectSourceUrl)
        put("directSources", JSONArray().apply { directSources.forEach { put(JSONObject().apply {
            put("url", it.url); put("label", it.label); put("bitrate", it.bitrate); put("width", it.width); put("height", it.height)
        }) } })
        put("licenseId", licenseId); put("licenseName", licenseName); put("licenseUrl", licenseUrl)
        put("rightsEvidenceUrl", rightsEvidenceUrl); put("rightsHolder", rightsHolder); put("noDerivatives", noDerivatives)
        put("blockedReason", blockedReason); put("safeStreamNote", safeStreamNote)
        put("contentReview", JSONObject().apply {
            put("outcome", contentReview.outcome); put("fullVideoAndAudioReviewed", contentReview.fullVideoAndAudioReviewed)
            put("reviewedAt", contentReview.reviewedAt); put("notes", contentReview.notes)
        })
        put("rightsReview", JSONObject().apply {
            put("twitch", rightsReview.twitch); put("kick", rightsReview.kick)
            put("creatorAndEmbeddedRightsChecked", rightsReview.creatorAndEmbeddedRightsChecked)
            put("noDerivativesTermsChecked", rightsReview.noDerivativesTermsChecked)
            put("filmRightsChecked", rightsReview.filmRightsChecked); put("musicAndMasterRightsChecked", rightsReview.musicAndMasterRightsChecked)
            put("visualRightsChecked", rightsReview.visualRightsChecked); put("userRightsAttested", rightsReview.userRightsAttested)
            put("evidenceProvided", rightsReview.evidenceProvided); put("reviewedAt", rightsReview.reviewedAt)
        })
    }

    private fun JSONObject.toMediaItem(): MediaItem {
        val content = optJSONObject("contentReview") ?: JSONObject()
        val rights = optJSONObject("rightsReview") ?: JSONObject()
        val sourceJson = optJSONArray("directSources") ?: JSONArray()
        val sources = (0 until sourceJson.length()).mapNotNull { index ->
            val item = sourceJson.optJSONObject(index) ?: return@mapNotNull null
            DirectSource(item.optString("url"), item.optString("label"), item.optLong("bitrate"), item.optInt("width"), item.optInt("height"))
        }
        return MediaItem(
            id = optString("id"), externalKey = optString("externalKey"), title = optString("title"),
            provider = ProviderId.fromWire(optString("provider")), source = optString("source"),
            genre = optString("genre"), videoType = optString("videoType", "other"),
            status = ApprovalStatus.fromWire(optString("status")), workflowArea = WorkflowArea.fromWire(optString("workflowArea")),
            redistribution = optBoolean("redistribution"), durationSeconds = optLong("durationSeconds"),
            shortDurationException = optBoolean("shortDurationException"),
            shortDurationExceptionReviewedAt = optString("shortDurationExceptionReviewedAt"),
            originalPageUrl = optString("originalPageUrl"), directMediaUrl = optString("directMediaUrl"),
            selectedDirectSourceUrl = optString("selectedDirectSourceUrl"), directSources = sources,
            licenseId = optString("licenseId"), licenseName = optString("licenseName"), licenseUrl = optString("licenseUrl"),
            rightsEvidenceUrl = optString("rightsEvidenceUrl"), rightsHolder = optString("rightsHolder"),
            noDerivatives = optBoolean("noDerivatives"), blockedReason = optString("blockedReason"), safeStreamNote = optString("safeStreamNote"),
            contentReview = ContentReview(
                outcome = content.optString("outcome", "pending"),
                fullVideoAndAudioReviewed = content.optBoolean("fullVideoAndAudioReviewed"),
                reviewedAt = content.optString("reviewedAt"), notes = content.optString("notes")
            ),
            rightsReview = RightsReview(
                twitch = rights.optBoolean("twitch"), kick = rights.optBoolean("kick"),
                creatorAndEmbeddedRightsChecked = rights.optBoolean("creatorAndEmbeddedRightsChecked"),
                noDerivativesTermsChecked = rights.optBoolean("noDerivativesTermsChecked"),
                filmRightsChecked = rights.optBoolean("filmRightsChecked"),
                musicAndMasterRightsChecked = rights.optBoolean("musicAndMasterRightsChecked"),
                visualRightsChecked = rights.optBoolean("visualRightsChecked"),
                userRightsAttested = rights.optBoolean("userRightsAttested"), evidenceProvided = rights.optBoolean("evidenceProvided"),
                reviewedAt = rights.optString("reviewedAt")
            )
        )
    }
}
