package com.quoterbackflip.nighttv.live

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.text.TextUtils

/**
 * Zeichnet die Einblendungen des Sendebilds als 1280×720-Bitmaps.
 * Das Bild entspricht der Broadcast-Ansicht: Titel oben (erste 10 s), Bauchbinde unten,
 * Themenwechsel-Bumper „Blase gebrochen: alt → neu“.
 */
object LiveOverlayRenderer {
    private const val W = LivePolicy.WIDTH
    private const val H = LivePolicy.HEIGHT
    private const val MARGIN = 40f

    fun clipOverlay(title: String?, lowerThird: String?): Bitmap {
        val bitmap = Bitmap.createBitmap(W, H, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        if (!title.isNullOrBlank()) drawBox(canvas, title, 34f, top = MARGIN, fromBottom = false, maxLines = 2, bold = true)
        if (!lowerThird.isNullOrBlank()) drawBox(canvas, lowerThird, 22f, top = MARGIN, fromBottom = true, maxLines = 2, bold = false)
        return bitmap
    }

    fun bumper(fromTopic: String, toTopic: String): Bitmap {
        val bitmap = Bitmap.createBitmap(W, H, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        canvas.drawColor(Color.rgb(13, 18, 32))
        val headline = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE; textSize = 56f; typeface = Typeface.DEFAULT_BOLD; textAlign = Paint.Align.CENTER
        }
        val topics = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.rgb(200, 250, 114); textSize = 34f; textAlign = Paint.Align.CENTER
        }
        canvas.drawText("Blase gebrochen", W / 2f, H / 2f - 40f, headline)
        val line = TextUtils.ellipsize("$fromTopic → $toTopic", topics, W - 2 * MARGIN, TextUtils.TruncateAt.END).toString()
        canvas.drawText(line, W / 2f, H / 2f + 30f, topics)
        val bar = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(220, 255, 255, 255) }
        canvas.drawRect(W / 2f - 300f, H / 2f + 80f, W / 2f + 300f, H / 2f + 86f, bar)
        return bitmap
    }

    fun standby(message: String): Bitmap {
        val bitmap = Bitmap.createBitmap(W, H, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        canvas.drawColor(Color.rgb(13, 18, 32))
        val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE; textSize = 40f; textAlign = Paint.Align.CENTER }
        canvas.drawText(message, W / 2f, H / 2f, paint)
        return bitmap
    }

    private fun drawBox(canvas: Canvas, text: String, size: Float, top: Float, fromBottom: Boolean, maxLines: Int, bold: Boolean) {
        val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE; textSize = size; typeface = if (bold) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
        }
        val padding = 14f
        val maxWidth = (W - 2 * MARGIN - 2 * padding).toInt()
        val layout = StaticLayout.Builder.obtain(text, 0, text.length, paint, maxWidth)
            .setAlignment(Layout.Alignment.ALIGN_NORMAL)
            .setMaxLines(maxLines)
            .setEllipsize(TextUtils.TruncateAt.END)
            .setLineSpacing(6f, 1f)
            .build()
        val textWidth = (0 until layout.lineCount).maxOf { layout.getLineWidth(it) }
        val boxHeight = layout.height + 2 * padding
        val boxTop = if (fromBottom) H - MARGIN - boxHeight else top
        val box = RectF(MARGIN, boxTop, MARGIN + textWidth + 2 * padding, boxTop + boxHeight)
        canvas.drawRoundRect(box, 8f, 8f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(158, 0, 0, 0) })
        canvas.save()
        canvas.translate(MARGIN + padding, boxTop + padding)
        layout.draw(canvas)
        canvas.restore()
    }
}
