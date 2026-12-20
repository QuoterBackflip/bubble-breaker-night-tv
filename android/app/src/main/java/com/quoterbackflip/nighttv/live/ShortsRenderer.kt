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
import androidx.media3.effect.OverlayEffect
import androidx.media3.effect.Presentation
import androidx.media3.transformer.Composition
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.Effects
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.Transformer
import com.google.common.collect.ImmutableList
import kotlinx.coroutines.suspendCancellableCoroutine
import java.io.File
import kotlin.coroutines.resume

/**
 * Schneidet einen Short (1080×1920, Hochformat) direkt aus der Originaldatei:
 * Video mittig (16:9), oben Logo + Titel, unten ab der Kommentarstelle die KI-Einordnung, ganz unten „Live auf Kick“.
 * Muss auf dem Hauptthread gestartet werden (Media3 Transformer).
 */
@OptIn(UnstableApi::class)
object ShortsRenderer {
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
            listOf(Presentation.createForWidthAndHeight(W, H, Presentation.LAYOUT_SCALE_TO_FIT), OverlayEffect(ImmutableList.of(overlay)))
        )
        val edited = EditedMediaItem.Builder(item).setEffects(effects).build()
        val transformer = Transformer.Builder(context)
            .setVideoMimeType(MimeTypes.VIDEO_H264)
            .setAudioMimeType(MimeTypes.AUDIO_AAC)
            .addListener(object : Transformer.Listener {
                override fun onCompleted(composition: Composition, exportResult: ExportResult) {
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
        transformer.start(edited, out.absolutePath)
    }

    /** Ein Vollbild-Overlay (transparent, nur die Balken oben/unten werden beschriftet). */
    fun frame(clip: ShortClip, withComment: Boolean): Bitmap {
        val bmp = Bitmap.createBitmap(W, H, Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        val videoH = W * 9 / 16
        val videoTop = (H - videoH) / 2
        val videoBottom = videoTop + videoH

        // Oben: Logo + Schriftzug, darunter Thema und Titel
        val lockH = 130f
        val probe = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
        val lockW = LiveOverlayRenderer.drawLogoLockup(Canvas(probe), 0f, 0f, lockH)
        probe.recycle()
        LiveOverlayRenderer.drawLogoLockup(c, (W - lockW) / 2f, 150f, lockH)
        val topicPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = LIME; textSize = 34f; typeface = Typeface.DEFAULT_BOLD; letterSpacing = 0.15f; textAlign = Paint.Align.CENTER
        }
        c.drawText(clip.topic.uppercase(), W / 2f, 370f, topicPaint)
        val titlePaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE; textSize = 46f; typeface = Typeface.DEFAULT_BOLD }
        drawBlock(c, clip.title, titlePaint, 400f, (videoTop - 30).toFloat(), maxLines = 3)

        if (withComment && clip.comment.isNotBlank()) {
            val labelPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
                color = LIME; textSize = 32f; typeface = Typeface.DEFAULT_BOLD; letterSpacing = 0.15f; textAlign = Paint.Align.CENTER
            }
            c.drawText(clip.label.ifBlank { "KI-EINORDNUNG" }, W / 2f, videoBottom + 90f, labelPaint)
            val commentPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE; textSize = 50f }
            drawBlock(c, clip.comment, commentPaint, videoBottom + 120f, H - 200f, maxLines = 6)
        }

        val footer = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.rgb(148, 163, 184); textSize = 34f; textAlign = Paint.Align.CENTER; typeface = Typeface.DEFAULT_BOLD
        }
        val kick = if (clip.kickChannel.isNotBlank()) "kick.com/${clip.kickChannel}" else "Kick"
        c.drawText("● LIVE 24/7 auf $kick", W / 2f, H - 110f, footer)
        return bmp
    }

    private fun drawBlock(c: Canvas, text: String, paint: TextPaint, top: Float, bottom: Float, maxLines: Int) {
        val width = W - 120
        val layout = StaticLayout.Builder.obtain(text, 0, text.length, paint, width)
            .setAlignment(Layout.Alignment.ALIGN_CENTER)
            .setMaxLines(maxLines)
            .setEllipsize(TextUtils.TruncateAt.END)
            .build()
        val y = top + ((bottom - top) - layout.height).coerceAtLeast(0f) / 2f
        c.save(); c.translate(60f, y); layout.draw(c); c.restore()
    }
}
