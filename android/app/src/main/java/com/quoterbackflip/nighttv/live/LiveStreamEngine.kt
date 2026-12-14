package com.quoterbackflip.nighttv.live

import android.content.Context
import android.graphics.Bitmap
import android.os.Handler
import android.os.Looper
import android.view.Surface
import androidx.annotation.OptIn
import androidx.media3.common.MediaItem as ExoMediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.C
import androidx.media3.common.audio.SonicAudioProcessor
import androidx.media3.common.util.Size
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.Presentation
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.Renderer
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.exoplayer.audio.TeeAudioProcessor
import com.pedro.common.ConnectChecker
import com.pedro.encoder.input.gl.render.filters.`object`.ImageObjectFilterRender
import com.pedro.library.multiple.MultiStream
import com.pedro.library.multiple.MultiType
import com.quoterbackflip.nighttv.data.AppDataStore
import com.quoterbackflip.nighttv.data.RightsGate
import com.quoterbackflip.nighttv.model.MediaItem
import com.quoterbackflip.nighttv.model.WorkflowArea
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.random.Random

enum class LivePhase { IDLE, CONNECTING, LIVE, ERROR }

data class LiveDestinationStatus(val id: LiveDestinationId, val state: String)

data class LiveStatus(
    val phase: LivePhase = LivePhase.IDLE,
    val destinations: List<LiveDestinationStatus> = emptyList(),
    val currentTitle: String = "",
    val startedAtMs: Long = 0L,
    val clipsPlayed: Int = 0,
    val message: String = "",
    val log: List<String> = emptyList(),
    /** Kurzer Stand der Zuschauer-Abstimmung für die App-Anzeige. */
    val pollLine: String = ""
) {
    val isActive: Boolean get() = phase == LivePhase.CONNECTING || phase == LivePhase.LIVE
}

/**
 * Live-Sendung des Sendebilds an Twitch und/oder Kick.
 *
 * Ein eigener ExoPlayer spielt die freigegebene Sendeliste in die Encoder-Oberfläche
 * (1280×720, Letterbox). Darüber liegen Titel, Bauchbinde und Themen-Bumper als Overlay.
 * Der Ton wird aus dem Player abgezweigt. Vor jedem Clip werden Sendeliste und
 * Freigabe (RightsGate.canPlay) erneut aus dem gespeicherten Katalog geprüft.
 * Alle Methoden laufen auf dem Main-Thread.
 */
@OptIn(UnstableApi::class)
object LiveStreamEngine {
    private val main = Handler(Looper.getMainLooper())
    private val _status = MutableStateFlow(LiveStatus())
    val status: StateFlow<LiveStatus> = _status.asStateFlow()

    private var appContext: Context? = null
    private var stream: MultiStream? = null
    private var player: ExoPlayer? = null
    private var overlay: ImageObjectFilterRender? = null
    private var destinations: List<LiveDestinationSettings> = emptyList()
    private var secrets: List<String> = emptyList()
    private val connected = mutableSetOf<Int>()
    private val failed = mutableSetOf<Int>()
    private var order: List<String> = emptyList()
    private var currentId: String? = null
    private var lastTopic = ""
    private var failuresInRow = 0
    private var shuffle = false
    private var lowerThirdEnabled = true
    private var bumperEnabled = true
    private var generation = 0

    // Zuschauer-Abstimmung
    private var chat: ChatBridge? = null
    private var poll: ChatPoll? = null
    private var pollEnabled = false
    private var clipTitle: String? = null
    private var clipLowerThird: String? = null
    private var titleVisible = false
    private var pollNote = ""
    private var inClip = false

    // Begrüßungs-Bot
    private var greeter: ChatGreeter? = null
    private var greetingName: String? = null

    fun start(
        context: Context,
        settings: LiveSettings,
        shuffleEnabled: Boolean,
        showLowerThird: Boolean,
        showBumper: Boolean,
        chatSettings: ChatSettings = ChatSettingsStore(context).load()
    ) {
        check(Looper.myLooper() == Looper.getMainLooper())
        if (_status.value.isActive) return
        val ready = settings.ready
        require(ready.isNotEmpty()) { "Kein Ziel ist eingerichtet. Aktiviere Twitch oder Kick und hinterlege Server-Adresse und Streamschlüssel." }
        require(loadApproved(context).isNotEmpty()) { "Die Sendeliste enthält keine freigegebenen Videos." }

        appContext = context.applicationContext
        destinations = ready
        secrets = ready.map { it.streamKey }
        shuffle = shuffleEnabled
        lowerThirdEnabled = showLowerThird
        bumperEnabled = showBumper
        connected.clear(); failed.clear()
        order = emptyList(); currentId = null; lastTopic = ""; failuresInRow = 0
        val token = ++generation
        _status.value = LiveStatus(
            phase = LivePhase.CONNECTING,
            destinations = ready.map { LiveDestinationStatus(it.id, "verbindet …") },
            startedAtMs = System.currentTimeMillis(),
            log = listOf(stamp("Live startet: ${ready.joinToString(" + ") { it.id.label }}"))
        )

        try {
            val audioSource = PlayerAudioSource()
            val exo = buildPlayer(context.applicationContext, audioSource, settings.phoneAudio, settings.fillScreen)
            player = exo
            val videoSource = PlayerVideoSource { surface -> if (token == generation) attachSurface(surface) }
            val checkers = ready.indices.map { index -> checkerFor(index, token) }.toTypedArray()
            val multi = MultiStream(context.applicationContext, checkers, null, null, null, videoSource, audioSource)
            stream = multi
            val videoOk = multi.prepareVideo(LivePolicy.WIDTH, LivePolicy.HEIGHT, LivePolicy.clampVideoKbps(settings.videoKbps) * 1000, LivePolicy.FPS, 2)
            val audioOk = multi.prepareAudio(LivePolicy.AUDIO_SAMPLE_RATE, true, LivePolicy.AUDIO_KBPS * 1000)
            check(videoOk && audioOk) { "Der Video- oder Audio-Encoder dieses Geräts unterstützt 720p/AAC nicht." }
            multi.getGlInterface().setForceRender(true, LivePolicy.FPS)
            val filter = ImageObjectFilterRender()
            multi.getGlInterface().addFilter(filter)
            overlay = filter
            showOverlay(LiveOverlayRenderer.standby("Gleich geht's los …"))
            ready.forEachIndexed { index, destination ->
                multi.getStreamClient(MultiType.RTMP, index).setReTries(3)
                appendLog("${destination.id.label}: sende an ${LivePolicy.describeEndpoint(destination.effectiveIngestUrl)}")
                multi.startStream(MultiType.RTMP, index, destination.endpoint)
            }
            LiveStreamService.start(context.applicationContext, "LIVE · ${ready.joinToString(" + ") { it.id.label }}")
            pollEnabled = chatSettings.pollEnabled
            greeter = if (chatSettings.greetEnabled) ChatGreeter(ignoredNames = setOf(chatSettings.twitchChannel, chatSettings.kickChannel)) else null
            greetingName = null
            if (greeter != null) scheduleGreetingCheck(token)
            if (pollEnabled || greeter != null) {
                chat = ChatBridge(
                    onMessage = { platform, user, text -> if (token == generation) onChatMessage(platform, user, text) },
                    onStatus = { line -> if (token == generation) appendLog(line) }
                ).also { it.start(chatSettings) }
            }
            playNext()
        } catch (error: Throwable) {
            finish(LivePhase.ERROR, "Live-Start fehlgeschlagen: ${LivePolicy.redact(error.message ?: error.javaClass.simpleName, secrets)}")
        }
    }

    fun skip() {
        if (!_status.value.isActive) return
        appendLog("Nächster Clip (manuell)")
        failuresInRow = 0
        playNext()
    }

    fun stop(reason: String = "Live-Sendung beendet.") {
        if (!_status.value.isActive) return
        finish(LivePhase.IDLE, reason)
    }

    /**
     * Bei einer reinen Surface kennt ExoPlayer deren Größe nicht; die Letterbox-Effekte
     * brauchen sie aber. Deshalb wird die Ausgabeauflösung ausdrücklich gemeldet.
     */
    private fun attachSurface(surface: Surface?) {
        val exo = player ?: return
        exo.setVideoSurface(surface)
        if (surface == null) return
        for (index in 0 until exo.rendererCount) {
            if (exo.getRendererType(index) == C.TRACK_TYPE_VIDEO) {
                exo.createMessage(exo.getRenderer(index))
                    .setType(Renderer.MSG_SET_VIDEO_OUTPUT_RESOLUTION)
                    .setPayload(Size(LivePolicy.WIDTH, LivePolicy.HEIGHT))
                    .send()
            }
        }
    }

    private fun buildPlayer(context: Context, audioSource: PlayerAudioSource, phoneAudio: Boolean, fillScreen: Boolean): ExoPlayer {
        val renderers = object : DefaultRenderersFactory(context) {
            override fun buildAudioSink(context: Context, enableFloatOutput: Boolean, enableAudioTrackPlaybackParams: Boolean): AudioSink =
                DefaultAudioSink.Builder(context)
                    .setAudioProcessors(arrayOf(
                        StereoPcmProcessor(),
                        SonicAudioProcessor().apply { setOutputSampleRateHz(LivePolicy.AUDIO_SAMPLE_RATE) },
                        TeeAudioProcessor(audioSource)
                    ))
                    .build()
        }
        return ExoPlayer.Builder(context, renderers).build().apply {
            // Lautstärke wirkt erst im AudioTrack; der Stream bekommt den Ton immer.
            volume = if (phoneAudio) 1f else 0f
            setVideoEffects(listOf(Presentation.createForWidthAndHeight(LivePolicy.WIDTH, LivePolicy.HEIGHT, if (fillScreen) Presentation.LAYOUT_SCALE_TO_FIT_WITH_CROP else Presentation.LAYOUT_SCALE_TO_FIT)))
            addListener(object : Player.Listener {
                override fun onPlaybackStateChanged(playbackState: Int) {
                    if (playbackState == Player.STATE_ENDED && _status.value.isActive) {
                        failuresInRow = 0
                        _status.value = _status.value.copy(clipsPlayed = _status.value.clipsPlayed + 1)
                        playNext()
                    }
                }

                override fun onPlayerError(error: PlaybackException) {
                    if (!_status.value.isActive) return
                    failuresInRow += 1
                    appendLog("Clip „${_status.value.currentTitle}“ nicht abspielbar: ${error.errorCodeName}")
                    if (failuresInRow >= LivePolicy.MAX_FAILURES_IN_ROW) {
                        finish(LivePhase.ERROR, "Drei Clips hintereinander ließen sich nicht abspielen. Live-Sendung beendet.")
                    } else {
                        main.postDelayed({ if (_status.value.isActive) playNext() }, 1500)
                    }
                }
            })
        }
    }

    private fun loadApproved(context: Context): List<MediaItem> =
        AppDataStore(context).loadCatalog().filter { it.workflowArea == WorkflowArea.SEND_LIST && RightsGate.canPlay(it) }

    private fun playNext() {
        val context = appContext ?: return
        val exo = player ?: return
        main.removeCallbacksAndMessages(OVERLAY_TOKEN)
        refreshPending = false
        inClip = false
        val approved = loadApproved(context)
        val chosen = poll?.winner()?.takeIf { winner -> approved.any { it.id == winner.id } }
        poll = null
        if (chosen != null) {
            order = listOf(chosen.id) + order.filter { it != chosen.id }
            appendLog("Zuschauer haben gewählt: ${chosen.title}")
        }
        val (nextId, rest) = LivePolicy.nextOrder(order, approved.map { it.id }, currentId, shuffle) { Random.nextInt(it) }
        order = rest
        val item = approved.firstOrNull { it.id == nextId }
        if (item == null) {
            finish(LivePhase.ERROR, "Keine freigegebenen Videos mehr auf der Sendeliste. Live-Sendung beendet.")
            return
        }
        val url = RightsGate.resolvePlayableStreamUrl(item)
        if (url.isBlank()) {
            currentId = item.id
            failuresInRow += 1
            appendLog("„${item.title}“ hat keine abspielbare Quelle – übersprungen.")
            if (failuresInRow >= LivePolicy.MAX_FAILURES_IN_ROW) finish(LivePhase.ERROR, "Keine abspielbaren Quellen gefunden. Live-Sendung beendet.")
            else main.post { playNext() }
            return
        }
        currentId = item.id
        val topic = item.genre.ifBlank { item.videoType.ifBlank { "Freigegebenes Programm" } }
        val withBumper = bumperEnabled && lastTopic.isNotBlank() && lastTopic != topic
        val previousTopic = lastTopic
        lastTopic = topic
        _status.value = _status.value.copy(currentTitle = item.title)
        appendLog("Sende: ${item.title}")

        exo.setMediaItem(ExoMediaItem.fromUri(url))
        exo.prepare()
        if (withBumper) {
            exo.playWhenReady = false
            showOverlay(LiveOverlayRenderer.bumper(previousTopic, topic))
            main.postAtTime({ startClip(item) }, OVERLAY_TOKEN, android.os.SystemClock.uptimeMillis() + LivePolicy.BUMPER_MS)
        } else {
            startClip(item)
        }
    }

    private fun startClip(item: MediaItem) {
        if (!_status.value.isActive) return
        val lowerThird = if (lowerThirdEnabled) LivePolicy.lowerThirdText(
            title = item.title,
            source = item.source,
            creator = item.rightsHolder,
            license = item.licenseName.ifBlank { item.licenseId }
        ) else null
        clipTitle = item.title
        clipLowerThird = lowerThird
        inClip = true
        titleVisible = true
        pollNote = ""
        poll = if (pollEnabled) newPoll(item.id) else null
        renderClipOverlay()
        main.postAtTime({ titleVisible = false; renderClipOverlay() }, OVERLAY_TOKEN, android.os.SystemClock.uptimeMillis() + LivePolicy.TITLE_MS)
        player?.playWhenReady = true
    }

    /** Wahl zwischen den nächsten Videos der Sendereihenfolge (mind. 2, sonst keine Abstimmung). */
    private fun newPoll(currentItemId: String): ChatPoll? {
        val context = appContext ?: return null
        val approved = loadApproved(context)
        val titles = approved.associate { it.id to it.title }
        val upcoming = order + approved.map { it.id }.shuffled()
        val options = ChatPoll.optionsFrom(upcoming, titles, currentItemId)
        return if (options.size >= 2) ChatPoll(options) else null
    }

    private fun renderClipOverlay() {
        if (!_status.value.isActive || !inClip) return
        val p = poll
        val view = p?.let { LiveOverlayRenderer.PollView(it.options.map { o -> o.title }, it.counts, it.skipCount, it.neededSkips, pollNote) }
        showOverlay(LiveOverlayRenderer.clipOverlay(if (titleVisible) clipTitle else null, clipLowerThird, view, greetingName))
        _status.value = _status.value.copy(
            pollLine = if (p == null) "" else p.options.mapIndexed { i, o -> "${i + 1}: ${p.counts[i]}× ${o.title.take(30)}" }.joinToString(" · ") + " · skip ${p.skipCount}/${p.neededSkips}"
        )
    }

    private fun onChatMessage(platform: String, user: String, text: String) {
        if (!_status.value.isActive) return
        if (greeter?.onChatter(platform, user) == true) appendLog("Neu im Chat: $user ($platform)")
        val p = poll ?: return
        when (val result = p.handle("$platform:$user", text)) {
            is ChatPoll.Result.Voted -> {
                pollNote = "$user stimmt für ${result.optionIndex + 1}"
                scheduleOverlayRefresh()
            }
            is ChatPoll.Result.SkipVote -> {
                pollNote = "$user will weiter (${result.count}/${result.needed})"
                if (result.reached) {
                    appendLog("Zuschauer überspringen den Clip (${result.count}× !skip)")
                    failuresInRow = 0
                    playNext()
                } else scheduleOverlayRefresh()
            }
            ChatPoll.Result.Ignored -> Unit
        }
    }

    /** Prüft alle 15 s, ob ein neuer Zuschauer begrüßt werden soll (höchstens alle 5 Minuten). */
    private fun scheduleGreetingCheck(token: Int) {
        main.postDelayed({
            if (token != generation || !_status.value.isActive) return@postDelayed
            val name = if (inClip && greetingName == null) greeter?.due(System.currentTimeMillis()) else null
            if (name != null) {
                greetingName = name
                appendLog("Begrüßt: $name")
                renderClipOverlay()
                main.postDelayed({
                    if (token == generation) { greetingName = null; renderClipOverlay() }
                }, GREETING_SHOW_MS)
            }
            scheduleGreetingCheck(token)
        }, 15_000)
    }

    /** Höchstens zweimal pro Sekunde neu zeichnen, auch wenn viele gleichzeitig abstimmen. */
    private var refreshPending = false
    private fun scheduleOverlayRefresh() {
        if (refreshPending) return
        refreshPending = true
        main.postAtTime({ refreshPending = false; renderClipOverlay() }, OVERLAY_TOKEN, android.os.SystemClock.uptimeMillis() + 500)
    }

    private fun showOverlay(bitmap: Bitmap) {
        val filter = overlay ?: return
        filter.setImage(bitmap)
        filter.setScale(100f, 100f)
        filter.setPosition(0f, 0f)
    }

    private fun checkerFor(index: Int, token: Int): ConnectChecker = object : ConnectChecker {
        private fun onMain(block: () -> Unit) { main.post { if (token == generation && _status.value.isActive) block() } }
        override fun onConnectionStarted(url: String) {}
        override fun onConnectionSuccess() = onMain {
            connected += index; failed -= index
            updateDestination(index, "verbunden")
            appendLog("${destinations[index].id.label}: verbunden")
            _status.value = _status.value.copy(phase = LivePhase.LIVE)
        }
        override fun onConnectionFailed(reason: String) = onMain { handleFailure(index, reason) }
        override fun onDisconnect() = onMain {
            if (index in connected) {
                connected -= index
                updateDestination(index, "getrennt")
                appendLog("${destinations[index].id.label}: Verbindung getrennt")
            }
        }
        override fun onAuthError() = onMain { handleFailure(index, "Streamschlüssel oder Server-Adresse abgelehnt") }
        override fun onAuthSuccess() {}
    }

    private fun handleFailure(index: Int, reason: String) {
        val multi = stream ?: return
        val label = destinations[index].id.label
        val safeReason = LivePolicy.redact(reason, secrets)
        connected -= index
        val retrying = runCatching { multi.getStreamClient(MultiType.RTMP, index).reTry(5000, reason) }.getOrDefault(false)
        if (retrying) {
            updateDestination(index, "neuer Versuch …")
            appendLog("$label: $safeReason – neuer Versuch in 5 s")
            return
        }
        failed += index
        updateDestination(index, "fehlgeschlagen")
        appendLog("$label: $safeReason")
        runCatching { multi.stopStream(MultiType.RTMP, index) }
        if (failed.size == destinations.size) finish(LivePhase.ERROR, "Keine Plattform erreichbar: $safeReason")
    }

    private fun updateDestination(index: Int, state: String) {
        val id = destinations.getOrNull(index)?.id ?: return
        _status.value = _status.value.copy(destinations = _status.value.destinations.map { if (it.id == id) it.copy(state = state) else it })
    }

    private fun appendLog(line: String) {
        _status.value = _status.value.copy(log = (_status.value.log + stamp(LivePolicy.redact(line, secrets))).takeLast(40))
    }

    private fun stamp(line: String) = "${SimpleDateFormat("HH:mm:ss", Locale.GERMANY).format(Date())} $line"

    private fun finish(phase: LivePhase, message: String) {
        generation += 1
        main.removeCallbacksAndMessages(OVERLAY_TOKEN)
        refreshPending = false
        chat?.stop(); chat = null
        poll = null
        greeter = null
        greetingName = null
        inClip = false
        val multi = stream
        stream = null
        overlay = null
        runCatching {
            if (multi != null) {
                destinations.indices.forEach { index -> runCatching { multi.stopStream(MultiType.RTMP, index) } }
                if (multi.isStreaming) multi.stopStream()
                multi.release()
            }
        }
        player?.let { runCatching { it.setVideoSurface(null); it.release() } }
        player = null
        appContext?.let { LiveStreamService.stop(it) }
        val log = (_status.value.log + stamp(LivePolicy.redact(message, secrets))).takeLast(40)
        _status.value = _status.value.copy(
            phase = phase,
            destinations = _status.value.destinations.map { it.copy(state = "beendet") },
            currentTitle = "",
            pollLine = "",
            message = LivePolicy.redact(message, secrets),
            log = log
        )
        secrets = emptyList()
    }

    private val OVERLAY_TOKEN = Any()
    private const val GREETING_SHOW_MS = 10_000L
}
