package com.quoterbackflip.nighttv.live

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.text.TextUtils
import androidx.annotation.OptIn
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.BitmapOverlay
import androidx.media3.effect.MatrixTransformation
import androidx.media3.effect.OverlayEffect
import androidx.media3.effect.Presentation
import androidx.media3.transformer.Composition
import androidx.media3.transformer.DefaultEncoderFactory
import androidx.media3.transformer.VideoEncoderSettings
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.EditedMediaItemSequence
import androidx.media3.transformer.Effects
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.Transformer
import com.google.common.collect.ImmutableList
import kotlinx.coroutines.suspendCancellableCoroutine
import java.io.File
import java.io.FileOutputStream
import kotlin.coroutines.resume

/**
 * Schneidet einen Short (1080×1920, Hochformat) direkt aus der Originaldatei:
 * Video mittig (16:9), oben Logo + Titel, unten ab der Kommentarstelle die KI-Einordnung, ganz unten „Live auf Kick“.
 * Muss auf dem Hauptthread gestartet werden (Media3 Transformer).
 */
@OptIn(UnstableApi::class)
object ShortsRenderer {
    const val END_CARD_MS = 4_000L
    private const val VIDEO_H = 1080 * 9 / 16 // 607
    private const val VIDEO_TOP = 440
    /** Verschiebung in OpenGL-Koordinaten (-1…1, oben positiv): von der Mitte auf VIDEO_TOP. */
    private val VIDEO_SHIFT_NDC = ((1920 - VIDEO_H) / 2f - VIDEO_TOP) / (1920 / 2f)
    private const val W = 1080
    private const val H = 1920
    private val LIME = Color.rgb(200, 250, 114)

    suspend fun render(context: Context, clip: ShortClip, out: File): Result<File> = suspendCancellableCoroutine { cont ->
        val base = frame(clip, withComment = false)
        val withComment = frame(clip, withComment = true)
        val overlay = object : BitmapOverlay() {
            private var firstUs = -1L
            override fun getBitmap(presentationTimeUs: Long): Bitmap {
                if (firstUs < 0) firstUs = presentationTimeUs
                val ms = (presentationTimeUs - firstUs) / 1000
                return if (ms >= clip.commentAtMs) withComment else base
            }
        }
        val item = MediaItem.Builder()
            .setUri(clip.sourceUrl)
            .setClippingConfiguration(
                MediaItem.ClippingConfiguration.Builder().setStartPositionMs(clip.startMs).setEndPositionMs(clip.endMs).build()
            ).build()
        val effects = Effects(
            emptyList(),
            listOf(
                Presentation.createForWidthAndHeight(W, H, Presentation.LAYOUT_SCALE_TO_FIT),
                // Video aus der Mitte nach oben schieben (mehr Platz für die Einordnung darunter).
                MatrixTransformation { android.graphics.Matrix().apply { postTranslate(0f, VIDEO_SHIFT_NDC) } },
                OverlayEffect(ImmutableList.of(overlay))
            )
        )
        val edited = EditedMediaItem.Builder(item).setEffects(effects).build()
        // Abspann: 4 s Werbetafel für beide Kanäle (Kick + Twitch) hinter den 60 s.
        val endCardFile = File(context.cacheDir, "shorts-endcard-${clip.id}.png")
        FileOutputStream(endCardFile).use { endCard(clip).compress(Bitmap.CompressFormat.PNG, 100, it) }
        val endCardItem = EditedMediaItem.Builder(
            MediaItem.Builder().setUri(android.net.Uri.fromFile(endCardFile)).setMimeType(MimeTypes.IMAGE_PNG).build()
        )
            .setDurationUs(END_CARD_MS * 1000)
            .setFrameRate(30)
            .setEffects(Effects(emptyList(), listOf(Presentation.createForWidthAndHeight(W, H, Presentation.LAYOUT_SCALE_TO_FIT))))
            .build()
        val composition = Composition.Builder(EditedMediaItemSequence(listOf(edited, endCardItem)))
            .experimentalSetForceAudioTrack(true)
            .build()
        val transformer = Transformer.Builder(context)
            // 4 Mbit/s reichen für Shorts völlig – ein Clip (64 s) ist damit ca. 30 MB statt 80–100 MB.
            .setEncoderFactory(
                DefaultEncoderFactory.Builder(context)
                    .setRequestedVideoEncoderSettings(VideoEncoderSettings.Builder().setBitrate(4_000_000).build())
                    .build()
            )
            .setVideoMimeType(MimeTypes.VIDEO_H264)
            .setAudioMimeType(MimeTypes.AUDIO_AAC)
            .addListener(object : Transformer.Listener {
                override fun onCompleted(composition: Composition, exportResult: ExportResult) {
                    endCardFile.delete()
                    if (cont.isActive) cont.resume(Result.success(out))
                }
                override fun onError(composition: Composition, exportResult: ExportResult, exportException: ExportException) {
                    out.delete()
                    if (cont.isActive) cont.resume(Result.failure(exportException))
                }
            })
            .build()
        cont.invokeOnCancellation { runCatching { transformer.cancel() }; out.delete() }
        out.parentFile?.mkdirs()
        transformer.start(composition, out.absolutePath)
    }

    /** Ein Vollbild-Overlay (transparent, nur die Balken oben/unten werden beschriftet). */
    fun frame(clip: ShortClip, withComment: Boolean): Bitmap {
        val bmp = Bitmap.createBitmap(W, H, Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        val videoTop = VIDEO_TOP
        val videoBottom = videoTop + VIDEO_H

        // Oben: Logo + Schriftzug, darunter Thema und Titel
        val lockH = 110f
        val probe = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
        val lockW = LiveOverlayRenderer.drawLogoLockup(Canvas(probe), 0f, 0f, lockH)
        probe.recycle()
        LiveOverlayRenderer.drawLogoLockup(c, (W - lockW) / 2f, 95f, lockH)
        val topicPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = LIME; textSize = 34f; typeface = Typeface.DEFAULT_BOLD; letterSpacing = 0.15f; textAlign = Paint.Align.CENTER
        }
        val live = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.rgb(248, 113, 113); textSize = 32f; typeface = Typeface.DEFAULT_BOLD; textAlign = Paint.Align.CENTER
        }
        c.drawText("● LIVE 24/7 auf Kick & Twitch", W / 2f, 70f, live)
        c.drawText(clip.topic.uppercase(), W / 2f, 260f, topicPaint)
        val titlePaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE; textSize = 46f; typeface = Typeface.DEFAULT_BOLD }
        drawBlock(c, clip.title, titlePaint, 285f, (videoTop - 15).toFloat(), maxLines = 2)

        if (withComment && clip.comment.isNotBlank()) {
            val labelPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
                color = LIME; textSize = 32f; typeface = Typeface.DEFAULT_BOLD; letterSpacing = 0.15f; textAlign = Paint.Align.CENTER
            }
            c.drawText(clip.label.ifBlank { "KI-EINORDNUNG" }, W / 2f, videoBottom + 75f, labelPaint)
            val commentPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE; textSize = 46f }
            // Unten ca. 380 px frei lassen: dort liegen bei YouTube Kanalname und Beschreibung.
            drawBlock(c, clip.comment, commentPaint, videoBottom + 100f, H - SAFE_BOTTOM, maxLines = 7)
        }

        return bmp
    }

    /** Unten frei (YouTube-Beschriftung) und rechts schmaler (Like-/Kommentar-Knöpfe). */
    private const val SAFE_BOTTOM = 380f
    private const val SAFE_RIGHT = 150

    private fun drawBlock(c: Canvas, text: String, paint: TextPaint, top: Float, bottom: Float, maxLines: Int) {
        val width = W - 60 - SAFE_RIGHT
        val layout = StaticLayout.Builder.obtain(text, 0, text.length, paint, width)
            .setAlignment(Layout.Alignment.ALIGN_CENTER)
            .setMaxLines(maxLines)
            .setEllipsize(TextUtils.TruncateAt.END)
            .build()
        val y = top + ((bottom - top) - layout.height).coerceAtLeast(0f) / 2f
        c.save(); c.translate(60f, y); layout.draw(c); c.restore()
    }

    /** Abspann-Tafel: Logo groß, worum es geht, beide Kanäle. */
    fun endCard(clip: ShortClip): Bitmap {
        val bmp = Bitmap.createBitmap(W, H, Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        c.drawColor(Color.rgb(13, 18, 32))
        LiveOverlayRenderer.drawLogo(c, W / 2f, 560f, 190f)
        val center = { size: Float, color: Int, bold: Boolean ->
            TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
                textSize = size; this.color = color; textAlign = Paint.Align.CENTER
                if (bold) typeface = Typeface.DEFAULT_BOLD
            }
        }
        c.drawText("BUBBLE BREAKER", W / 2f, 880f, center(72f, Color.WHITE, true).apply { letterSpacing = 0.12f })
        c.drawText("Alte Filme & Dokus · live rund um die Uhr", W / 2f, 960f, center(40f, Color.rgb(203, 213, 225), false))
        c.drawText("Du bestimmst im Chat, was als Nächstes läuft", W / 2f, 1015f, center(40f, Color.rgb(203, 213, 225), false))
        var y = 1160f
        if (clip.kickChannel.isNotBlank()) {
            c.drawText("KICK", W / 2f, y, center(36f, LIME, true).apply { letterSpacing = 0.2f })
            c.drawText("kick.com/${clip.kickChannel}", W / 2f, y + 62f, center(54f, Color.WHITE, true)); y += 170f
        }
        if (clip.twitchChannel.isNotBlank()) {
            c.drawText("TWITCH", W / 2f, y, center(36f, Color.rgb(169, 112, 255), true).apply { letterSpacing = 0.2f })
            c.drawText("twitch.tv/${clip.twitchChannel}", W / 2f, y + 62f, center(54f, Color.WHITE, true)); y += 170f
        }
        if (clip.kickChannel.isBlank() && clip.twitchChannel.isBlank()) {
            c.drawText("Live auf Kick & Twitch: „Bubble Breaker“", W / 2f, y + 40f, center(46f, Color.WHITE, true))
        }
        return bmp
    }
}
