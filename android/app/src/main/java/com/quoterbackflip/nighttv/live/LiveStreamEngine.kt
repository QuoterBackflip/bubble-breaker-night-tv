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
    /** ID des gerade gesendeten Videos (für die Markierung in der Sendeliste). */
    val currentId: String = "",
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
    private var overlay: LiveOverlayFilter? = null
    private var destinations: List<LiveDestinationSettings> = emptyList()
    private var secrets: List<String> = emptyList()
    private val connected = mutableSetOf<Int>()
    private val failed = mutableSetOf<Int>()
    /** Während der Sendung von Hand pausierte Ziele (z. B. Kick aus, weil du auf der PlayStation streamst). */
    private val paused = mutableSetOf<Int>()

    fun isPaused(id: LiveDestinationId): Boolean = destinations.indexOfFirst { it.id == id }.let { it >= 0 && it in paused }

    /**
     * Ein Ziel während der Sendung aus- oder wieder einschalten, ohne die ganze Sendung zu beenden.
     * Geht nur für Ziele, die beim Start dabei waren.
     */
    fun setDestinationPaused(id: LiveDestinationId, pause: Boolean) {
        main.post {
            val multi = stream ?: return@post
            if (!_status.value.isActive) return@post
            val index = destinations.indexOfFirst { it.id == id }
            if (index < 0) return@post
            val label = destinations[index].id.label
            if (pause) {
                if (!paused.add(index)) return@post
                reconnectPending -= index
                connected -= index
                if (clientAccess?.softDisconnect(index) != true && destinations.indices.any { it != index && it in connected }) {
                    runCatching { multi.stopStream(MultiType.RTMP, index) }
                }
                updateDestination(index, "pausiert")
                appendLog("$label: von Hand pausiert – die anderen Ziele senden weiter")
            } else {
                if (!paused.remove(index)) return@post
                failed -= index
                reconnectAttempts.remove(index)
                updateDestination(index, "verbindet …")
                appendLog("$label: wieder eingeschaltet")
                restartClient(multi, index)
            }
        }
    }
    private var order: List<String> = emptyList()
    private var currentId: String? = null
    private var lastTopic = ""
    private var failuresInRow = 0
    /** Fehlversuche je Ziel seit der letzten erfolgreichen Verbindung (für die Wartezeit bis zum nächsten Versuch). */
    private val reconnectAttempts = mutableMapOf<Int, Int>()
    private val reconnectPending = mutableSetOf<Int>()
    private var logFile: java.io.File? = null
    private var lastHealthLogAt = 0L
    private var shuffle = false
    private var onlyPublicDomain = false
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

    // Reaktions-Bot (KI-Einordnung des laufenden Videos)
    private var reactionSettings: ReactionSettings? = null
    private var reactionStore: ReactionSettingsStore? = null
    private var reactionText: String? = null
    private var reactionLabel: String = ReactionBot.Style.DAMALS_HEUTE.label
    private var reactionUntil = 0L
    private var nextReactionAt = 0L
    private var reactionInFlight = false
    private var reactionCount = 0
    private var reactionLimitLogged = false
    private val reactionsForClip = mutableListOf<String>()
    private var clipItem: MediaItem? = null

    // Begrüßungs-Bot
    private var greeter: ChatGreeter? = null
    private var greetingName: String? = null

    // Themenblöcke, Wünsche, Beliebtheit
    private var viewerStore: ViewerStore? = null
    private var blockTopic = ""
    private val playedInBlock = mutableSetOf<String>()
    private val recentIds = ArrayDeque<String>()
    private var isLastOfBlock = false
    private var plannedTopic: String? = null
    private var upNextText: String? = null
    private var wishNote: String? = null
    private var wishNoteUntil = 0L
    private val lastWishAt = mutableMapOf<String, Long>()
    private var rating: RatingRound? = null
    private var chatSettingsNow = ChatSettings()
    /** Themen für die Wahl am Blockende – sichtbar erst in den letzten 10 Minuten des Clips. */
    private var pendingTopicOptions: List<String> = emptyList()

    /** Gezielte 5-Minuten-Umfrage zum laufenden Video: !top / !neutral / !flop. */
    private class RatingRound(val itemId: String, val topic: String, val title: String, val endsAt: Long) {
        val votes = mutableMapOf<String, Int>()
        val sum: Int get() = votes.values.sum()
        fun count(v: Int) = votes.values.count { it == v }
    }
    /** Für diesen Clip schon eine Umfrage gestartet? */
    private var ratingStartedFor: String? = null
    /** Nächste Wiederholung der Umfrage im selben Video (alle 10 Min. nach Ende der letzten Runde). */
    private var nextRatingAt = Long.MAX_VALUE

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
        destinations = ready
        onlyPublicDomain = settings.onlyPublicDomain
        require(loadApproved(context).isNotEmpty() || !onlyPublicDomain) {
            "Mit „Nur gemeinfrei“ bleibt kein Video übrig. Schalter aus, oder gemeinfreie Videos (Prelinger, NASA, FedFlix, CC0) freigeben."
        }
        require(loadApproved(context).isNotEmpty()) { "Die Sendeliste enthält keine Videos, die für ${ready.joinToString(" + ") { it.id.label }} freigegeben sind." }

        appContext = context.applicationContext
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
            log = listOf(stamp("Live startet: ${ready.joinToString(" + ") { it.id.label }}" + if (onlyPublicDomain) " · nur gemeinfrei" else ""))
        )

        logFile = java.io.File(context.applicationContext.filesDir, "live-log.txt")
        reconnectAttempts.clear(); reconnectPending.clear(); paused.clear()
        lastAttemptAt.clear(); silentAttempts.clear(); overflowTimes.clear()
        watchNetwork(context.applicationContext)
        LiveCrashWatch.install(context)
        LiveCrashWatch.markLiveActive(context, true)
        lastHealthLogAt = 0L
        persistLog(_status.value.log.lastOrNull().orEmpty())
        try {
            val audioSource = PlayerAudioSource()
            val exo = buildPlayer(context.applicationContext, audioSource, settings.phoneAudio, settings.fillScreen)
            player = exo
            val videoSource = PlayerVideoSource { surface -> if (token == generation) attachSurface(surface) }
            val checkers = ready.indices.map { index -> checkerFor(index, token) }.toTypedArray()
            val multi = MultiStream(context.applicationContext, checkers, null, null, null, videoSource, audioSource)
            stream = multi
            clientAccess = RtmpClientAccess(multi)
            targetKbps = LivePolicy.clampVideoKbps(settings.videoKbps)
            currentKbps = targetKbps
            lastBitrateChangeAt = 0L; calmSince = System.currentTimeMillis()
            val videoOk = multi.prepareVideo(LivePolicy.WIDTH, LivePolicy.HEIGHT, targetKbps * 1000, LivePolicy.FPS, 2)
            val audioOk = multi.prepareAudio(LivePolicy.AUDIO_SAMPLE_RATE, true, LivePolicy.AUDIO_KBPS * 1000)
            check(videoOk && audioOk) { "Der Video- oder Audio-Encoder dieses Geräts unterstützt 720p/AAC nicht." }
            multi.getGlInterface().setForceRender(true, LivePolicy.FPS)
            val filter = LiveOverlayFilter()
            multi.getGlInterface().addFilter(filter)
            overlay = filter
            showOverlay(LiveOverlayRenderer.standby("Gleich geht's los …"))
            ready.forEachIndexed { index, destination ->
                multi.getStreamClient(MultiType.RTMP, index).setReTries(3)
                // KEIN setCheckServerAlive(true): Das prüft per Ping (ICMP/Echo), den Twitch und Kick nicht
                // beantworten → jede Verbindung wird kurz nach „verbunden“ als „No response from server“ beendet.
                // Tote Verbindungen erkennen stattdessen Sendepuffer-Wächter und Verbindungswächter.
                lastAttemptAt[index] = System.currentTimeMillis()
                appendLog("${destination.id.label}: sende an ${LivePolicy.describeEndpoint(destination.effectiveIngestUrl)}")
                multi.startStream(MultiType.RTMP, index, destination.endpoint)
            }
            LiveStreamService.start(context.applicationContext, "LIVE · ${ready.joinToString(" + ") { it.id.label }}")
            pollEnabled = chatSettings.pollEnabled
            greeter = if (chatSettings.greetEnabled) ChatGreeter(ignoredNames = setOf(chatSettings.twitchChannel, chatSettings.kickChannel)) else null
            greetingName = null
            setupReactionBot(context.applicationContext)
            viewerStore = ViewerStore(context.applicationContext)
            chatSettingsNow = chatSettings
            blockTopic = ""; playedInBlock.clear(); recentIds.clear(); plannedTopic = null
            upNextText = null; wishNote = null; rating = null; lastWishAt.clear()
            scheduleTick(token)
            if (pollEnabled || greeter != null) {
                chat = ChatBridge(
                    onMessage = { platform, user, text, isMod -> if (token == generation) onChatMessage(platform, user, text, isMod) },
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
                        // Lautstärke angleichen: sehr leise und sehr laute Videos klingen im Stream etwa gleich laut.
                        LoudnessNormalizerProcessor(),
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
                    if (failuresInRow >= LivePolicy.MAX_FAILURES_IN_ROW) pauseAndRetry("Drei Clips hintereinander ließen sich nicht abspielen")
                    else main.postDelayed({ if (_status.value.isActive) playNext() }, 1500)
                }
            })
        }
    }

    /** Nur Videos, die für alle gerade aktiven Plattformen freigegeben sind (Auto-Freigaben gelten nur für Kick). */
    private fun loadApproved(context: Context): List<MediaItem> {
        val twitch = destinations.any { it.id == LiveDestinationId.TWITCH }
        val kick = destinations.any { it.id == LiveDestinationId.KICK }
        val removed = ViewerStore(context).autoRemovedIds()
        return AppDataStore(context).loadCatalog().filter {
            it.id !in removed &&
            it.workflowArea == WorkflowArea.SEND_LIST && RightsGate.canPlay(it) &&
                com.quoterbackflip.nighttv.data.ApprovalRules.allowedOn(it, twitch, kick) &&
                (!onlyPublicDomain || LicenseFilter.isPublicDomain(it))
        }
    }

    private fun playNext() {
        val context = appContext ?: return
        val exo = player ?: return
        main.removeCallbacksAndMessages(OVERLAY_TOKEN)
        refreshPending = false
        val store = viewerStore ?: ViewerStore(context).also { viewerStore = it }
        // Läuft noch eine Umfrage zum alten Clip, wird sie jetzt ausgewertet.
        finishRating()
        inClip = false
        upNextText = null
        pendingTopicOptions = emptyList()

        val approved = loadApproved(context)
        val clips = approved.map { ProgramPlanner.Clip(it.id, it.genre, it.wishBy) }
        val votedTopic = poll?.winner()?.title
        poll = null
        var item: MediaItem? = null

        // 1) Freigegebener Zuschauerwunsch geht vor.
        ProgramPlanner.nextWish(clips, store.airedWishIds())?.let { wish ->
            item = approved.firstOrNull { it.id == wish.id }
            store.markWishAired(wish.id)
            startBlock(ProgramPlanner.normalizeTopic(wish.topic), "Zuschauerwunsch von ${wish.wishBy}")
            setWishNote("Wunsch von ${wish.wishBy}: ${ProgramPlanner.normalizeTopic(wish.topic)}")
        }
        // 2) Laufenden Themenblock fortsetzen (bis zu 3 Videos) – aus dem Kartenstapel des Blocks, ohne Wiederholungen.
        if (item == null && blockTopic.isNotBlank() && playedInBlock.size < ProgramPlanner.BLOCK_SIZE) {
            item = pickFromRotation(context, approved, blockTopic)
        }
        // 3) Neuer Block: Chat-Wahl, sonst vorgeplantes oder zufälliges Thema.
        if (item == null) {
            val topic = votedTopic
                ?: plannedTopic
                ?: ProgramPlanner.topicOptions(clips, blockTopic, emptyMap(), { Random.nextInt(it) }, max = 1).firstOrNull()
                ?: clips.randomOrNull()?.topic
            if (topic != null) {
                startBlock(ProgramPlanner.normalizeTopic(topic), if (votedTopic != null) "vom Chat gewählt" else "Zufall")
                item = pickFromRotation(context, approved, blockTopic)
            }
        }
        plannedTopic = null
        // 4) Notfall: alte Reihenfolge über die ganze Sendeliste.
        if (item == null) {
            val (nextId, rest) = LivePolicy.nextOrder(order, approved.map { it.id }, currentId, shuffle) { Random.nextInt(it) }
            order = rest
            item = approved.firstOrNull { it.id == nextId }
        }
        val chosen = item
        if (chosen == null) {
            finish(LivePhase.ERROR, "Keine freigegebenen Videos mehr auf der Sendeliste. Live-Sendung beendet.")
            return
        }
        playedInBlock += chosen.id
        rotationStore?.markPlayed(chosen.id, System.currentTimeMillis())
        recentIds.addLast(chosen.id)
        while (recentIds.size > 12) recentIds.removeFirst()

        val url = RightsGate.resolvePlayableStreamUrl(chosen)
        if (url.isBlank()) {
            currentId = chosen.id
            failuresInRow += 1
            appendLog("„${chosen.title}“ hat keine abspielbare Quelle – übersprungen.")
            if (failuresInRow >= LivePolicy.MAX_FAILURES_IN_ROW) pauseAndRetry("Keine abspielbaren Quellen gefunden")
            else main.post { playNext() }
            return
        }
        currentId = chosen.id
        val topic = ProgramPlanner.normalizeTopic(chosen.genre)
        val withBumper = bumperEnabled && lastTopic.isNotBlank() && !ProgramPlanner.sameTopic(lastTopic, topic)
        val previousTopic = lastTopic
        lastTopic = topic
        noteShortsCandidate(chosen, topic, url)
        _status.value = _status.value.copy(currentTitle = chosen.title, currentId = chosen.id)
        appendLog("Sende: ${chosen.title} [$topic ${playedInBlock.size}/${ProgramPlanner.BLOCK_SIZE}] · Lizenz: ${LicenseFilter.licenseLabel(chosen)}")

        exo.setMediaItem(ExoMediaItem.fromUri(url))
        exo.prepare()
        if (withBumper) {
            exo.playWhenReady = false
            showOverlay(LiveOverlayRenderer.bumper(previousTopic, topic))
            main.postAtTime({ startClip(chosen) }, OVERLAY_TOKEN, android.os.SystemClock.uptimeMillis() + LivePolicy.BUMPER_MS)
        } else {
            startClip(chosen)
        }
    }

    private var rotationStore: BlockRotationStore? = null
    private var clientAccess: RtmpClientAccess? = null

    // ---- Shorts: Clip vormerken, wenn die KI das 2. Video eines Themas in dieser Nacht einordnet ----
    private var shortsStore: ShortsStore? = null
    private var shortsCandidate: Triple<MediaItem, String, String>? = null // Video, Thema, abspielbare URL
    private var shortsTopicIndex = 0

    private fun noteShortsCandidate(item: MediaItem, topic: String, url: String) {
        val ctx = appContext ?: return
        val store = shortsStore ?: ShortsStore(ctx).also { shortsStore = it }
        shortsTopicIndex = runCatching { store.notePlayed(topic) }.getOrDefault(0)
        shortsCandidate = Triple(item, topic, url)
    }

    private fun maybeQueueShort(comment: String, label: String, positionMs: Long) {
        val store = shortsStore ?: return
        val (item, topic, url) = shortsCandidate ?: return
        if (!store.enabled || positionMs < 0 || clipItem?.id != item.id || store.itemClippedTonight(item.id)) return
        val licenseOk = ShortsPolicy.licenseAllowsEdit(item.noDerivatives, item.licenseId, item.licenseName)
        if (!ShortsPolicy.shouldClip(shortsTopicIndex, topic, store.clipsTonight(), store.maxPerNight,
                store.clippedTonight(), store.clippedLastNight(), licenseOk)) return
        val (start, end, commentAt) = ShortsPolicy.window(positionMs, REACTION_SHOW_MS)
        val clip = ShortClip(
            id = "short-${System.currentTimeMillis()}",
            itemId = item.id, title = item.title, topic = topic, sourceUrl = url,
            pageUrl = item.originalPageUrl, rightsHolder = item.rightsHolder,
            licenseName = item.licenseName.ifBlank { item.licenseId }, licenseUrl = item.licenseUrl,
            startMs = start, endMs = end, commentAtMs = commentAt, comment = comment, label = label,
            kickChannel = chatSettingsNow.kickChannel, twitchChannel = chatSettingsNow.twitchChannel, createdAt = System.currentTimeMillis()
        )
        runCatching { store.enqueue(clip) }
            .onSuccess { appendLog("Short vorgemerkt (${store.clipsTonight()}/${store.maxPerNight} heute Nacht): „${item.title.take(40)}“ [$topic]") }
    }

    /**
     * Eine einzelne Verbindung neu aufbauen, OHNE den Encoder anzufassen (siehe [RtmpClientAccess]).
     * Nur wenn der direkte Weg nicht verfügbar ist: altes Verfahren, aber nie so, dass der ganze Encoder stoppt.
     */
    private fun restartClient(multi: MultiStream, index: Int) {
        lastAttemptAt[index] = System.currentTimeMillis()
        val url = destinations[index].endpoint
        if (clientAccess?.softReconnect(index, url) == true) return
        val othersStreaming = destinations.indices.any { it != index && it in connected }
        if (othersStreaming) runCatching { multi.stopStream(MultiType.RTMP, index) }
        runCatching {
            multi.getStreamClient(MultiType.RTMP, index).setReTries(3)
            multi.startStream(MultiType.RTMP, index, url)
        }
    }

    /**
     * Nächstes Video eines Themenblocks aus seinem gespeicherten Kartenstapel: Kommt der Block wieder dran,
     * geht es dort weiter, wo er aufgehört hat. Doppelte (gleiche Quellen-ID oder URL) zählen als ein Video.
     */
    private fun pickFromRotation(context: Context, approved: List<MediaItem>, topic: String): MediaItem? {
        val store = rotationStore ?: BlockRotationStore(context).also { rotationStore = it }
        // Alle Videos des Themas übergeben (auch gerade gespielte) – sonst würde der Stapel sie als „neu“ wieder einmischen.
        val inTopic = approved.filter { ProgramPlanner.sameTopic(it.genre, topic) }
        if (inTopic.isEmpty()) return null
        val canonical = BlockRotationPolicy.canonicalIds(inTopic.map { Triple(it.id, it.externalKey, it.directMediaUrl) })
        val available = inTopic.map { canonical[it.id] ?: it.id }.distinct()
        val blockId = ProgramPlanner.normalizeTopic(topic)
        val state = store.load(blockId)
        val pick = BlockRotationPolicy.next(state, available, store.recentlyPlayed(), System.currentTimeMillis()) { Random.nextInt(it) }
            ?: return null
        store.save(state)
        if (pick.reshuffled && pick.cycle > 1) appendLog("Block $blockId: alle Videos gespielt, neu gemischt")
        appendLog("Block $blockId: Video ${pick.position} von ${pick.total}, Stapel-Durchlauf ${pick.cycle}")
        return inTopic.firstOrNull { it.id == pick.id }
    }

    private fun startBlock(topic: String, reason: String) {
        blockTopic = topic
        playedInBlock.clear()
        appendLog("Neuer Themenblock: $topic ($reason)")
        updateKickTitle("")
    }

    /** Kick-Streamtitel ans laufende Thema anpassen (nur wenn eingeschaltet, angemeldet und Kick aktiv). */
    private fun updateKickTitle(clip: String) {
        val context = appContext ?: return
        val auth = KickAuthStore(context).load()
        // Die Vorlage gilt für Kick und Twitch.
        if (clip.isNotBlank() && !auth.template.contains("{titel}")) return
        val title = KickTitleUpdater.render(auth.template, blockTopic, clip.ifBlank { clipTitle.orEmpty() })
        val token = generation
        val twitchState = TwitchAuthStore(context).load()
        if (destinations.any { it.id == LiveDestinationId.TWITCH } && twitchState.enabled && !twitchState.loggedIn && clip.isBlank()) {
            appendLog("Twitch-Titel: Schalter ist an, aber nicht angemeldet")
        }
        if (destinations.any { it.id == LiveDestinationId.KICK } && auth.enabled && auth.loggedIn) {
            KickTitleUpdater.request(context, title) { line -> if (token == generation) appendLog(line) }
        }
        val twitch = TwitchAuthStore(context).load()
        if (destinations.any { it.id == LiveDestinationId.TWITCH } && twitch.enabled && twitch.loggedIn) {
            TwitchTitleUpdater.request(context, title, blockTopic) { line -> if (token == generation) appendLog(line) }
        }
    }

    private fun startClip(item: MediaItem) {
        if (!_status.value.isActive) return
        val context = appContext ?: return
        val lowerThird = if (lowerThirdEnabled) LivePolicy.lowerThirdText(
            title = item.title,
            source = item.source,
            creator = item.rightsHolder,
            license = item.licenseName.ifBlank { item.licenseId }
        ) else null
        clipTitle = item.title
        clipLowerThird = lowerThird
        clipItem = item
        PlayHistory.record(context, item, destinations.joinToString("+") { it.id.label })
        reactionsForClip.clear()
        reactionText = null
        // Erster Kommentar frühestens 75 s nach Clipbeginn (Ton sammeln, Titel ist dann ausgeblendet).
        nextReactionAt = maxOf(nextReactionAt, System.currentTimeMillis() + FIRST_REACTION_DELAY_MS)
        inClip = true
        updateKickTitle(item.title)
        titleVisible = true
        pollNote = ""

        // Letztes Video des Blocks? Dann stimmt der Chat über das nächste Thema ab.
        val clips = loadApproved(context).map { ProgramPlanner.Clip(it.id, it.genre, it.wishBy) }
        isLastOfBlock = playedInBlock.size >= ProgramPlanner.BLOCK_SIZE ||
            ProgramPlanner.remainingInTopic(clips, blockTopic, playedInBlock) == 0
        val options = if (isLastOfBlock) {
            ProgramPlanner.topicOptions(clips, blockTopic, emptyMap(), { Random.nextInt(it) })
        } else emptyList()
        plannedTopic = options.firstOrNull()
        pendingTopicOptions = if (pollEnabled && options.size >= 2) options else emptyList()
        // Erst eine Runde ohne Themen (für !skip); die Themenwahl startet der Takt in den letzten 10 Minuten.
        poll = if (pollEnabled) ChatPoll(emptyList()) else null

        renderClipOverlay()
        main.postAtTime({ titleVisible = false; renderClipOverlay() }, OVERLAY_TOKEN, android.os.SystemClock.uptimeMillis() + LivePolicy.TITLE_MS)
        player?.playWhenReady = true
    }

    private fun bannerText(): String? {
        upNextText?.let { return it }
        if (wishNote != null && System.currentTimeMillis() < wishNoteUntil) return wishNote
        rating?.let {
            // Timer vorne, damit er nie abgeschnitten wird (läuft im 5-s-Takt des Sendetakts mit).
            val secs = ((it.endsAt - System.currentTimeMillis() + 999) / 1000).coerceAtLeast(0)
            val timer = "%d:%02d".format(secs / 60, secs % 60)
            return "⏱ $timer · Wie findest du das Video? !top ${it.count(1)} · !neutral ${it.count(0)} · !flop ${it.count(-1)}"
        }
        return null
    }

    private fun renderClipOverlay() {
        if (!_status.value.isActive || !inClip) return
        val p = poll?.takeIf { it.options.isNotEmpty() }
        val view = p?.let { LiveOverlayRenderer.PollView(it.options.map { o -> o.title }, it.counts, it.skipCount, 0 /* !skip wird nicht im Bild beworben */, pollNote, heading = "Nächstes Thema?") }
        val reaction = reactionText?.takeIf { !titleVisible && System.currentTimeMillis() < reactionUntil }
        val station = LiveOverlayRenderer.StationView(blockTopic, playedInBlock.size.coerceAtLeast(1), if (blockTopic.isNotBlank()) ProgramPlanner.BLOCK_SIZE else 0)
        showOverlay(LiveOverlayRenderer.clipOverlay(if (titleVisible) clipTitle else null, clipLowerThird, view, greetingName, bannerText(), reaction, station, reactionLabel))
        val all = poll
        _status.value = _status.value.copy(
            pollLine = buildString {
                append("Block „$blockTopic“ ${playedInBlock.size}/${ProgramPlanner.BLOCK_SIZE}")
                if (p != null) append(" · Wahl: " + p.options.mapIndexed { i, o -> "${i + 1} ${o.title} (${p.counts[i]})" }.joinToString(", "))
                if (all != null) append(" · skip ${all.skipCount}/${all.neededSkips}")
                rating?.let { append(" · Bewertung ${if (it.sum >= 0) "+" else ""}${it.sum}") }
            }
        )
    }

    private fun onChatMessage(platform: String, user: String, text: String, isMod: Boolean) {
        if (!_status.value.isActive) return
        val modOnly = chatSettingsNow.modCommandsOnly
        if (greeter?.onChatter(platform, user) == true) appendLog("Neu im Chat: $user ($platform)")
        val key = "$platform:${user.lowercase()}"
        val lower = text.trim().lowercase()

        // Umfrage „Wie findest du das Video?“ (auch mit Punkt statt Ausrufezeichen)
        rating?.let { round ->
            val vote = when (lower.replaceFirst(Regex("^[.!]"), "!")) {
                "!top", "👍", "+1" -> 1
                "!neutral", "!ok", "👌" -> 0
                "!flop", "👎", "-1" -> -1
                else -> null
            }
            if (vote != null) { round.votes[key] = vote; scheduleOverlayRefresh(); return }
        }
        // !skip: Ein Mod springt sofort weiter; sonst braucht es zwei verschiedene Zuschauer (unten über die Runde).
        if (isMod && lower in setOf("!skip", "!weiter", "!next", "!nächstes")) {
            appendLog("$user (Mod) überspringt den Clip")
            failuresInRow = 0
            playNext()
            return
        }
        // Themenwunsch (bei „nur Mods“ von allen anderen ignoriert)
        ViewerStore.parseWish(text)?.takeIf { !modOnly || isMod }?.let { topic ->
            val now = System.currentTimeMillis()
            if (now - (lastWishAt[key] ?: 0L) < WISH_COOLDOWN_MS) return
            lastWishAt[key] = now
            val added = viewerStore?.addWish(TopicWish(topic, user, platform, now)) == true
            // Nachts (ohne Auto-Freigabe) prüft niemand – dann ehrlich ankündigen, dass es morgen kommt.
            val night = chatSettingsNow.isNight(java.util.Calendar.getInstance().get(java.util.Calendar.HOUR_OF_DAY))
            val later = night && !chatSettingsNow.autoApproveKick
            setWishNote(when {
                !added -> "„$topic“ steht schon auf der Wunschliste"
                later -> "Wunsch notiert: $topic (von $user) – kommt morgen ins Programm"
                else -> "Wunsch notiert: $topic (von $user) – wird gesucht"
            })
            if (added) appendLog("Wunsch von $user: $topic")
            scheduleOverlayRefresh()
            return
        }
        val p = poll ?: return
        when (val result = p.handle(key, text)) {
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

    private fun setupReactionBot(context: Context) {
        val store = ReactionSettingsStore(context)
        val settings = store.load()
        reactionStore = store
        reactionText = null; reactionInFlight = false; reactionCount = 0; reactionLimitLogged = false
        reactionsForClip.clear(); nextReactionAt = 0L
        reactionSettings = settings.takeIf { it.ready }
        when {
            !settings.enabled -> Unit
            settings.apiKey.isBlank() -> appendLog("Reaktions-Bot: eingeschaltet, aber kein API-Schlüssel – bleibt aus")
            else -> appendLog("Reaktions-Bot an: ${settings.model}, alle ${settings.intervalMinutes} Min., Tageslimit ${settings.dailyLimit} (heute schon ${store.usedToday()})" + if (settings.withAudio) ", mit Ton" else ", ohne Ton")
        }
    }

    /** Kommentar anfordern, wenn es Zeit ist (aus dem 5-s-Takt). */
    private fun maybeRequestReaction(now: Long, token: Int) {
        val settings = reactionSettings ?: return
        val store = reactionStore ?: return
        val item = clipItem ?: return
        val exo = player ?: return
        if (!inClip || reactionInFlight || titleVisible || now < nextReactionAt || !exo.isPlaying) return
        if (store.usedToday() >= settings.dailyLimit) {
            if (!reactionLimitLogged) { reactionLimitLogged = true; appendLog("Reaktions-Bot: Tageslimit (${settings.dailyLimit}) erreicht – Pause bis Mitternacht") }
            nextReactionAt = now + 10 * 60_000L
            return
        }
        reactionLimitLogged = false
        // Nicht in den letzten 40 Sekunden eines Videos anfangen.
        if (exo.duration > 0 && exo.duration - exo.currentPosition < 40_000) { nextReactionAt = now + 60_000; return }
        val info = ReactionBot.ClipInfo(item.title, item.source, lastTopic, exo.currentPosition.coerceAtLeast(0), exo.duration.coerceAtLeast(0))
        val wav = if (settings.withAudio) AudioSnippetRecorder.snapshotWav() else null
        val askChat = reactionCount % 3 == 2
        val clipId = item.id
        reactionInFlight = true
        store.countRequest()
        val style = ReactionBot.Style.forIndex(reactionCount)
        ReactionBot.request(settings, info, reactionsForClip.takeLast(4), wav, askChat, style) { result ->
            if (token != generation) return@request
            reactionInFlight = false
            val after = System.currentTimeMillis()
            result.onSuccess { text ->
                nextReactionAt = after + settings.intervalMinutes * 60_000L
                if (!_status.value.isActive || clipItem?.id != clipId) return@onSuccess // Video schon vorbei
                reactionCount += 1
                reactionsForClip += text
                reactionText = text
                reactionLabel = if (askChat) ReactionBot.CHAT_LABEL else style.label
                reactionUntil = after + REACTION_SHOW_MS
                appendLog("Kommentar (${reactionLabel.lowercase()}): $text")
                maybeQueueShort(text, reactionLabel, player?.currentPosition ?: -1L)
                renderClipOverlay()
            }.onFailure {
                // Bei Fehlern länger warten, damit nichts unnötig Kontingent frisst.
                nextReactionAt = after + maxOf(settings.intervalMinutes, 5) * 60_000L
                appendLog("Reaktions-Bot: ${LivePolicy.redact(it.message ?: "Fehler", listOf(settings.apiKey))}")
            }
        }
    }

    /** Zum Ausprobieren: nächsten Kommentar sofort anfordern (zählt fürs Tageslimit). */
    fun testReaction() {
        main.post {
            if (!_status.value.isActive) return@post
            if (reactionSettings == null) { appendLog("Reaktions-Bot ist aus (Schalter oder API-Schlüssel fehlt)"); return@post }
            if (titleVisible) { titleVisible = false; renderClipOverlay() }
            nextReactionAt = 0L
            appendLog("Kommentar angefordert …")
            maybeRequestReaction(System.currentTimeMillis(), generation)
        }
    }

    /** Zum Ausprobieren: Begrüßung sofort mit Beispielnamen einblenden. */
    fun testGreeting(name: String = "Testzuschauer") {
        if (!_status.value.isActive || !inClip) return
        greetingName = name
        appendLog("Test-Begrüßung: $name")
        renderClipOverlay()
        val token = generation
        main.postDelayed({ if (token == generation) { greetingName = null; renderClipOverlay() } }, GREETING_SHOW_MS)
    }

    private fun setWishNote(text: String) {
        wishNote = text
        wishNoteUntil = System.currentTimeMillis() + 10_000
    }

    private fun finishRating() {
        val round = rating ?: return
        rating = null
        nextRatingAt = System.currentTimeMillis() + RATING_REPEAT_MS
        if (round.votes.isEmpty()) return
        viewerStore?.addScore(round.itemId, round.topic, round.sum.coerceIn(-3, 3))
        appendLog("Umfrage „${round.title.take(40)}“: top ${round.count(1)} · neutral ${round.count(0)} · flop ${round.count(-1)}")
        val store = viewerStore ?: return
        val (top, neutral, flop) = store.addVotes(round.itemId, round.count(1), round.count(0), round.count(-1))
        if (ViewerStore.shouldRemove(top, neutral, flop)) {
            store.markAutoRemoved(round.itemId)
            appendLog("Aussortiert vom Chat: „${round.title.take(40)}“ (insgesamt top $top · neutral $neutral · flop $flop) – läuft nicht mehr")
        }
    }

    /**
     * Läuft alle 5 s: Bewertungsrunde beenden, „Gleich im Programm“ in der letzten Minute
     * des Blocks einblenden, Wunsch-Hinweis ausblenden, Begrüßung (höchstens alle 5 Minuten).
     */
    private fun scheduleTick(token: Int) {
        main.postDelayed({
            if (token != generation || !_status.value.isActive) return@postDelayed
            val now = System.currentTimeMillis()
            var dirty = false
            // Zustandszeile alle 30 Minuten (hilft, Abbrüche zu erklären: Akku, Hitze, Speicher)
            watchConnections(now)
            if (now - lastHealthLogAt >= 30 * 60_000L) {
                lastHealthLogAt = now
                appContext?.let { ctx ->
                    val dests = _status.value.destinations.joinToString(" · ") { "${it.id.label}: ${it.state}" }
                    appendLog("Zustand: ${LiveCrashWatch.deviceLine(ctx)} · Bitrate $currentKbps/$targetKbps kbit/s · $dests")
                }
            }
            rating?.let { if (now >= it.endsAt) { finishRating(); dirty = true } }
            // Umfrage starten: 3 Minuten nach Clipbeginn (bei kurzen Clips früher), nicht während der Themenwahl.
            val exoNow = player
            // Lange Videos: Umfrage wiederholt sich (10 Min. Pause zwischen den Runden).
            val ratingDue = ratingStartedFor != currentId || now >= nextRatingAt
            if (inClip && rating == null && exoNow != null && ratingDue && exoNow.duration > 0) {
                val startAt = minOf(RATING_START_MS, exoNow.duration / 4)
                val remainingNow = exoNow.duration - exoNow.currentPosition
                val topicVoteSoon = isLastOfBlock && remainingNow <= TOPIC_VOTE_MS + RATING_MS
                if (exoNow.currentPosition >= startAt && remainingNow > 60_000 && !topicVoteSoon) {
                    val id = currentId
                    if (id != null) {
                        ratingStartedFor = id
                        nextRatingAt = Long.MAX_VALUE
                        rating = RatingRound(id, lastTopic, clipTitle.orEmpty(), now + minOf(RATING_MS, remainingNow - 30_000))
                        appendLog("Umfrage gestartet: Wie findest du „${clipTitle.orEmpty().take(40)}“?")
                        dirty = true
                    }
                }
            }
            // Banner mit Restzeit jede Minute auffrischen
            if (rating != null) dirty = true // Timer im Bild aktualisieren
            if (wishNote != null && now >= wishNoteUntil) { wishNote = null; dirty = true }
            if (reactionText != null && now >= reactionUntil) { reactionText = null; dirty = true }
            maybeRequestReaction(now, token)

            val exo = player
            if (inClip && exo != null && pendingTopicOptions.isNotEmpty() && exo.duration > 0 &&
                exo.duration - exo.currentPosition <= TOPIC_VOTE_MS
            ) {
                val options = pendingTopicOptions
                pendingTopicOptions = emptyList()
                poll = ChatPoll(options.map { ChatPoll.Option(it, it) })
                appendLog("Themenwahl gestartet: ${options.joinToString(" / ")}")
                dirty = true
            }
            if (inClip && exo != null) {
                val remaining = exo.duration - exo.currentPosition
                val nextText = if (exo.duration > 0 && remaining in 0..UP_NEXT_MS) {
                    if (isLastOfBlock) {
                        val next = poll?.winner()?.title ?: plannedTopic
                        next?.let { "Gleich im Programm: Thema „$it“" }
                    } else "Gleich: mehr zum Thema „$blockTopic“"
                } else null
                if (nextText != upNextText) { upNextText = nextText; dirty = true }
            }

            val name = if (inClip && greetingName == null) greeter?.due(now) else null
            if (name != null) {
                greetingName = name
                appendLog("Begrüßt: $name")
                dirty = true
                main.postDelayed({
                    if (token == generation) { greetingName = null; renderClipOverlay() }
                }, GREETING_SHOW_MS)
            }
            if (dirty) renderClipOverlay()
            scheduleTick(token)
        }, 5_000)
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
        filter.post(bitmap)
        filter.setScale(100f, 100f)
        filter.setPosition(0f, 0f)
    }

    private fun checkerFor(index: Int, token: Int): ConnectChecker = object : ConnectChecker {
        private fun onMain(block: () -> Unit) { main.post { if (token == generation && _status.value.isActive) block() } }
        override fun onConnectionStarted(url: String) {}
        override fun onConnectionSuccess() = onMain {
            connected += index; failed -= index
            silentAttempts.remove(index); lastAttemptAt.remove(index)
            reconnectAttempts.remove(index); reconnectPending.remove(index)
            updateDestination(index, "verbunden")
            appendLog("${destinations[index].id.label}: verbunden")
            clientAccess?.rememberVideoInfo(index)
            _status.value = _status.value.copy(phase = LivePhase.LIVE)
        }
        override fun onConnectionFailed(reason: String) = onMain { handleFailure(index, reason) }
        override fun onDisconnect() = onMain {
            if (index in paused) return@onMain
            if (index in connected) {
                connected -= index
                updateDestination(index, "getrennt")
                appendLog("${destinations[index].id.label}: Verbindung getrennt")
                // Unerwartet getrennt (wir haben nicht selbst gestoppt) → neu verbinden.
                scheduleReconnect(index, "Verbindung getrennt")
            }
        }
        override fun onAuthError() = onMain { handleFailure(index, "Streamschlüssel oder Server-Adresse abgelehnt") }
        override fun onAuthSuccess() {}
    }

    private fun handleFailure(index: Int, reason: String) {
        val multi = stream ?: return
        if (index in paused) return
        val label = destinations[index].id.label
        val safeReason = LivePolicy.redact(reason, secrets)
        connected -= index
        val retrying = runCatching { multi.getStreamClient(MultiType.RTMP, index).reTry(5000, reason) }.getOrDefault(false)
        if (retrying) {
            lastAttemptAt[index] = System.currentTimeMillis()
            updateDestination(index, "neuer Versuch …")
            appendLog("$label: $safeReason – neuer Versuch in 5 s")
            return
        }
        appendLog("$label: $safeReason")
        // Abgelehnter Schlüssel ist endgültig; alles andere (Netz weg, DSL-Neueinwahl, Server-Abbruch) wird ewig neu versucht.
        if (reason.contains("Streamschlüssel")) {
            failed += index
            updateDestination(index, "fehlgeschlagen")
            if (clientAccess?.softDisconnect(index) != true && destinations.indices.any { it != index && it in connected }) {
                runCatching { multi.stopStream(MultiType.RTMP, index) }
            }
            if (failed.size == destinations.size) finish(LivePhase.ERROR, "Keine Plattform erreichbar: $safeReason")
            return
        }
        scheduleReconnect(index, safeReason)
    }

    /**
     * Verbindung zu einem Ziel neu aufbauen, solange die Sendung läuft – ohne Obergrenze.
     * Wartezeit wächst: 10 s, 20 s, 40 s … höchstens 2 Minuten.
     */
    private fun scheduleReconnect(index: Int, reason: String) {
        val multi = stream ?: return
        if (index in reconnectPending || index in failed || index in paused) return
        reconnectPending += index
        val attempt = (reconnectAttempts[index] ?: 0) + 1
        reconnectAttempts[index] = attempt
        val delayMs = (10_000L shl (attempt - 1).coerceAtMost(4)).coerceAtMost(120_000L)
        val label = destinations[index].id.label
        updateDestination(index, "verbindet neu (Versuch $attempt) …")
        appendLog("$label: $reason – Neuverbindung #$attempt in ${delayMs / 1000} s")
        val token = generation
        main.postDelayed({
            if (token != generation || !_status.value.isActive || stream !== multi) return@postDelayed
            reconnectPending -= index
            if (index in paused) return@postDelayed
            if (index in connected) return@postDelayed
            restartClient(multi, index)
        }, delayMs)
    }

    /**
     * Wächter (läuft im 5-s-Takt): Hängt ein Ziel nach einem Verbindungsversuch länger als 45 s ohne
     * Rückmeldung („weder verbunden noch Fehler“), wird erneut verbunden. Nach drei stummen Versuchen
     * werden alle Verbindungen einmal komplett neu aufgebaut (andere Ziele haken dabei kurz).
     */
    private val lastAttemptAt = mutableMapOf<Int, Long>()
    private val silentAttempts = mutableMapOf<Int, Int>()
    /**
     * Sendepuffer-Wächter: Die Video-Bibliothek puffert unbegrenzt, wenn eine Verbindung hängt
     * (Netz stockt, Server antwortet nicht). Am 17.12. lief der Speicher so in ~25 Min. voll → Absturz.
     * Jetzt: Puffer > ~12 s wird verworfen; passiert das dreimal in 2 Minuten, wird das Ziel neu verbunden.
     */
    private val overflowTimes = mutableMapOf<Int, MutableList<Long>>()
    /**
     * Automatische Bitrate: Twitch und Kick teilen sich einen Encoder und damit den Upload.
     * Staut sich bei einem Ziel der Puffer, ist der Upload zu knapp → Bitrate senken, statt nur
     * den Puffer wegzuwerfen (das ließ den Stream hängen). Läuft es eine Weile ruhig → langsam wieder hoch.
     */
    private var targetKbps = 0
    private var currentKbps = 0
    private var lastBitrateChangeAt = 0L
    private var calmSince = 0L
    private fun setBitrate(kbps: Int, reason: String) {
        val multi = stream ?: return
        val next = kbps.coerceIn(ADAPTIVE_MIN_KBPS, targetKbps)
        if (next == currentKbps) return
        runCatching { multi.setVideoBitrateOnFly(next * 1000) }.onSuccess {
            appendLog("Bitrate ${if (next < currentKbps) "gesenkt" else "erhöht"}: $currentKbps → $next kbit/s ($reason)")
            currentKbps = next
            lastBitrateChangeAt = System.currentTimeMillis()
        }
    }
    private fun adaptBitrate(now: Long, maxItems: Int) {
        if (targetKbps <= 0) return
        // ~30 Bilder + ~43 Tonpakete pro Sekunde → 150 Pakete ≈ 2 s Stau
        if (maxItems >= CONGESTION_PACKETS) {
            calmSince = now
            if (now - lastBitrateChangeAt >= 8_000) setBitrate((currentKbps * 0.7).toInt(), "Upload zu knapp, $maxItems Pakete im Stau")
        } else if (maxItems > CALM_PACKETS) {
            calmSince = now
        } else if (currentKbps < targetKbps && now - calmSince >= 90_000 && now - lastBitrateChangeAt >= 90_000) {
            setBitrate(currentKbps + maxOf(150, targetKbps / 10), "Verbindung stabil")
            calmSince = now
        }
    }
    /** Netz-Ereignisse mitschreiben: Wann war das Netz weg, wann wieder da, und mit welchem Signal. */
    private var networkCallback: android.net.ConnectivityManager.NetworkCallback? = null
    private fun watchNetwork(context: Context) {
        val cm = context.getSystemService(android.net.ConnectivityManager::class.java) ?: return
        networkCallback?.let { runCatching { cm.unregisterNetworkCallback(it) } }
        val callback = object : android.net.ConnectivityManager.NetworkCallback() {
            override fun onLost(network: android.net.Network) {
                main.post { if (_status.value.isActive) appendLog("NETZ WEG – Verbindung zum Internet verloren") }
            }
            override fun onAvailable(network: android.net.Network) {
                main.post { if (_status.value.isActive) appendLog("Netz wieder da · ${LiveCrashWatch.networkLine(context)}") }
            }
        }
        runCatching { cm.registerDefaultNetworkCallback(callback) }.onSuccess { networkCallback = callback }
    }

    private fun stopWatchingNetwork() {
        val context = appContext ?: return
        val cm = context.getSystemService(android.net.ConnectivityManager::class.java) ?: return
        networkCallback?.let { runCatching { cm.unregisterNetworkCallback(it) } }
        networkCallback = null
    }

    private fun guardSendBuffers(now: Long) {
        val multi = stream ?: return
        var maxItems = 0
        destinations.indices.forEach { index ->
            if (index in paused) return@forEach
            val client = runCatching { multi.getStreamClient(MultiType.RTMP, index) }.getOrNull() ?: return@forEach
            val items = runCatching { client.getItemsInCache() }.getOrDefault(0)
            if (index in connected) maxItems = maxOf(maxItems, items)
            if (items < MAX_BUFFERED_PACKETS) return@forEach
            runCatching { client.clearCache() }
            // Nach dem Verwerfen sofort ein Vollbild senden, sonst zeigen Zuschauer bis zum nächsten
            // Schlüsselbild nur Standbild/Artefakte.
            runCatching { multi.requestKeyframe() }
            calmSince = now
            setBitrate((currentKbps * 0.6).toInt(), "Puffer übergelaufen")
            val label = destinations[index].id.label
            val times = overflowTimes.getOrPut(index) { mutableListOf() }
            times += now
            times.removeAll { now - it > 120_000 }
            appendLog("$label: Sendepuffer übergelaufen ($items Pakete) – Verbindung stockt, Puffer geleert · ${appContext?.let { LiveCrashWatch.networkLine(it) } ?: ""}")
            if (times.size >= 3) {
                times.clear()
                connected -= index
                scheduleReconnect(index, "Verbindung hängt dauerhaft")
            }
        }
        adaptBitrate(now, maxItems)
    }

    private fun watchConnections(now: Long) {
        guardSendBuffers(now)
        val multi = stream ?: return
        destinations.indices.forEach { index ->
            if (index in connected || index in paused || index in failed || index in reconnectPending) return@forEach
            val since = lastAttemptAt[index] ?: return@forEach
            if (now - since < 45_000) return@forEach
            val label = destinations[index].id.label
            val silent = (silentAttempts[index] ?: 0) + 1
            silentAttempts[index] = silent
            if (silent >= 3) {
                // Nur das hängende Ziel neu aufbauen. Früher wurden ALLE Verbindungen neu gestartet –
                // dabei riss am 18.12. 00:11 die bis dahin stabile Kick-Verbindung mit ab.
                silentAttempts.remove(index)
                appendLog("$label hängt nach mehreren Versuchen – baue nur $label komplett neu auf")
                connected -= index
                restartClient(multi, index)
                updateDestination(index, "verbindet neu …")
            } else {
                lastAttemptAt[index] = now
                scheduleReconnect(index, "keine Antwort vom Server (stummer Versuch $silent)")
            }
        }
    }

    /** Statt die Sendung zu beenden: Pausenbild zeigen und nach 30 s mit anderen Videos weitermachen. */
    private fun pauseAndRetry(reason: String) {
        appendLog("$reason – kurze Pause, in 30 s geht es weiter")
        main.removeCallbacksAndMessages(OVERLAY_TOKEN)
        inClip = false
        player?.playWhenReady = false
        showOverlay(LiveOverlayRenderer.standby("Kleine Pause – gleich geht's weiter …"))
        failuresInRow = 0
        recentIds.clear()
        main.postAtTime({ if (_status.value.isActive) playNext() }, OVERLAY_TOKEN, android.os.SystemClock.uptimeMillis() + 30_000)
    }

    private fun updateDestination(index: Int, state: String) {
        val id = destinations.getOrNull(index)?.id ?: return
        _status.value = _status.value.copy(destinations = _status.value.destinations.map { if (it.id == id) it.copy(state = state) else it })
    }

    private fun appendLog(line: String) {
        val stamped = stamp(LivePolicy.redact(line, secrets))
        _status.value = _status.value.copy(log = (_status.value.log + stamped).takeLast(40))
        persistLog(stamped)
    }

    /** Protokoll zusätzlich in eine Datei, damit es nach einem Absturz noch lesbar ist (max. ~200 KB). */
    private fun persistLog(line: String) {
        val file = logFile ?: return
        if (line.isBlank()) return
        runCatching {
            if (file.length() > 200_000) {
                val keep = file.readLines().takeLast(800)
                file.writeText(keep.joinToString("\n", postfix = "\n"))
            }
            file.appendText(SimpleDateFormat("dd.MM. ", Locale.GERMANY).format(Date()) + line + "\n")
        }
    }

    /** Die letzten Zeilen des gespeicherten Protokolls (auch von früheren Sendungen / vor einem Absturz). */
    fun savedLog(context: Context, lines: Int = 60): List<String> = runCatching {
        java.io.File(context.applicationContext.filesDir, "live-log.txt").takeIf { it.exists() }?.readLines()?.takeLast(lines).orEmpty()
    }.getOrDefault(emptyList())

    private fun stamp(line: String) = "${SimpleDateFormat("HH:mm:ss", Locale.GERMANY).format(Date())} $line"

    private fun finish(phase: LivePhase, message: String) {
        generation += 1
        main.removeCallbacksAndMessages(OVERLAY_TOKEN)
        refreshPending = false
        chat?.stop(); chat = null
        poll = null
        greeter = null
        greetingName = null
        reactionSettings = null; reactionStore = null; reactionText = null
        reactionInFlight = false; reactionsForClip.clear(); clipItem = null; nextReactionAt = 0L
        inClip = false
        finishRating()
        upNextText = null; wishNote = null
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
        persistLog(stamp(LivePolicy.redact(message, secrets)))
        appContext?.let { LiveCrashWatch.markLiveActive(it, false) }
        stopWatchingNetwork()
        reconnectPending.clear()
        val log = (_status.value.log + stamp(LivePolicy.redact(message, secrets))).takeLast(40)
        _status.value = _status.value.copy(
            phase = phase,
            destinations = _status.value.destinations.map { it.copy(state = "beendet") },
            currentTitle = "",
            currentId = "",
            pollLine = "",
            message = LivePolicy.redact(message, secrets),
            log = log
        )
        secrets = emptyList()
    }

    private val OVERLAY_TOKEN = Any()
    private const val GREETING_SHOW_MS = 10_000L
    private const val REACTION_SHOW_MS = 25_000L
    private const val FIRST_REACTION_DELAY_MS = 75_000L
    private const val RATING_MS = 5 * 60_000L
    private const val RATING_START_MS = 3 * 60_000L
    private const val RATING_REPEAT_MS = 10 * 60_000L
    private const val UP_NEXT_MS = 60_000L
    private const val TOPIC_VOTE_MS = 10 * 60_000L
    /** ~12 s bei 30 Bildern + Ton pro Sekunde */
    private const val MAX_BUFFERED_PACKETS = 900
    private const val CONGESTION_PACKETS = 150
    private const val CALM_PACKETS = 40
    private const val ADAPTIVE_MIN_KBPS = 600
    private const val WISH_COOLDOWN_MS = 10 * 60_000L
}
