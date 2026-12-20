package com.quoterbackflip.nighttv.live

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.Build
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Findet heraus, WARUM eine Sendung aufgehört hat, wenn die App selbst nichts mehr protokollieren konnte:
 * - Abstürze werden ins Sendeprotokoll geschrieben (mit den wichtigsten Code-Zeilen).
 * - Beim nächsten Start fragt die App Android nach dem Grund für das letzte App-Ende
 *   (z. B. Speicher voll, vom Akku-Sparen beendet, Absturz, weggewischt) – ab Android 11.
 * - Alle 30 Minuten eine Zustandszeile: Akku, Laden, Temperatur.
 */
object LiveCrashWatch {
    private const val PREFS = "live_watch"
    @Volatile private var installed = false

    private fun logFile(context: Context) = File(context.applicationContext.filesDir, "live-log.txt")

    fun append(context: Context, line: String) {
        runCatching {
            val stamp = SimpleDateFormat("dd.MM. HH:mm:ss", Locale.GERMANY).format(Date())
            logFile(context).appendText("$stamp $line\n")
        }
    }

    fun install(context: Context) {
        if (installed) return
        installed = true
        val app = context.applicationContext
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            // Netzfehler aus den Hintergrund-Aufgaben der Video-Bibliothek (z. B. „Broken pipe“, wenn das WLAN kurz
            // wegbricht) dürfen die App NICHT beenden. Am 18.12. 13:15 riss so ein kurzer Netz-Aussetzer die ganze
            // Sendung mit. Die Verbindungswächter bauen Twitch/Kick danach selbst neu auf.
            if (isNetworkNoise(thread, error)) {
                append(app, "Netzfehler abgefangen (kein Absturz): ${error.javaClass.simpleName}: ${error.message?.take(120)}")
                return@setDefaultUncaughtExceptionHandler
            }
            val frames = error.stackTrace.take(6).joinToString(" ← ") { "${it.className.substringAfterLast('.')}.${it.methodName}:${it.lineNumber}" }
            append(app, "ABSTURZ (${thread.name}): ${error.javaClass.simpleName}: ${error.message?.take(160)} | $frames")
            error.cause?.let { append(app, "  Ursache: ${it.javaClass.simpleName}: ${it.message?.take(160)}") }
            previous?.uncaughtException(thread, error)
        }
    }

    /** Nur Ein-/Ausgabe-Fehler aus Hintergrund-Coroutinen – nie Fehler im Hauptthread oder Programmfehler. */
    internal fun isNetworkNoise(thread: Thread, error: Throwable): Boolean {
        if (thread.name == "main") return false
        if (!thread.name.startsWith("DefaultDispatcher-worker")) return false
        var current: Throwable? = error
        repeat(4) {
            val e = current ?: return false
            // RejectedExecutionException: Bild-Takt der Video-Bibliothek, während deren OpenGL-Teil neu startet (20.12.).
            if (e is java.io.IOException || e is java.nio.channels.ClosedChannelException || e is java.util.concurrent.RejectedExecutionException ||
                e.javaClass.name.startsWith("io.ktor.utils.io") && e.javaClass.simpleName.contains("Closed")) return true
            current = e.cause
        }
        return false
    }

    fun markLiveActive(context: Context, active: Boolean) {
        context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean("liveActive", active).apply()
    }

    /** Beim App-Start aufrufen: schreibt den Grund des letzten App-Endes ins Sendeprotokoll (nur einmal je Ende). */
    fun reportLastExit(context: Context) {
        val app = context.applicationContext
        val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val wasLive = prefs.getBoolean("liveActive", false)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            runCatching {
                val am = app.getSystemService(ActivityManager::class.java)
                val info = am.getHistoricalProcessExitReasons(app.packageName, 0, 1).firstOrNull() ?: return@runCatching
                if (info.timestamp <= prefs.getLong("lastExitTs", 0L)) return@runCatching
                prefs.edit().putLong("lastExitTs", info.timestamp).apply()
                if (!wasLive) return@runCatching
                val time = SimpleDateFormat("dd.MM. HH:mm:ss", Locale.GERMANY).format(Date(info.timestamp))
                val memMb = info.pss / 1024
                append(app, "LETZTE SENDUNG ENDETE UNERWARTET um $time – Grund laut Android: ${reasonText(info.reason)}" +
                    (info.description?.takeIf { it.isNotBlank() }?.let { " ($it)" } ?: "") + " · Speicher ${memMb} MB")
            }
        } else if (wasLive) {
            append(app, "LETZTE SENDUNG ENDETE UNERWARTET – die App wurde beendet (Grund auf diesem Android nicht abrufbar)")
        }
        if (wasLive) markLiveActive(app, false)
    }

    private fun reasonText(reason: Int): String = when (reason) {
        ApplicationExitInfo.REASON_LOW_MEMORY -> "zu wenig Arbeitsspeicher – Android hat die App beendet"
        ApplicationExitInfo.REASON_CRASH -> "Absturz der App"
        ApplicationExitInfo.REASON_CRASH_NATIVE -> "Absturz im Video-/Systemteil (nativ)"
        ApplicationExitInfo.REASON_ANR -> "App reagierte nicht mehr (hing)"
        ApplicationExitInfo.REASON_USER_REQUESTED -> "von Hand beendet (weggewischt oder „Beenden erzwingen“)"
        ApplicationExitInfo.REASON_USER_STOPPED -> "von Hand gestoppt"
        ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE -> "zu viel Akku/CPU – vom System gestoppt"
        ApplicationExitInfo.REASON_SIGNALED -> "vom System beendet (oft Akku-Sparen/MIUI)"
        ApplicationExitInfo.REASON_EXIT_SELF -> "App hat sich selbst beendet"
        ApplicationExitInfo.REASON_PERMISSION_CHANGE -> "Berechtigung wurde geändert"
        ApplicationExitInfo.REASON_DEPENDENCY_DIED -> "abhängiger Dienst ist gestorben"
        ApplicationExitInfo.REASON_INITIALIZATION_FAILURE -> "Startfehler"
        else -> "unbekannt (Code $reason)"
    }

    /** Akku, Laden, Temperatur – für die Zustandszeile alle 30 Minuten. */
    fun deviceLine(context: Context): String = runCatching {
        val battery = context.applicationContext.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val level = battery?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
        val scale = battery?.getIntExtra(BatteryManager.EXTRA_SCALE, 100) ?: 100
        val plugged = (battery?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0) != 0
        val temp = (battery?.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, 0) ?: 0) / 10.0
        val rt = Runtime.getRuntime()
        val usedMb = (rt.totalMemory() - rt.freeMemory()) / (1024 * 1024)
        "Akku ${if (level >= 0) level * 100 / scale else -1}% · ${if (plugged) "lädt" else "ohne Kabel"} · ${"%.1f".format(Locale.GERMANY, temp)} °C · App-Speicher $usedMb MB · ${networkLine(context)}"
    }.getOrDefault("Gerätezustand nicht lesbar")

    /** Netzart, WLAN-Signal (dBm) und geschätzter Upload laut Android. */
    fun networkLine(context: Context): String = runCatching {
        val cm = context.applicationContext.getSystemService(android.net.ConnectivityManager::class.java)
        val caps = cm.getNetworkCapabilities(cm.activeNetwork) ?: return@runCatching "Netz: keins"
        val type = when {
            caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI) -> "WLAN"
            caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_CELLULAR) -> "Mobil"
            caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_ETHERNET) -> "LAN"
            else -> "anderes Netz"
        }
        val signal = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) caps.signalStrength.takeIf { it != Int.MIN_VALUE && it != 0 } else null
        val up = caps.linkUpstreamBandwidthKbps
        "Netz: $type" + (signal?.let { " $it dBm" } ?: "") + " · Upload ca. ${up / 1000} Mbit/s"
    }.getOrDefault("Netz: unbekannt")
}
