package com.quoterbackflip.nighttv.live

import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.util.UnstableApi
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.sqrt
import kotlin.math.tanh

/**
 * Lautstärke-Angleich (automatische Pegelregelung) für den Sendeton.
 * Manche alten Filme sind sehr leise, andere sehr laut – der Leveler misst die Lautheit der letzten
 * Sekunden und regelt sanft auf einen festen Zielpegel. Leise Passagen/Stille werden NICHT hochgezogen
 * (sonst rauscht es), Spitzen fängt ein weicher Begrenzer ab, damit nichts übersteuert.
 *
 * Reine Rechenlogik ohne Android – per Unit-Test prüfbar.
 */
class LoudnessLeveler(private val sampleRate: Int) {
    companion object {
        const val TARGET_RMS = 0.1          // ≈ −20 dBFS
        const val MIN_GAIN = 0.2            // ≈ −14 dB
        const val MAX_GAIN = 6.0            // ≈ +15,6 dB
        const val GATE_RMS = 0.004          // ≈ −48 dBFS: darunter gilt es als Stille
        const val LIMIT = 0.89              // ab hier weich begrenzen (≈ −1 dBFS)
    }

    private var meanSquare = TARGET_RMS * TARGET_RMS
    var gain = 1.0
        private set
    private var samplesSinceReset = 0L

    /** Neues Video / Sprung: schnell neu einmessen, aber von der bisherigen Verstärkung aus (kein Lautstärkesprung). */
    fun reset() {
        samplesSinceReset = 0L
    }

    /** Verarbeitet verschachtelte 16-Bit-Stereo-Samples an Ort und Stelle. */
    fun process(samples: ShortArray, count: Int, channels: Int) {
        if (count <= 0) return
        val frames = count / channels
        if (frames == 0) return
        var sum = 0.0
        for (i in 0 until count) { val v = samples[i] / 32768.0; sum += v * v }
        val blockMs = sum / count
        val blockSeconds = frames.toDouble() / sampleRate

        // Einmessen: die ersten 3 s eines Videos schnell (0,5 s), danach ruhig (3 s Zeitkonstante).
        val tau = if (samplesSinceReset < sampleRate * 3L) 0.5 else 3.0
        samplesSinceReset += frames
        if (sqrt(blockMs) >= GATE_RMS) {
            val a = 1 - exp(-blockSeconds / tau)
            meanSquare += a * (blockMs - meanSquare)
        }
        val rms = sqrt(meanSquare).coerceAtLeast(1e-6)
        val wanted = (TARGET_RMS / rms).coerceIn(MIN_GAIN, MAX_GAIN)
        // Leiser regeln geht schnell (0,3 s), lauter regeln langsam (2 s) – so „pumpt“ nichts.
        val gTau = if (wanted < gain) 0.3 else 2.0
        val next = gain + (1 - exp(-blockSeconds / gTau)) * (wanted - gain)

        // Verstärkung innerhalb des Blocks gleitend ändern (keine Knackser).
        for (f in 0 until frames) {
            val g = gain + (next - gain) * (f + 1) / frames
            for (c in 0 until channels) {
                val i = f * channels + c
                samples[i] = limit(samples[i] / 32768.0 * g)
            }
        }
        gain = next
    }

    private fun limit(x: Double): Short {
        val ax = abs(x)
        val y = if (ax <= LIMIT) ax else LIMIT + (1 - LIMIT) * tanh((ax - LIMIT) / (1 - LIMIT))
        val signed = if (x < 0) -y else y
        return (signed * 32767.0).toInt().coerceIn(-32768, 32767).toShort()
    }
}

/** ExoPlayer-Baustein: hängt den [LoudnessLeveler] in die Tonkette vor den Abgriff für den Stream. */
@OptIn(UnstableApi::class)
class LoudnessNormalizerProcessor : BaseAudioProcessor() {
    private var leveler: LoudnessLeveler? = null
    private var scratch = ShortArray(0)

    override fun onConfigure(inputAudioFormat: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat {
        if (inputAudioFormat.encoding != C.ENCODING_PCM_16BIT) throw AudioProcessor.UnhandledAudioFormatException(inputAudioFormat)
        if (leveler == null) leveler = LoudnessLeveler(inputAudioFormat.sampleRate)
        return inputAudioFormat
    }

    override fun onFlush() { leveler?.reset() }
    override fun onReset() { leveler = null }

    override fun queueInput(inputBuffer: ByteBuffer) {
        val bytes = inputBuffer.remaining()
        if (bytes == 0) return
        val count = bytes / 2
        if (scratch.size < count) scratch = ShortArray(count)
        inputBuffer.order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().get(scratch, 0, count)
        inputBuffer.position(inputBuffer.position() + count * 2)
        leveler?.process(scratch, count, inputAudioFormat.channelCount)
        val out = replaceOutputBuffer(count * 2)
        out.order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().put(scratch, 0, count)
        out.position(count * 2)
        out.flip()
    }
}
