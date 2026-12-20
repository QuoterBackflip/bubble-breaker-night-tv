package com.quoterbackflip.nighttv.live

import com.pedro.library.multiple.MultiStream
import com.pedro.rtmp.rtmp.RtmpClient
import java.nio.ByteBuffer

/**
 * Direkter Zugriff auf die einzelnen RTMP-Verbindungen von RootEncoders MultiStream.
 *
 * Warum: MultiStream.stopStream(index)/startStream(index) koppelt die Verbindung an den ganzen Encoder.
 * - Sind gerade ALLE Ziele getrennt (z. B. kurzer Netz-Aussetzer), stoppt stopStream(index) den kompletten
 *   Bild-/Ton-Encoder samt OpenGL – beim Neustart kam es am 20.12. zum Absturz (RejectedExecutionException).
 * - Das Trennen läuft im Hintergrund; das direkt folgende connect() wurde ignoriert, solange die alte
 *   Verbindung noch als „aktiv“ galt → „keine Antwort vom Server“ in Endlosschleife.
 * - Beim Trennen gehen die Video-Kopfdaten (SPS/PPS) verloren → nach Neuverbindung kein Bild.
 *
 * Lösung: Neuverbindung über den eingebauten Wiederholungsweg (reConnect), der die Kopfdaten behält und
 * den Encoder nie anfasst. Kopfdaten werden gemerkt und bei Bedarf wieder eingesetzt.
 */
class RtmpClientAccess(private val multi: MultiStream) {
    private var sps: ByteArray? = null
    private var pps: ByteArray? = null

    fun client(index: Int): RtmpClient? = runCatching {
        val field = MultiStream::class.java.getDeclaredField("rtmpClients").apply { isAccessible = true }
        @Suppress("UNCHECKED_CAST")
        (field.get(multi) as List<RtmpClient>).getOrNull(index)
    }.getOrNull()

    /** Kopfdaten (SPS/PPS) aus einer Verbindung lesen, die sie gerade hat. */
    fun rememberVideoInfo(index: Int) {
        val packet = videoPacket(client(index) ?: return) ?: return
        val s = readBytes(packet, "sps"); val p = readBytes(packet, "pps")
        if (s != null && p != null) { sps = s; pps = p }
    }

    val hasVideoInfo: Boolean get() = sps != null && pps != null

    /**
     * Verbindung [index] sanft neu aufbauen: alte Verbindung schließen, mit derselben Adresse neu verbinden.
     * Der Encoder läuft weiter; fehlen der Verbindung die Kopfdaten, werden die gemerkten eingesetzt.
     * @return false, wenn der direkte Weg nicht ging (dann altes Verfahren nutzen).
     */
    fun softReconnect(index: Int, url: String, delayMs: Long = 500): Boolean = runCatching {
        val c = client(index) ?: return false
        restoreVideoInfo(c)
        // Hängt der alte Verbindungsversuch noch (Socket blockiert), wird er abgebrochen, damit nicht zwei laufen.
        runCatching {
            (RtmpClient::class.java.getDeclaredField("job").apply { isAccessible = true }.get(c) as? kotlinx.coroutines.Job)?.cancel()
        }
        // „doingRetry“ wird beim harten Trennen gelöscht – ohne ihn lehnt reConnect ab.
        RtmpClient::class.java.getDeclaredField("doingRetry").apply { isAccessible = true }.setBoolean(c, true)
        RtmpClient::class.java.getDeclaredField("url").apply { isAccessible = true }.set(c, url)
        c.setReTries(3)
        c.reConnect(delayMs, url)
        runCatching { multi.requestKeyframe() }
        true
    }.getOrDefault(false)

    /** Verbindung trennen, ohne den Encoder anzufassen (für „pausieren“). */
    fun softDisconnect(index: Int): Boolean = runCatching {
        val c = client(index) ?: return false
        c.setReTries(0)
        c.disconnect()
        true
    }.getOrDefault(false)

    private fun restoreVideoInfo(c: RtmpClient) {
        val s = sps ?: return
        val p = pps ?: return
        val packet = videoPacket(c)
        if (packet != null && readBytes(packet, "sps") != null) return
        c.setVideoInfo(withStartCode(s), withStartCode(p), null)
    }

    private fun videoPacket(c: RtmpClient): Any? = runCatching {
        val sender = RtmpClient::class.java.getDeclaredField("rtmpSender").apply { isAccessible = true }.get(c) ?: return null
        sender.javaClass.getDeclaredField("videoPacket").apply { isAccessible = true }.get(sender)
    }.getOrNull()

    private fun readBytes(packet: Any, name: String): ByteArray? = runCatching {
        packet.javaClass.getDeclaredField(name).apply { isAccessible = true }.get(packet) as? ByteArray
    }.getOrNull()

    private fun withStartCode(bytes: ByteArray): ByteBuffer =
        ByteBuffer.wrap(byteArrayOf(0, 0, 0, 1) + bytes)
}
