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

    /** Stand der Zuschauer-Abstimmung für die Einblendung oben rechts. */
    data class PollView(val titles: List<String>, val counts: List<Int>, val skipCount: Int, val skipNeeded: Int, val note: String = "", val heading: String = "Was kommt als Nächstes?")

    /** Feste Sender-Ecke oben rechts: Wer neu reinklickt, sieht sofort, was das hier ist und dass er mitbestimmt. */
    data class StationView(val topic: String, val position: Int, val blockSize: Int)

    fun clipOverlay(title: String?, lowerThird: String?, poll: PollView? = null, greeting: String? = null, banner: String? = null, reaction: String? = null, station: StationView? = null, reactionLabel: String = "DAMALS & HEUTE"): Bitmap {
        val bitmap = Bitmap.createBitmap(W, H, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        // Während einer Abstimmung steht dort die Wahl (die erklärt das Mitmachen selbst).
        if (station != null && (poll == null || poll.titles.isEmpty())) drawStation(canvas, station)
        if (!title.isNullOrBlank()) drawBox(canvas, title, 34f, top = MARGIN, fromBottom = false, maxLines = 2, bold = true, maxBoxWidth = if (poll != null || station != null) W - 2 * MARGIN - POLL_W - 20f else null)
        if (!lowerThird.isNullOrBlank()) drawBox(canvas, lowerThird, 22f, top = MARGIN, fromBottom = true, maxLines = 2, bold = false)
        if (poll != null && poll.titles.isNotEmpty()) drawPoll(canvas, poll)
        if (!greeting.isNullOrBlank()) drawGreeting(canvas, greeting)
        if (!banner.isNullOrBlank()) drawBanner(canvas, banner)
        if (!reaction.isNullOrBlank()) drawReaction(canvas, reaction, reactionLabel)
        return bitmap
    }

    /** Kommentar des Reaktions-Bots oben links (der Titel ist dann schon ausgeblendet; rechts bleibt Platz für die Wahl). */
    private fun drawReaction(canvas: Canvas, text: String, label: String) {
        val pad = 16f
        val maxBox = W - 2 * MARGIN - POLL_W - 20f
        val head = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.rgb(200, 250, 114); textSize = 18f; typeface = Typeface.DEFAULT_BOLD }
        val body = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE; textSize = 26f }
        val layout = StaticLayout.Builder.obtain(text, 0, text.length, body, (maxBox - 2 * pad - 6f).toInt())
            .setAlignment(Layout.Alignment.ALIGN_NORMAL)
            .setMaxLines(4)
            .setEllipsize(TextUtils.TruncateAt.END)
            .setLineSpacing(4f, 1f)
            .build()
        val textWidth = maxOf((0 until layout.lineCount).maxOf { layout.getLineWidth(it) }, head.measureText(label))
        val width = textWidth + 2 * pad + 6f
        val height = pad + 22f + 8f + layout.height + pad
        val left = MARGIN
        val top = MARGIN
        canvas.drawRoundRect(RectF(left, top, left + width, top + height), 10f, 10f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(205, 0, 0, 0) })
        canvas.drawRect(left, top, left + 6f, top + height, Paint().apply { color = Color.rgb(200, 250, 114) })
        canvas.drawText(label, left + pad + 6f, top + pad + 16f, head)
        canvas.save()
        canvas.translate(left + pad + 6f, top + pad + 30f)
        layout.draw(canvas)
        canvas.restore()
    }

    /** Hinweiszeile unten links über der Bauchbinde („Gleich im Programm …“, Wunsch, Bewertung). */
    private fun drawBanner(canvas: Canvas, text: String) {
        val pad = 12f
        val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE; textSize = 24f; typeface = Typeface.DEFAULT_BOLD }
        val line = TextUtils.ellipsize(text, paint, W - 2 * MARGIN - 2 * pad, TextUtils.TruncateAt.END).toString()
        val width = paint.measureText(line) + 2 * pad
        val bottom = H - MARGIN - 100f
        val top = bottom - 24f - 2 * pad
        canvas.drawRoundRect(RectF(MARGIN, top, MARGIN + width, bottom), 8f, 8f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(210, 200, 250, 114) })
        paint.color = Color.rgb(13, 18, 32)
        canvas.drawText(line, MARGIN + pad, bottom - pad - 4f, paint)
    }

    /** Begrüßung unten rechts, oberhalb der Bauchbinde. */
    private fun drawGreeting(canvas: Canvas, name: String) {
        val pad = 16f
        val head = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.rgb(200, 250, 114); textSize = 20f; typeface = Typeface.DEFAULT_BOLD }
        val body = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE; textSize = 30f; typeface = Typeface.DEFAULT_BOLD }
        val line = TextUtils.ellipsize("Willkommen, $name!", body, 520f, TextUtils.TruncateAt.END).toString()
        val width = maxOf(body.measureText(line), head.measureText("NEU BEI BUBBLE BREAKER")) + 2 * pad
        val height = 84f
        val right = W - MARGIN
        val bottom = H - MARGIN - 110f
        canvas.drawRoundRect(RectF(right - width, bottom - height, right, bottom), 10f, 10f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(200, 0, 0, 0) })
        canvas.drawRect(right - width, bottom - height, right - width + 6f, bottom, Paint().apply { color = Color.rgb(200, 250, 114) })
        canvas.drawText("NEU BEI BUBBLE BREAKER", right - width + pad, bottom - height + pad + 18f, head)
        canvas.drawText(line, right - width + pad, bottom - pad, body)
    }

    private const val POLL_W = 400f

    // Zickzack-Bruchlinie (Einheiten wie im SVG, Radius des Rings = 58)
    private val CRACK = floatArrayOf(40f, -100f, 18f, -40f, 30f, -22f, 4f, 4f, 16f, 22f, -12f, 46f, -30f, 100f)

    /**
     * Senderlogo „Bubble Breaker“: ein Ring mit Play-Zeichen, entlang einer Zickzack-Linie zerbrochen –
     * die zwei Hälften sind leicht gegeneinander versetzt („die Blase bricht“). Ohne Text, damit es als Zeichen wirkt.
     * Direkt gezeichnet (kein Bild nötig), in jeder Größe scharf. Mittelpunkt [cx]/[cy], Außenradius [r].
     */
    fun drawLogo(canvas: Canvas, cx: Float, cy: Float, r: Float, color: Int = Color.rgb(200, 250, 114)) {
        val k = r / 63f
        fun crackHalf(left: Boolean): android.graphics.Path = android.graphics.Path().apply {
            if (left) { moveTo(-100f, -100f) } else { moveTo(100f, -100f); lineTo(100f, 100f); lineTo(-30f, 100f) }
            if (left) {
                var i = 0
                while (i < CRACK.size) { lineTo(CRACK[i], CRACK[i + 1]); i += 2 }
                lineTo(-100f, 100f)
            } else {
                var i = CRACK.size - 2
                while (i >= 0) { lineTo(CRACK[i], CRACK[i + 1]); i -= 2 }
            }
            close()
        }
        fun drawMark() {
            val ring = Paint(Paint.ANTI_ALIAS_FLAG).apply { this.color = color; style = Paint.Style.STROKE; strokeWidth = 10f }
            canvas.drawCircle(0f, 0f, 58f, ring)
            val shine = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                this.color = color; alpha = 140; style = Paint.Style.STROKE; strokeWidth = 6f; strokeCap = Paint.Cap.ROUND
            }
            canvas.drawArc(RectF(-44f, -44f, 44f, 44f), 216f, 36f, false, shine)
            val play = android.graphics.Path().apply { moveTo(-14f, -24f); lineTo(26f, 0f); lineTo(-14f, 24f); close() }
            val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { this.color = color; style = Paint.Style.FILL_AND_STROKE; strokeWidth = 7f; strokeJoin = Paint.Join.ROUND }
            canvas.drawPath(play, fill)
        }
        for ((left, dx, dy) in listOf(Triple(true, -4f, 3f), Triple(false, 4f, -3f))) {
            canvas.save()
            canvas.translate(cx, cy)
            canvas.scale(k, k)
            canvas.translate(dx, dy)
            canvas.clipPath(crackHalf(left))
            drawMark()
            canvas.restore()
        }
    }

    /** Logo + dezenter Schriftzug „BUBBLE BREAKER“ (klein, grau, gesperrt) daneben. Gibt die Breite zurück. */
    fun drawLogoLockup(canvas: Canvas, left: Float, top: Float, height: Float): Float {
        val r = height * 0.46f
        val cx = left + r
        val cy = top + height / 2f
        drawLogo(canvas, cx, cy, r)
        val text = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.rgb(148, 163, 184); textSize = height * 0.22f
            typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD); letterSpacing = 0.3f
        }
        val tx = cx + r + height * 0.28f
        canvas.drawText("BUBBLE BREAKER", tx, cy + text.textSize * 0.36f, text)
        return tx + text.measureText("BUBBLE BREAKER") - left
    }

    private const val LOGO_H = 58f

    private fun drawStation(canvas: Canvas, station: StationView) {
        val pad = 14f
        val lime = Color.rgb(200, 250, 114)
        val live = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE; textSize = 18f; typeface = Typeface.DEFAULT_BOLD }
        val body = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE; textSize = 19f }
        val small = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.rgb(203, 213, 225); textSize = 17f }
        val maxText = POLL_W - 2 * pad - 6f
        val topicLine = TextUtils.ellipsize(
            if (station.topic.isNotBlank()) "Jetzt: ${station.topic}" + (if (station.blockSize > 0) " · ${station.position}/${station.blockSize}" else "") else "Jetzt: Zufallsprogramm",
            body, maxText, TextUtils.TruncateAt.END
        ).toString()
        val lines = listOf(
            "Alte Filme & Dokus rund um die Uhr" to small,
            topicLine to body,
            "Du wählst das nächste Thema im Chat" to small
        )
        val height = 8f + LOGO_H + 2f + lines.size * 26f + pad - 4f
        val right = W - MARGIN
        val left = right - POLL_W
        val top = MARGIN
        canvas.drawRoundRect(RectF(left, top, right, top + height), 10f, 10f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(175, 0, 0, 0) })
        canvas.drawRect(left, top, left + 6f, top + height, Paint().apply { color = lime })
        val logoW = drawLogoLockup(canvas, left + pad + 4f, top + 8f, LOGO_H)
        val tag = "● 24/7"
        live.color = Color.rgb(248, 113, 113)
        canvas.drawText(tag, left + pad + 4f + logoW + 16f, top + 8f + LOGO_H * 0.5f + 6f, live)
        var y = top + 8f + LOGO_H + 2f
        lines.forEach { (text, paint) ->
            y += 26f
            canvas.drawText(text, left + pad + 6f, y, paint)
        }
    }

    private fun drawPoll(canvas: Canvas, poll: PollView) {
        val pad = 14f
        val left = W - MARGIN - POLL_W
        val head = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.rgb(200, 250, 114); textSize = 22f; typeface = Typeface.DEFAULT_BOLD }
        val body = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE; textSize = 20f }
        val small = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.rgb(203, 213, 225); textSize = 16f }
        val rowH = 30f
        val total = poll.counts.sum().coerceAtLeast(1)
        val height = pad * 2 + 30f + poll.titles.size * rowH + 26f + (if (poll.note.isNotBlank()) 24f else 0f)
        canvas.drawRoundRect(RectF(left, MARGIN, left + POLL_W, MARGIN + height), 10f, 10f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(190, 0, 0, 0) })
        var y = MARGIN + pad + 22f
        canvas.drawText(poll.heading, left + pad, y, head)
        y += 10f
        val barPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(110, 200, 250, 114) }
        poll.titles.forEachIndexed { index, t ->
            val count = poll.counts.getOrElse(index) { 0 }
            val top = y + 4f
            val barW = (POLL_W - 2 * pad) * count / total
            if (count > 0) canvas.drawRoundRect(RectF(left + pad, top, left + pad + barW, top + rowH - 4f), 6f, 6f, barPaint)
            val label = TextUtils.ellipsize("${index + 1}  $t", body, POLL_W - 2 * pad - 50f, TextUtils.TruncateAt.END).toString()
            canvas.drawText(label, left + pad + 6f, top + rowH - 11f, body)
            val countText = count.toString()
            canvas.drawText(countText, left + POLL_W - pad - body.measureText(countText) - 4f, top + rowH - 11f, body)
            y += rowH
        }
        y += 22f
        // !skip nur zeigen, wenn alle es benutzen dürfen (skipNeeded > 0).
        val footer = if (poll.skipNeeded > 0) "Tippe 1–${poll.titles.size} in den Chat · !skip: ${poll.skipCount}/${poll.skipNeeded}" else "Tippe 1–${poll.titles.size} in den Chat"
        canvas.drawText(footer, left + pad, y, small)
        if (poll.note.isNotBlank()) {
            y += 24f
            canvas.drawText(TextUtils.ellipsize(poll.note, small, POLL_W - 2 * pad, TextUtils.TruncateAt.END).toString(), left + pad, y, small)
        }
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
        drawLogo(canvas, W / 2f, H / 2f - 150f, 54f)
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
        // Senderlogo groß in der Mitte, Meldung darunter.
        val lockH = 120f
        val probe = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
        val lockW = drawLogoLockup(Canvas(probe), 0f, 0f, lockH)
        probe.recycle()
        drawLogoLockup(canvas, (W - lockW) / 2f, H / 2f - lockH - 30f, lockH)
        val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE; textSize = 40f; textAlign = Paint.Align.CENTER }
        canvas.drawText(message, W / 2f, H / 2f + 60f, paint)
        return bitmap
    }

    private fun drawBox(canvas: Canvas, text: String, size: Float, top: Float, fromBottom: Boolean, maxLines: Int, bold: Boolean, maxBoxWidth: Float? = null) {
        val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE; textSize = size; typeface = if (bold) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
        }
        val padding = 14f
        val maxWidth = ((maxBoxWidth ?: (W - 2 * MARGIN)) - 2 * padding).toInt()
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
