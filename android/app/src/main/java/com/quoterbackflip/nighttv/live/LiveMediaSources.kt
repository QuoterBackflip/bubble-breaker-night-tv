package com.quoterbackflip.nighttv.live

import android.graphics.SurfaceTexture
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Surface
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.audio.TeeAudioProcessor
import com.pedro.encoder.Frame
import com.pedro.encoder.input.audio.GetMicrophoneData
import com.pedro.encoder.input.sources.OrientationForced
import com.pedro.encoder.input.sources.audio.AudioSource
import com.pedro.encoder.input.sources.video.VideoSource
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.concurrent.thread

/**
 * Videoquelle für den Encoder: Der Live-ExoPlayer rendert direkt in die SurfaceTexture,
 * die RootEncoder bereitstellt. Darüber legt der Encoder Bauchbinde und Bumper.
 */
class PlayerVideoSource(private val attachSurface: (Surface?) -> Unit) : VideoSource() {
    private val main = Handler(Looper.getMainLooper())
    private var surface: Surface? = null
    private var running = false

    override fun create(width: Int, height: Int, fps: Int, rotation: Int): Boolean = true

    override fun start(surfaceTexture: SurfaceTexture) {
        this.surfaceTexture = surfaceTexture
        surfaceTexture.setDefaultBufferSize(width, height)
        val newSurface = Surface(surfaceTexture)
        surface = newSurface
        running = true
        main.post { attachSurface(newSurface) }
    }

    override fun stop() {
        running = false
        val old = surface
        surface = null
        main.post {
            attachSurface(null)
            old?.release()
        }
    }

    override fun release() { if (running) stop() }
    override fun isRunning(): Boolean = running
    override fun getOrientationConfig(): OrientationForced = OrientationForced.LANDSCAPE
}

/**
 * Wandelt beliebige 16-Bit-PCM-Kanalzahlen in Stereo um (Mono wird verdoppelt,
 * bei mehr Kanälen werden die ersten beiden genommen).
 */
@OptIn(UnstableApi::class)
class StereoPcmProcessor : BaseAudioProcessor() {
    override fun onConfigure(inputAudioFormat: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat {
        if (inputAudioFormat.encoding != C.ENCODING_PCM_16BIT) throw AudioProcessor.UnhandledAudioFormatException(inputAudioFormat)
        return if (inputAudioFormat.channelCount == 2) AudioProcessor.AudioFormat.NOT_SET
        else AudioProcessor.AudioFormat(inputAudioFormat.sampleRate, 2, C.ENCODING_PCM_16BIT)
    }

    override fun queueInput(inputBuffer: ByteBuffer) {
        val channels = inputAudioFormat.channelCount
        val frameBytes = channels * 2
        val frames = inputBuffer.remaining() / frameBytes
        val out = replaceOutputBuffer(frames * 4)
        repeat(frames) {
            val start = inputBuffer.position()
            val left = inputBuffer.getShort(start)
            val right = if (channels >= 2) inputBuffer.getShort(start + 2) else left
            out.putShort(left)
            out.putShort(right)
            inputBuffer.position(start + frameBytes)
        }
        out.flip()
    }
}

/**
 * Nimmt den Ton des Live-ExoPlayers ab (über TeeAudioProcessor) und gibt ihn im
 * Takt der Echtzeit an den AAC-Encoder weiter. Fehlt Ton (Bumper, stumme Clips,
 * Ladepausen), wird Stille gesendet, damit die Tonspur nie abreißt.
 */
@OptIn(UnstableApi::class)
class PlayerAudioSource : AudioSource(), TeeAudioProcessor.AudioBufferSink {
    private val lock = Object()
    private val pending = ByteArray(MAX_BUFFERED_BYTES)
    private var pendingSize = 0
    private var acceptsData = false
    @Volatile private var running = false
    private var pump: Thread? = null

    override fun create(sampleRate: Int, isStereo: Boolean, echoCanceler: Boolean, noiseSuppressor: Boolean): Boolean =
        sampleRate == LivePolicy.AUDIO_SAMPLE_RATE && isStereo

    override fun start(getMicrophoneData: GetMicrophoneData) {
        this.getMicrophoneData = getMicrophoneData
        if (running) return
        running = true
        pump = thread(name = "live-audio-pump", isDaemon = true) { pumpLoop() }
    }

    override fun stop() {
        running = false
        pump?.interrupt()
        pump = null
        synchronized(lock) { pendingSize = 0 }
    }

    override fun isRunning(): Boolean = running
    override fun release() { stop() }

    // --- TeeAudioProcessor.AudioBufferSink (Wiedergabe-Thread des Players) ---
    override fun flush(sampleRateHz: Int, channelCount: Int, encoding: Int) {
        synchronized(lock) {
            pendingSize = 0
            acceptsData = sampleRateHz == LivePolicy.AUDIO_SAMPLE_RATE && channelCount == 2 && encoding == C.ENCODING_PCM_16BIT
        }
        // Neues Video / Sprung: Tonausschnitt für den Reaktions-Bot neu beginnen.
        AudioSnippetRecorder.clear()
    }

    override fun handleBuffer(buffer: ByteBuffer) {
        synchronized(lock) {
            if (!acceptsData) return
            // Kopie für den Reaktions-Bot (letzte 20 s, 16 kHz Mono) – liest nur, verändert den Puffer nicht.
            AudioSnippetRecorder.feed(buffer, LivePolicy.AUDIO_SAMPLE_RATE)
            val bytes = buffer.remaining()
            if (bytes >= MAX_BUFFERED_BYTES) { pendingSize = 0; return }
            if (pendingSize + bytes > MAX_BUFFERED_BYTES) {
                // Älteste Daten verwerfen, damit Ton und Bild nicht auseinanderlaufen.
                val drop = pendingSize + bytes - MAX_BUFFERED_BYTES
                System.arraycopy(pending, drop, pending, 0, pendingSize - drop)
                pendingSize -= drop
            }
            buffer.order(ByteOrder.LITTLE_ENDIAN).get(pending, pendingSize, bytes)
            pendingSize += bytes
        }
    }

    private fun pumpLoop() {
        val chunk = ByteArray(CHUNK_BYTES)
        var next = SystemClock.elapsedRealtimeNanos()
        while (running) {
            synchronized(lock) {
                if (pendingSize >= CHUNK_BYTES) {
                    System.arraycopy(pending, 0, chunk, 0, CHUNK_BYTES)
                    System.arraycopy(pending, CHUNK_BYTES, pending, 0, pendingSize - CHUNK_BYTES)
                    pendingSize -= CHUNK_BYTES
                } else {
                    chunk.fill(0)
                }
            }
            val timestampUs = SystemClock.elapsedRealtimeNanos() / 1000
            getMicrophoneData?.inputPCMData(Frame(chunk.copyOf(), 0, CHUNK_BYTES, timestampUs))
            next += CHUNK_NANOS
            val sleepNanos = next - SystemClock.elapsedRealtimeNanos()
            if (sleepNanos > 0) {
                try { Thread.sleep(sleepNanos / 1_000_000, (sleepNanos % 1_000_000).toInt()) } catch (_: InterruptedException) { return }
            } else if (sleepNanos < -CHUNK_NANOS * 10) {
                next = SystemClock.elapsedRealtimeNanos() // nach langer Pause nicht nachholen
            }
        }
    }

    private companion object {
        // 20 ms Stereo 16 Bit bei 44,1 kHz
        const val CHUNK_BYTES = LivePolicy.AUDIO_SAMPLE_RATE / 50 * 4
        const val CHUNK_NANOS = 20_000_000L
        // höchstens 2 s Vorlauf puffern
        const val MAX_BUFFERED_BYTES = LivePolicy.AUDIO_SAMPLE_RATE * 4 * 2
    }
}
