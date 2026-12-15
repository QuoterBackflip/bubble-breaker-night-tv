package com.quoterbackflip.nighttv.live

import android.graphics.Bitmap
import com.pedro.encoder.input.gl.render.filters.`object`.ImageObjectFilterRender

/**
 * Overlay-Filter, der neue Bilder erst auf dem GL-Thread übernimmt.
 * Vorher wurde setImage vom Main-Thread aufgerufen; dabei konnten Aktualisierungen
 * (z. B. neue Stimmenzahlen) verloren gehen, weil der GL-Thread das Lade-Flag
 * gleichzeitig zurücksetzt. Jetzt gilt immer das zuletzt gelieferte Bild.
 */
class LiveOverlayFilter : ImageObjectFilterRender() {
    @Volatile private var pending: Bitmap? = null

    fun post(bitmap: Bitmap) {
        pending = bitmap
    }

    override fun drawFilter() {
        val next = pending
        if (next != null) {
            pending = null
            setImage(next)
        }
        super.drawFilter()
    }
}
