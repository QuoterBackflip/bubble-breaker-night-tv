package com.quoterbackflip.nighttv.live

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import com.quoterbackflip.nighttv.MainActivity
import com.quoterbackflip.nighttv.R

/**
 * Hält die Live-Sendung im Vordergrund (Benachrichtigung, WakeLock, WifiLock),
 * damit sie weiterläuft, wenn die App in den Hintergrund geht.
 * Unabhängig vom Wiedergabe-Service der Sendung-Ansicht.
 */
class LiveStreamService : Service() {
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null
    private var lowLatencyLock: WifiManager.WifiLock? = null
    private val handler = Handler(Looper.getMainLooper())

    /** WakeLock läuft nach 6 h ab – für 24/7-Sendungen alle 5 h erneuern. */
    private val renewWakeLock = object : Runnable {
        override fun run() {
            runCatching { wakeLock?.acquire(WAKE_LOCK_TIMEOUT_MS) }
            handler.postDelayed(this, WAKE_LOCK_RENEW_MS)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            null -> { stopAndRelease(); return START_NOT_STICKY }
            ACTION_STOP_LIVE -> {
                LiveStreamEngine.stop("Live-Sendung über die Benachrichtigung beendet.")
                stopAndRelease()
                return START_NOT_STICKY
            }
        }
        ensureChannel()
        val title = intent.getStringExtra(EXTRA_TITLE).orEmpty().ifBlank { "LIVE · Night-TV" }
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK else 0
        ServiceCompat.startForeground(this, NOTIFICATION_ID, buildNotification(title), type)
        acquireLocks()
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        releaseLocks()
        super.onDestroy()
    }

    private fun buildNotification(title: String) = NotificationCompat.Builder(this, CHANNEL_ID)
        .setSmallIcon(R.drawable.ic_nighttv_emblem)
        .setContentTitle(title)
        .setContentText("Das Sendebild wird live übertragen.")
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setContentIntent(PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
        .addAction(0, "Live beenden", PendingIntent.getService(this, 1, Intent(this, LiveStreamService::class.java).setAction(ACTION_STOP_LIVE), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
        .build()

    private fun ensureChannel() {
        val manager = getSystemService(NotificationManager::class.java) ?: return
        if (manager.getNotificationChannel(CHANNEL_ID) == null) {
            manager.createNotificationChannel(NotificationChannel(CHANNEL_ID, "Live-Sendung", NotificationManager.IMPORTANCE_LOW))
        }
    }

    private fun acquireLocks() {
        if (wakeLock == null) {
            wakeLock = (getSystemService(Context.POWER_SERVICE) as? PowerManager)
                ?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "NightTV:Live")?.apply { setReferenceCounted(false); acquire(WAKE_LOCK_TIMEOUT_MS) }
            handler.removeCallbacks(renewWakeLock)
            handler.postDelayed(renewWakeLock, WAKE_LOCK_RENEW_MS)
        }
        if (wifiLock == null) {
            @Suppress("DEPRECATION")
            wifiLock = (applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager)
                ?.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "NightTV:Live")?.apply { setReferenceCounted(false); acquire() }
        }
        // Ab Android 14 wirkt HIGH_PERF nicht mehr; LOW_LATENCY hält das WLAN zusätzlich wach,
        // solange die App sichtbar ist und der Bildschirm an ist.
        if (lowLatencyLock == null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            lowLatencyLock = runCatching {
                (applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager)
                    ?.createWifiLock(WifiManager.WIFI_MODE_FULL_LOW_LATENCY, "NightTV:LiveLowLatency")
                    ?.apply { setReferenceCounted(false); acquire() }
            }.getOrNull()
        }
    }

    private fun releaseLocks() {
        handler.removeCallbacks(renewWakeLock)
        runCatching { lowLatencyLock?.takeIf { it.isHeld }?.release() }
        lowLatencyLock = null
        runCatching { wakeLock?.takeIf { it.isHeld }?.release() }
        runCatching { wifiLock?.takeIf { it.isHeld }?.release() }
        wakeLock = null
        wifiLock = null
    }

    private fun stopAndRelease() {
        releaseLocks()
        runCatching { ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE) }
        stopSelf()
    }

    companion object {
        private const val CHANNEL_ID = "nighttv_live"
        private const val NOTIFICATION_ID = 4301
        private const val ACTION_START = "com.quoterbackflip.nighttv.action.LIVE_START"
        private const val ACTION_STOP_LIVE = "com.quoterbackflip.nighttv.action.LIVE_STOP"
        private const val EXTRA_TITLE = "title"
        private const val WAKE_LOCK_TIMEOUT_MS = 6 * 60 * 60 * 1000L
        private const val WAKE_LOCK_RENEW_MS = 5 * 60 * 60 * 1000L

        fun start(context: Context, title: String) {
            runCatching {
                context.startForegroundService(Intent(context, LiveStreamService::class.java).setAction(ACTION_START).putExtra(EXTRA_TITLE, title))
            }
        }

        fun stop(context: Context) {
            runCatching { context.stopService(Intent(context, LiveStreamService::class.java)) }
        }
    }
}
