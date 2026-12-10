package com.quoterbackflip.nighttv.playback

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private class FakeWakeLockHandle : WakeLockHandle {
    override var isHeld: Boolean = false
        private set
    val acquiredTimeouts = mutableListOf<Long>()
    var releaseCount: Int = 0
        private set

    override fun acquire(timeoutMs: Long) {
        isHeld = true
        acquiredTimeouts.add(timeoutMs)
    }

    override fun release() {
        isHeld = false
        releaseCount += 1
    }
}

class NightPlaybackPolicyTest {
    @Test
    fun nullIntentStopsServiceImmediatelyWithStartNotSticky() {
        val decision = PlaybackServicePolicy.evaluateStartCommand(
            hasIntent = false,
            action = null,
            stopAction = NightPlaybackService.ACTION_STOP
        )
        assertEquals(ServiceCommandAction.STOP_IMMEDIATELY, decision.action)
        assertEquals(PlaybackServicePolicy.START_NOT_STICKY_MODE, decision.startReturnMode)
    }

    @Test
    fun stopActionStopsServiceImmediatelyWithStartNotSticky() {
        val decision = PlaybackServicePolicy.evaluateStartCommand(
            hasIntent = true,
            action = NightPlaybackService.ACTION_STOP,
            stopAction = NightPlaybackService.ACTION_STOP
        )
        assertEquals(ServiceCommandAction.STOP_IMMEDIATELY, decision.action)
        assertEquals(PlaybackServicePolicy.START_NOT_STICKY_MODE, decision.startReturnMode)
    }

    @Test
    fun startOrUpdateUsesStartNotStickyMode() {
        val decision = PlaybackServicePolicy.evaluateStartCommand(
            hasIntent = true,
            action = NightPlaybackService.ACTION_START_OR_UPDATE,
            stopAction = NightPlaybackService.ACTION_STOP
        )
        assertEquals(ServiceCommandAction.START_OR_UPDATE, decision.action)
        assertEquals(PlaybackServicePolicy.START_NOT_STICKY_MODE, decision.startReturnMode)
    }

    @Test
    fun wakeLockRenewsTimeoutOnEveryStartOrUpdateAndReleasesOnStop() {
        val lock = FakeWakeLockHandle()
        val controller = WakeLockLeaseController(timeoutMs = 21_600_000L)

        controller.renewOnStartOrUpdate(lock)
        assertTrue(lock.isHeld)
        assertEquals(listOf(21_600_000L), lock.acquiredTimeouts)

        // Zweites startOrUpdate bei bereits gehaltenem WakeLock muss Timeout erneut setzen
        controller.renewOnStartOrUpdate(lock)
        assertTrue(lock.isHeld)
        assertEquals(listOf(21_600_000L, 21_600_000L), lock.acquiredTimeouts)
        assertEquals(2, controller.acquireCalls)

        controller.releaseOnStop(lock)
        assertFalse(lock.isHeld)
        assertEquals(1, lock.releaseCount)
        assertEquals(1, controller.releaseCalls)

        // Erneutes Stoppen darf keinen doppelten release()-Aufruf auslösen
        controller.releaseOnStop(lock)
        assertEquals(1, lock.releaseCount)
    }

    @Test
    fun notificationPermissionRequestsOnceAtApi33PlusUnlessAlreadyGranted() {
        assertFalse(
            NotificationPermissionPolicy.shouldRequestRuntimePermission(
                sdkInt = 32,
                alreadyRequested = false,
                isGranted = false
            )
        )
        assertTrue(
            NotificationPermissionPolicy.shouldRequestRuntimePermission(
                sdkInt = 33,
                alreadyRequested = false,
                isGranted = false
            )
        )
        assertFalse(
            NotificationPermissionPolicy.shouldRequestRuntimePermission(
                sdkInt = 33,
                alreadyRequested = true,
                isGranted = false
            )
        )
        assertFalse(
            NotificationPermissionPolicy.shouldRequestRuntimePermission(
                sdkInt = 34,
                alreadyRequested = false,
                isGranted = true
            )
        )
    }
}
