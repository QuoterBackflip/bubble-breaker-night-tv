package com.quoterbackflip.nighttv.playback

enum class ServiceCommandAction {
    STOP_IMMEDIATELY,
    START_OR_UPDATE
}

data class ServiceCommandDecision(
    val action: ServiceCommandAction,
    val startReturnMode: Int
)

object PlaybackServicePolicy {
    // Entspricht android.app.Service.START_NOT_STICKY (= 2) ohne Android-Framework-Abhängigkeit in Unit-Tests.
    const val START_NOT_STICKY_MODE = 2
    const val DEFAULT_WAKE_LOCK_TIMEOUT_MS = 6L * 60L * 60L * 1000L

    fun evaluateStartCommand(
        hasIntent: Boolean,
        action: String?,
        stopAction: String
    ): ServiceCommandDecision {
        if (!hasIntent || action == stopAction) {
            return ServiceCommandDecision(
                action = ServiceCommandAction.STOP_IMMEDIATELY,
                startReturnMode = START_NOT_STICKY_MODE
            )
        }
        return ServiceCommandDecision(
            action = ServiceCommandAction.START_OR_UPDATE,
            startReturnMode = START_NOT_STICKY_MODE
        )
    }
}

interface WakeLockHandle {
    val isHeld: Boolean
    fun acquire(timeoutMs: Long)
    fun release()
}

class WakeLockLeaseController(
    private val timeoutMs: Long = PlaybackServicePolicy.DEFAULT_WAKE_LOCK_TIMEOUT_MS
) {
    var acquireCalls: Int = 0
        private set

    var releaseCalls: Int = 0
        private set

    fun renewOnStartOrUpdate(lock: WakeLockHandle?) {
        if (lock == null) return
        lock.acquire(timeoutMs)
        acquireCalls += 1
    }

    fun releaseOnStop(lock: WakeLockHandle?) {
        if (lock == null) return
        if (lock.isHeld) {
            lock.release()
            releaseCalls += 1
        }
    }
}

object NotificationPermissionPolicy {
    const val API_LEVEL_POST_NOTIFICATIONS = 33
    const val DENIED_STATUS_NOTICE =
        "Benachrichtigung abgelehnt – Wiedergabe läuft weiter (ohne System-Hinweis)."

    fun shouldRequestRuntimePermission(
        sdkInt: Int,
        alreadyRequested: Boolean,
        isGranted: Boolean
    ): Boolean {
        return sdkInt >= API_LEVEL_POST_NOTIFICATIONS && !alreadyRequested && !isGranted
    }
}
