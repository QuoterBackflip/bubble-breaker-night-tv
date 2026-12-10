package com.quoterbackflip.nighttv.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import kotlin.io.path.createTempDirectory

class PlaybackStabilityTest {
    @Test
    fun retriesOnceThenSkipsOnSecondError() {
        val tracker = PlaybackStabilityTracker(maxConsecutiveFailures = 3)
        tracker.onStreamSelected("https://example.org/video-1.mp4")

        val firstDecision = tracker.onPlayerError("ERROR_CODE_IO_UNSPECIFIED", isOnline = true)
        assertEquals(PlaybackErrorAction.RETRY_CURRENT_STREAM, firstDecision.action)
        assertEquals(0, firstDecision.consecutiveFailures)
        assertTrue(firstDecision.retriedCurrentItem)

        val secondDecision = tracker.onPlayerError("ERROR_CODE_IO_UNSPECIFIED", isOnline = true)
        assertEquals(PlaybackErrorAction.SKIP_TO_NEXT_VIDEO, secondDecision.action)
        assertEquals(1, secondDecision.consecutiveFailures)
    }

    @Test
    fun stopsAfterThreeConsecutiveErrorsAcrossTracksToPreventLoop() {
        val tracker = PlaybackStabilityTracker(maxConsecutiveFailures = 3)

        tracker.onStreamSelected("https://example.org/video-1.mp4")
        assertEquals(
            PlaybackErrorAction.RETRY_CURRENT_STREAM,
            tracker.onPlayerError("ERROR_CODE_DECODER_INIT_FAILED", isOnline = true).action
        )
        assertEquals(
            PlaybackErrorAction.SKIP_TO_NEXT_VIDEO,
            tracker.onPlayerError("ERROR_CODE_DECODER_INIT_FAILED", isOnline = true).action
        )

        tracker.onStreamSelected("https://example.org/video-2.mp4")
        assertEquals(
            PlaybackErrorAction.RETRY_CURRENT_STREAM,
            tracker.onPlayerError("ERROR_CODE_IO_BAD_HTTP_STATUS", isOnline = true).action
        )
        assertEquals(
            PlaybackErrorAction.SKIP_TO_NEXT_VIDEO,
            tracker.onPlayerError("ERROR_CODE_IO_BAD_HTTP_STATUS", isOnline = true).action
        )

        tracker.onStreamSelected("https://example.org/video-3.mp4")
        assertEquals(
            PlaybackErrorAction.RETRY_CURRENT_STREAM,
            tracker.onPlayerError("ERROR_CODE_PARSING_CONTAINER_MALFORMED", isOnline = true).action
        )
        val limitDecision = tracker.onPlayerError("ERROR_CODE_PARSING_CONTAINER_MALFORMED", isOnline = true)
        assertEquals(PlaybackErrorAction.PAUSE_WITH_ERROR_LIMIT, limitDecision.action)
        assertEquals(3, limitDecision.consecutiveFailures)
        assertTrue(tracker.pausedDueToFailureLimit)
    }

    @Test
    fun resetsErrorCounterWhenPlaybackBecomesReadyOrManuallyReset() {
        val tracker = PlaybackStabilityTracker(maxConsecutiveFailures = 3)
        tracker.onStreamSelected("https://example.org/video-1.mp4")
        tracker.onPlayerError("ERROR_CODE_IO_NETWORK_CONNECTION_FAILED", isOnline = true)
        tracker.onPlayerError("ERROR_CODE_IO_NETWORK_CONNECTION_FAILED", isOnline = true)
        assertEquals(1, tracker.consecutiveFailures)

        tracker.onStreamSelected("https://example.org/video-2.mp4")
        tracker.onPlaybackReady()
        assertEquals(0, tracker.consecutiveFailures)
        assertFalse(tracker.retriedCurrentItem)
        assertFalse(tracker.pausedDueToFailureLimit)
    }

    @Test
    fun holdsBufferWhileOfflineAndRequestsAutoResumeOnReconnect() {
        val tracker = PlaybackStabilityTracker(maxConsecutiveFailures = 3)
        tracker.onStreamSelected("https://example.org/live-clip.mp4")

        val offlineError = tracker.onPlayerError("ERROR_CODE_IO_NETWORK_CONNECTION_LOST", isOnline = false)
        assertEquals(PlaybackErrorAction.WAIT_FOR_RECONNECT, offlineError.action)
        assertEquals(0, offlineError.consecutiveFailures)
        assertTrue(tracker.waitingForReconnect)

        assertFalse(tracker.onConnectivityChanged(isOnline = false, hasActiveStream = true, wasPlayingOrBuffering = true))
        val shouldResume = tracker.onConnectivityChanged(isOnline = true, hasActiveStream = true)
        assertTrue(shouldResume)
        assertFalse(tracker.waitingForReconnect)
    }

    @Test
    fun midStreamDisconnectWithoutErrorStillTriggersResumeWhenNetworkReturns() {
        val tracker = PlaybackStabilityTracker(maxConsecutiveFailures = 3)
        tracker.onStreamSelected("https://example.org/stream.mp4")

        val resumeWhileOffline = tracker.onConnectivityChanged(
            isOnline = false,
            hasActiveStream = true,
            wasPlayingOrBuffering = true
        )
        assertFalse(resumeWhileOffline)
        assertTrue(tracker.waitingForReconnect)

        val resumeOnReconnect = tracker.onConnectivityChanged(isOnline = true, hasActiveStream = true)
        assertTrue(resumeOnReconnect)
    }

    @Test
    fun activatesEmergencySlateAfterFiveSecondsOfBufferLossAndClearsOnReady() {
        val tracker = PlaybackStabilityTracker(maxConsecutiveFailures = 3, bufferLossThresholdMs = 5_000L)
        tracker.onStreamSelected("https://example.org/stream.mp4")
        tracker.onBufferingStarted(nowMs = 1_000L)

        assertFalse(tracker.evaluateBufferTimeout(nowMs = 5_500L, isBuffering = true))
        assertTrue(tracker.evaluateBufferTimeout(nowMs = 6_000L, isBuffering = true))
        assertTrue(tracker.emergencySlateActive)

        tracker.onPlaybackReady()
        assertFalse(tracker.emergencySlateActive)
    }

    @Test
    fun resumesCheckpointOnlyWithinTenMinutesForApprovedPlayableItems() {
        val checkpoint = PlaybackCheckpoint(
            itemId = "item-1",
            streamUrl = "https://example.org/video.mp4",
            positionMs = 45_000L,
            savedAtEpochMs = 1_000_000L,
            wasPlaying = true
        )
        val withinWindow = PlaybackResumePolicy.shouldResume(
            checkpoint = checkpoint,
            availableItemIds = setOf("item-1"),
            nowEpochMs = 1_000_000L + 9 * 60 * 1000L
        )
        assertNotNull(withinWindow)
        assertEquals(45_000L, withinWindow?.positionMs)

        val expired = PlaybackResumePolicy.shouldResume(
            checkpoint = checkpoint,
            availableItemIds = setOf("item-1"),
            nowEpochMs = 1_000_000L + 10 * 60 * 1000L + 1L
        )
        assertNull(expired)

        val unapproved = PlaybackResumePolicy.shouldResume(
            checkpoint = checkpoint,
            availableItemIds = setOf("other-item"),
            nowEpochMs = 1_005_000L
        )
        assertNull(unapproved)
    }

    @Test
    fun rotatesDiagnosticLogFileBeforeExceedingOneMegabyteLimit() {
        val dir = createTempDirectory("nighttv-log-test").toFile()
        try {
            val active = File(dir, "events.log")
            val backup = File(dir, "events.log.1")
            val sampleLine = "2026-12-09 22:00:00 [REBUFFER] Buffering event details padding 1234567890"
            repeat(20) {
                RotatingLogSupport.appendLineWithRotation(
                    activeFile = active,
                    backupFile = backup,
                    line = sampleLine,
                    maxActiveBytes = 250L
                )
            }
            assertTrue(backup.exists())
            assertTrue(active.exists())
            assertTrue(active.length() <= 350L)
            assertTrue(backup.length() <= 350L)
        } finally {
            dir.deleteRecursively()
        }
    }
}
