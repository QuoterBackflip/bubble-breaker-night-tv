package com.quoterbackflip.nighttv.data

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.Build
import android.os.PowerManager
import androidx.core.content.FileProvider
import com.quoterbackflip.nighttv.ui.RotatingLogSupport
import java.io.File
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/**
 * Rotierendes Ereignislog in context.filesDir (max. 1 MB insgesamt: 2 x 512 KB)
 * für Fehlercodes, Rebuffer, Netzwechsel, Thermal-Status und Ladezustand.
 */
class DiagnosticsLogger(context: Context) {
    private val appContext = context.applicationContext
    private val logDir = File(appContext.filesDir, "night-tv-logs").apply { mkdirs() }
    private val activeFile = File(logDir, "nighttv-events.log")
    private val backupFile = File(logDir, "nighttv-events.log.1")
    private val exportFile = File(logDir, "nighttv-events-export.txt")
    private val lock = Any()
    private val formatter = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss").withZone(ZoneId.systemDefault())

    fun log(category: String, detail: String, extra: String = "") {
        val ts = formatter.format(Instant.now())
        val deviceSnapshot = readDeviceSnapshot()
        val line = buildString {
            append(ts)
            append(" [").append(category).append("] ")
            append(detail.replace('\n', ' '))
            if (extra.isNotBlank()) {
                append(" | ").append(extra.replace('\n', ' '))
            }
            append(" | ").append(deviceSnapshot)
        }
        synchronized(lock) {
            runCatching {
                RotatingLogSupport.appendLineWithRotation(
                    activeFile = activeFile,
                    backupFile = backupFile,
                    line = line,
                    maxActiveBytes = RotatingLogSupport.MAX_ACTIVE_LOG_BYTES
                )
            }
        }
    }

    fun observeThermalChanges(): () -> Unit {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return {}
        val powerManager = appContext.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return {}
        val listener = PowerManager.OnThermalStatusChangedListener { status ->
            log("THERMAL", "Statuswechsel: ${thermalLabel(status)}")
        }
        return runCatching<() -> Unit> {
            powerManager.addThermalStatusListener(listener)
            val unsubscribe: () -> Unit = { runCatching { powerManager.removeThermalStatusListener(listener) } }
            unsubscribe
        }.getOrElse { {} }
    }

    fun getLogStats(): Pair<Int, Long> = synchronized(lock) {
        val totalBytes = (if (activeFile.exists()) activeFile.length() else 0L) +
            (if (backupFile.exists()) backupFile.length() else 0L)
        val lines = (if (backupFile.exists()) backupFile.readLines().size else 0) +
            (if (activeFile.exists()) activeFile.readLines().size else 0)
        lines to totalBytes
    }

    fun createShareIntent(): Intent? = synchronized(lock) {
        runCatching {
            val content = buildString {
                appendLine("=== Bubble Breaker · Night-TV Ereignislog ===")
                appendLine("Exportiert: ${Instant.now()}")
                appendLine("Gerätestatus: ${readDeviceSnapshot()}")
                appendLine()
                if (backupFile.exists()) {
                    append(backupFile.readText(Charsets.UTF_8))
                }
                if (activeFile.exists()) {
                    append(activeFile.readText(Charsets.UTF_8))
                }
                if (!backupFile.exists() && !activeFile.exists()) {
                    appendLine("(Noch keine Ereignisse protokolliert)")
                }
                // Sendeprotokoll der Live-Sendungen (inkl. Abstürze und Grund des letzten App-Endes)
                val liveLog = File(appContext.filesDir, "live-log.txt")
                appendLine()
                appendLine("=== Sendeprotokoll (Live) ===")
                if (liveLog.exists()) append(liveLog.readText(Charsets.UTF_8)) else appendLine("(leer)")
            }
            exportFile.writeText(content, Charsets.UTF_8)
            val uri = FileProvider.getUriForFile(
                appContext,
                "${appContext.packageName}.fileprovider",
                exportFile
            )
            Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_SUBJECT, "Night-TV Ereignislog")
                putExtra(Intent.EXTRA_STREAM, uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
        }.getOrNull()
    }

    private fun readDeviceSnapshot(): String {
        val thermal = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val pm = appContext.getSystemService(Context.POWER_SERVICE) as? PowerManager
            pm?.let { "Thermal=${thermalLabel(it.currentThermalStatus)}" } ?: "Thermal=unbekannt"
        } else {
            "Thermal=API<29"
        }
        val batteryIntent = runCatching {
            appContext.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        }.getOrNull()
        val level = batteryIntent?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
        val scale = batteryIntent?.getIntExtra(BatteryManager.EXTRA_SCALE, -1) ?: -1
        val plugged = batteryIntent?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0
        val pct = if (level >= 0 && scale > 0) "${(level * 100) / scale}%" else "?%"
        val charge = when {
            plugged and BatteryManager.BATTERY_PLUGGED_AC != 0 -> "AC"
            plugged and BatteryManager.BATTERY_PLUGGED_USB != 0 -> "USB"
            plugged and BatteryManager.BATTERY_PLUGGED_WIRELESS != 0 -> "Wireless"
            else -> "Akku"
        }
        return "$thermal, Ladezustand=$pct ($charge)"
    }

    private fun thermalLabel(status: Int): String = when (status) {
        PowerManager.THERMAL_STATUS_NONE -> "NONE"
        PowerManager.THERMAL_STATUS_LIGHT -> "LIGHT"
        PowerManager.THERMAL_STATUS_MODERATE -> "MODERATE"
        PowerManager.THERMAL_STATUS_SEVERE -> "SEVERE"
        PowerManager.THERMAL_STATUS_CRITICAL -> "CRITICAL"
        PowerManager.THERMAL_STATUS_EMERGENCY -> "EMERGENCY"
        PowerManager.THERMAL_STATUS_SHUTDOWN -> "SHUTDOWN"
        else -> "CODE_$status"
    }
}
