package com.quoterbackflip.nighttv.live

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.sin
import kotlin.math.sqrt

class LoudnessLevelerTest {
    private val rate = 44_100

    /** Läuft [seconds] Sinuston mit Amplitude [amp] durch und liefert den RMS der letzten Sekunde. */
    private fun run(leveler: LoudnessLeveler, amp: Double, seconds: Int): Double {
        val block = 1024
        val buf = ShortArray(block * 2)
        var t = 0L
        var lastSum = 0.0; var lastN = 0
        val total = rate.toLong() * seconds
        while (t < total) {
            for (f in 0 until block) {
                val v = (amp * sin(2 * PI * 440 * (t + f) / rate) * 32767).toInt().toShort()
                buf[2 * f] = v; buf[2 * f + 1] = v
            }
            leveler.process(buf, buf.size, 2)
            if (t >= total - rate) buf.forEach { val x = it / 32768.0; lastSum += x * x; lastN++ }
            t += block
        }
        return sqrt(lastSum / lastN)
    }

    @Test fun quietVideoIsRaised() {
        val out = run(LoudnessLeveler(rate), amp = 0.03, seconds = 20) // sehr leise (≈ −33 dBFS RMS)
        assertTrue("leises Video lauter: $out", out > 0.08)
    }

    @Test fun loudVideoIsLowered() {
        val out = run(LoudnessLeveler(rate), amp = 0.95, seconds = 20) // sehr laut
        assertEquals(LoudnessLeveler.TARGET_RMS, out, 0.03)
    }

    @Test fun silenceIsNotPumpedUp() {
        val leveler = LoudnessLeveler(rate)
        run(leveler, amp = 0.001, seconds = 20) // Rauschen/Stille unter der Schwelle
        assertTrue("Stille nicht hochgezogen: ${leveler.gain}", leveler.gain < 1.5)
    }

    @Test fun neverClips() {
        val leveler = LoudnessLeveler(rate)
        run(leveler, amp = 0.02, seconds = 20) // Verstärkung hochfahren
        val buf = ShortArray(2048) { if (it % 2 == 0) 32000 else -32000 } // plötzlich sehr laut
        leveler.process(buf, buf.size, 2)
        assertTrue(buf.all { it in -32767..32767 })
    }
}
