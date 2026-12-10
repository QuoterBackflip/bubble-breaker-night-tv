package com.quoterbackflip.nighttv.ui

import java.io.File

enum class PlaybackErrorAction {
    WAIT_FOR_RECONNECT,
    RETRY_CURRENT_STREAM,
    SKIP_TO_NEXT_VIDEO,
    PAUSE_WITH_ERROR_LIMIT
}

data class PlaybackErrorDecision(
    val action: PlaybackErrorAction,
    val consecutiveFailures: Int,
    val retriedCurrentItem: Boolean,
    val userNotice: String
)

data class PlaybackCheckpoint(
    val itemId: String,
    val streamUrl: String,
    val positionMs: Long,
    val savedAtEpochMs: Long,
    val wasPlaying: Boolean
)

data class ResumeTarget(
    val itemId: String,
    val positionMs: Long,
    val ageSeconds: Long
)

object PlaybackResumePolicy {
    const val CHECKPOINT_INTERVAL_MS = 10_000L
    const val MAX_RESUME_AGE_MS = 10L * 60L * 1000L

    fun shouldResume(
        checkpoint: PlaybackCheckpoint?,
        availableItemIds: Set<String>,
        nowEpochMs: Long,
        maxAgeMs: Long = MAX_RESUME_AGE_MS
    ): ResumeTarget? {
        if (checkpoint == null || !checkpoint.wasPlaying) return null
        if (checkpoint.itemId.isBlank() || checkpoint.itemId !in availableItemIds) return null
        val ageMs = nowEpochMs - checkpoint.savedAtEpochMs
        if (ageMs < 0L || ageMs > maxAgeMs) return null
        return ResumeTarget(
            itemId = checkpoint.itemId,
            positionMs = checkpoint.positionMs.coerceAtLeast(0L),
            ageSeconds = ageMs / 1000L
        )
    }
}

object RotatingLogSupport {
    const val MAX_TOTAL_LOG_BYTES = 1024L * 1024L
    const val MAX_ACTIVE_LOG_BYTES = 512L * 1024L

    fun appendLineWithRotation(
        activeFile: File,
        backupFile: File,
        line: String,
        maxActiveBytes: Long = MAX_ACTIVE_LOG_BYTES
    ) {
        activeFile.parentFile?.mkdirs()
        val entry = if (line.endsWith('\n')) line else "$line\n"
        val entryBytes = entry.toByteArray(Charsets.UTF_8)
        val currentSize = if (activeFile.exists()) activeFile.length() else 0L
        if (currentSize + entryBytes.size > maxActiveBytes && activeFile.exists()) {
            if (backupFile.exists()) backupFile.delete()
            activeFile.renameTo(backupFile)
        }
        activeFile.appendBytes(entryBytes)
    }
}

class PlaybackStabilityTracker(
    val maxConsecutiveFailures: Int = 3,
    val bufferLossThresholdMs: Long = 5_000L
) {
    var consecutiveFailures: Int = 0
        private set

    var retriedCurrentItem: Boolean = false
        private set

    var pausedDueToFailureLimit: Boolean = false
        private set

    var waitingForReconnect: Boolean = false
        private set

    var currentStreamUrl: String? = null
        private set

    var bufferingStartedAtMs: Long? = null
        private set

    var emergencySlateActive: Boolean = false
        private set

    var emergencySlateReason: String = ""
        private set

    fun onStreamSelected(streamUrl: String?) {
        currentStreamUrl = streamUrl
        retriedCurrentItem = false
        bufferingStartedAtMs = null
    }

    fun onPlaybackReady() {
        consecutiveFailures = 0
        retriedCurrentItem = false
        pausedDueToFailureLimit = false
        waitingForReconnect = false
        bufferingStartedAtMs = null
        emergencySlateActive = false
        emergencySlateReason = ""
    }

    fun onManualReset() {
        consecutiveFailures = 0
        retriedCurrentItem = false
        pausedDueToFailureLimit = false
        waitingForReconnect = false
        bufferingStartedAtMs = null
        emergencySlateActive = false
        emergencySlateReason = ""
    }

    fun onBufferingStarted(nowMs: Long) {
        if (bufferingStartedAtMs == null) {
            bufferingStartedAtMs = nowMs
        }
    }

    fun evaluateBufferTimeout(nowMs: Long, isBuffering: Boolean): Boolean {
        if (!isBuffering) {
            bufferingStartedAtMs = null
            return emergencySlateActive
        }
        val startedAt = bufferingStartedAtMs ?: run {
            bufferingStartedAtMs = nowMs
            return emergencySlateActive
        }
        if (nowMs - startedAt >= bufferLossThresholdMs) {
            emergencySlateActive = true
            emergencySlateReason = "Pufferverlust über ${bufferLossThresholdMs / 1000} Sekunden"
        }
        return emergencySlateActive
    }

    fun activateEmergencySlate(reason: String) {
        emergencySlateActive = true
        emergencySlateReason = reason.ifBlank { "Wiedergabe wird vorbereitet" }
    }

    fun clearEmergencySlate() {
        emergencySlateActive = false
        emergencySlateReason = ""
    }

    fun onConnectivityChanged(
        isOnline: Boolean,
        hasActiveStream: Boolean,
        wasPlayingOrBuffering: Boolean = false
    ): Boolean {
        if (!isOnline) {
            if (hasActiveStream && wasPlayingOrBuffering) {
                waitingForReconnect = true
                activateEmergencySlate("Netzwerkverbindung unterbrochen")
            }
            return false
        }
        if (waitingForReconnect && hasActiveStream && !pausedDueToFailureLimit) {
            waitingForReconnect = false
            return true
        }
        return false
    }

    fun onPlayerError(errorLabel: String, isOnline: Boolean): PlaybackErrorDecision {
        val safeLabel = errorLabel.ifBlank { "UNBEKANNTER_FEHLER" }
        if (!isOnline) {
            waitingForReconnect = true
            activateEmergencySlate("Warten auf Netz ($safeLabel)")
            return PlaybackErrorDecision(
                action = PlaybackErrorAction.WAIT_FOR_RECONNECT,
                consecutiveFailures = consecutiveFailures,
                retriedCurrentItem = retriedCurrentItem,
                userNotice = "Netzwerk getrennt ($safeLabel) – Puffer wird gehalten, Wiedergabe setzt bei Rückkehr fort."
            )
        }

        if (!retriedCurrentItem) {
            retriedCurrentItem = true
            activateEmergencySlate("Neuversuch nach Fehler ($safeLabel)")
            return PlaybackErrorDecision(
                action = PlaybackErrorAction.RETRY_CURRENT_STREAM,
                consecutiveFailures = consecutiveFailures,
                retriedCurrentItem = true,
                userNotice = "Videofehler ($safeLabel) – einmaliger Neuversuch läuft…"
            )
        }

        consecutiveFailures += 1
        if (consecutiveFailures >= maxConsecutiveFailures) {
            pausedDueToFailureLimit = true
            activateEmergencySlate("Pausiert nach $consecutiveFailures Fehlern ($safeLabel)")
            return PlaybackErrorDecision(
                action = PlaybackErrorAction.PAUSE_WITH_ERROR_LIMIT,
                consecutiveFailures = consecutiveFailures,
                retriedCurrentItem = true,
                userNotice = "Wiedergabe pausiert: $consecutiveFailures Videofehler in Folge ($safeLabel). Manuell fortsetzen oder Clip wechseln."
            )
        }

        activateEmergencySlate("Übergang zum nächsten Video")
        return PlaybackErrorDecision(
            action = PlaybackErrorAction.SKIP_TO_NEXT_VIDEO,
            consecutiveFailures = consecutiveFailures,
            retriedCurrentItem = true,
            userNotice = "Clip übersprungen ($safeLabel · Fehler $consecutiveFailures/$maxConsecutiveFailures)."
        )
    }
}
