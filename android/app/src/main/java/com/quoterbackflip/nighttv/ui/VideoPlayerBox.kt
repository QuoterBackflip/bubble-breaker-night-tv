package com.quoterbackflip.nighttv.ui

import android.os.SystemClock
import android.util.Log
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.media3.common.MediaItem as ExoMediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import com.quoterbackflip.nighttv.R
import com.quoterbackflip.nighttv.data.DiagnosticsLogger
import com.quoterbackflip.nighttv.data.NetworkMonitor
import com.quoterbackflip.nighttv.playback.NightPlaybackService
import kotlinx.coroutines.delay

private const val PLAYER_LOG_TAG = "NightTvPlayer"

@Composable
fun VideoPlayerBox(
    streamUrl: String?,
    modifier: Modifier = Modifier,
    nextStreamUrl: String? = null,
    streamTitle: String = "",
    initialPositionMs: Long = 0L,
    seekRequestMs: Long? = null,
    autoPlay: Boolean = false,
    cleanFeedMode: Boolean = false,
    enableBackgroundService: Boolean = false,
    networkMonitor: NetworkMonitor? = null,
    diagnosticsLogger: DiagnosticsLogger? = null,
    onPositionSample: ((positionMs: Long, isPlaying: Boolean) -> Unit)? = null,
    onPlaybackEnded: (() -> Unit)? = null,
    onPlaybackFailed: ((String) -> Unit)? = null
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val activeNetworkMonitor = networkMonitor ?: remember(context) { NetworkMonitor(context) }
    val activeLogger = diagnosticsLogger ?: remember(context) { DiagnosticsLogger(context) }
    val currentCleanFeed by rememberUpdatedState(cleanFeedMode)
    val currentAutoPlay by rememberUpdatedState(autoPlay)
    val currentEnableService by rememberUpdatedState(enableBackgroundService)
    val currentStreamTitle by rememberUpdatedState(streamTitle)
    val currentOnPositionSample by rememberUpdatedState(onPositionSample)
    val currentOnPlaybackEnded by rememberUpdatedState(onPlaybackEnded)
    val currentOnPlaybackFailed by rememberUpdatedState(onPlaybackFailed)

    var playerError by remember(streamUrl) { mutableStateOf<String?>(null) }
    var isPlayerActive by remember(streamUrl) { mutableStateOf(autoPlay || cleanFeedMode) }
    var showEmergencySlate by remember(streamUrl) { mutableStateOf(false) }
    var emergencyReason by remember(streamUrl) { mutableStateOf("") }
    var isBuffering by remember(streamUrl) { mutableStateOf(false) }

    if (streamUrl.isNullOrBlank()) {
        Box(
            modifier = modifier
                .fillMaxWidth()
                .aspectRatio(16f / 9f)
                .background(Color(0xFF070A10)),
            contentAlignment = Alignment.Center
        ) {
            Text(
                text = "Keine direkte HTTPS-Videovorschau geladen",
                color = Color(0xFF94A3B8),
                fontSize = 13.sp,
                modifier = Modifier.padding(16.dp)
            )
        }
        return
    }

    val exoPlayer = remember(context) {
        val loadControl = DefaultLoadControl.Builder()
            .setBufferDurationsMs(
                /* minBufferMs = */ 15_000,
                /* maxBufferMs = */ 60_000,
                /* bufferForPlaybackMs = */ 2_500,
                /* bufferForPlaybackAfterRebufferMs = */ 5_000
            )
            .build()
        ExoPlayer.Builder(context)
            .setLoadControl(loadControl)
            .build()
    }
    val stabilityTracker = remember(exoPlayer) {
        PlaybackStabilityTracker(maxConsecutiveFailures = 3, bufferLossThresholdMs = 5_000L)
    }

    fun syncForegroundService(active: Boolean) {
        if (!currentEnableService) return
        if (active) {
            NightPlaybackService.startOrUpdate(
                context = context,
                title = currentStreamTitle.ifBlank { "Bubble Breaker · Night-TV" },
                subtitle = if (currentCleanFeed) "Clean-Feed aktiv" else "Sendewiedergabe aktiv"
            )
        } else {
            NightPlaybackService.stop(context)
        }
    }

    // Monitor buffering duration > 5s and automatically show local emergency slate
    LaunchedEffect(isBuffering, exoPlayer) {
        if (!isBuffering) return@LaunchedEffect
        val startedMs = SystemClock.elapsedRealtime()
        stabilityTracker.onBufferingStarted(startedMs)
        activeLogger.log("REBUFFER", "Pufferung gestartet", "url=$streamUrl")
        while (isBuffering) {
            delay(500L)
            val nowMs = SystemClock.elapsedRealtime()
            if (stabilityTracker.evaluateBufferTimeout(nowMs, isBuffering = true)) {
                showEmergencySlate = true
                emergencyReason = stabilityTracker.emergencySlateReason
                activeLogger.log("REBUFFER", "Notfallbild nach >5s Pufferverlust aktiv", emergencyReason)
            }
        }
    }

    // Periodic 10-second checkpoint saving while playing
    LaunchedEffect(streamUrl, exoPlayer) {
        while (true) {
            delay(PlaybackResumePolicy.CHECKPOINT_INTERVAL_MS)
            val playingNow = exoPlayer.isPlaying || exoPlayer.playWhenReady
            currentOnPositionSample?.invoke(exoPlayer.currentPosition.coerceAtLeast(0L), playingNow)
        }
    }

    // Explicit seek trigger (e.g. 3-frame preview jump in Review tab)
    LaunchedEffect(seekRequestMs, streamUrl) {
        if (seekRequestMs != null && seekRequestMs >= 0L) {
            val duration = exoPlayer.duration.takeIf { it > 0L }
            val boundedTarget = if (duration != null) seekRequestMs.coerceIn(0L, duration) else seekRequestMs
            exoPlayer.seekTo(boundedTarget)
        }
    }

    DisposableEffect(exoPlayer, lifecycleOwner, activeNetworkMonitor, activeLogger) {
        val unregisterNetwork = activeNetworkMonitor.observeOnline { online ->
            val hasActiveStream = !stabilityTracker.currentStreamUrl.isNullOrBlank()
            val playingOrBuffering = exoPlayer.isPlaying ||
                exoPlayer.playbackState == Player.STATE_BUFFERING ||
                exoPlayer.playWhenReady

            activeLogger.log("NETWORK", if (online) "Online" else "Offline", "activeStream=$hasActiveStream")

            val shouldResume = stabilityTracker.onConnectivityChanged(
                isOnline = online,
                hasActiveStream = hasActiveStream,
                wasPlayingOrBuffering = playingOrBuffering
            )
            if (!online) {
                Log.w(PLAYER_LOG_TAG, "Netzwerkverbindung unterbrochen – vorhandener Puffer bleibt aktiv")
                if (stabilityTracker.emergencySlateActive) {
                    showEmergencySlate = true
                    emergencyReason = stabilityTracker.emergencySlateReason
                }
            } else if (shouldResume) {
                Log.i(PLAYER_LOG_TAG, "Netzwerk wiederhergestellt – Wiedergabe wird automatisch fortgesetzt")
                playerError = null
                if (exoPlayer.playbackState == Player.STATE_IDLE || exoPlayer.playerError != null) {
                    exoPlayer.prepare()
                }
                exoPlayer.playWhenReady = true
                exoPlayer.play()
            }
        }

        val playerListener = object : Player.Listener {
            override fun onMediaItemTransition(mediaItem: ExoMediaItem?, reason: Int) {
                if (reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO) {
                    activeLogger.log("PLAYBACK", "Prefetch-Übergang zum nächsten Video", "uri=${mediaItem?.localConfiguration?.uri}")
                    stabilityTracker.onPlaybackReady()
                    showEmergencySlate = false
                    currentOnPlaybackEnded?.invoke()
                }
            }

            override fun onPlayerError(error: PlaybackException) {
                val errorLabel = "${error.errorCodeName}: ${error.message ?: "Unbekannter Wiedergabefehler"}"
                Log.w(PLAYER_LOG_TAG, "Player-Fehler bei ${stabilityTracker.currentStreamUrl}: $errorLabel", error)
                activeLogger.log("ERROR", errorLabel, "url=${stabilityTracker.currentStreamUrl}")

                val onlineNow = activeNetworkMonitor.isOnline()
                val decision = stabilityTracker.onPlayerError(
                    errorLabel = error.errorCodeName,
                    isOnline = onlineNow
                )

                showEmergencySlate = stabilityTracker.emergencySlateActive
                emergencyReason = stabilityTracker.emergencySlateReason

                when (decision.action) {
                    PlaybackErrorAction.WAIT_FOR_RECONNECT -> {
                        playerError = decision.userNotice
                        isPlayerActive = true
                    }

                    PlaybackErrorAction.RETRY_CURRENT_STREAM -> {
                        Log.i(PLAYER_LOG_TAG, "Einmaliger Neuversuch via prepare() für ${stabilityTracker.currentStreamUrl}")
                        playerError = decision.userNotice
                        exoPlayer.prepare()
                        exoPlayer.playWhenReady = currentAutoPlay || currentCleanFeed || exoPlayer.playWhenReady
                    }

                    PlaybackErrorAction.SKIP_TO_NEXT_VIDEO -> {
                        Log.w(PLAYER_LOG_TAG, "Skip nach erneutem Fehler (${decision.consecutiveFailures}/3)")
                        playerError = decision.userNotice
                        val failedHandler = currentOnPlaybackFailed
                        if (failedHandler != null) {
                            failedHandler(decision.userNotice)
                        } else {
                            currentOnPlaybackEnded?.invoke()
                        }
                    }

                    PlaybackErrorAction.PAUSE_WITH_ERROR_LIMIT -> {
                        Log.e(PLAYER_LOG_TAG, "Endlosschleifen-Schutz aktiv nach ${decision.consecutiveFailures} Fehlern – Player pausiert")
                        exoPlayer.playWhenReady = false
                        exoPlayer.pause()
                        isPlayerActive = false
                        playerError = decision.userNotice
                        syncForegroundService(false)
                    }
                }
            }

            override fun onPlaybackStateChanged(playbackState: Int) {
                isBuffering = playbackState == Player.STATE_BUFFERING
                isPlayerActive = currentCleanFeed ||
                    playbackState == Player.STATE_BUFFERING ||
                    (playbackState == Player.STATE_READY && exoPlayer.playWhenReady)

                if (playbackState == Player.STATE_READY && exoPlayer.playWhenReady) {
                    stabilityTracker.onPlaybackReady()
                    playerError = null
                    showEmergencySlate = false
                    emergencyReason = ""
                    syncForegroundService(true)
                } else if (playbackState == Player.STATE_ENDED) {
                    stabilityTracker.onPlaybackReady()
                    showEmergencySlate = false
                    currentOnPlaybackEnded?.invoke()
                }
            }

            override fun onIsPlayingChanged(isPlaying: Boolean) {
                isPlayerActive = isPlaying ||
                    currentCleanFeed ||
                    exoPlayer.playbackState == Player.STATE_BUFFERING
                if (isPlaying) {
                    stabilityTracker.onPlaybackReady()
                    playerError = null
                    showEmergencySlate = false
                    emergencyReason = ""
                    syncForegroundService(true)
                } else {
                    currentOnPositionSample?.invoke(exoPlayer.currentPosition.coerceAtLeast(0L), false)
                    if (exoPlayer.playbackState == Player.STATE_READY && !exoPlayer.playWhenReady) {
                        syncForegroundService(false)
                    }
                }
            }
        }
        val lifecycleObserver = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_STOP && !currentCleanFeed && !currentEnableService) {
                exoPlayer.pause()
            }
        }
        exoPlayer.addListener(playerListener)
        lifecycleOwner.lifecycle.addObserver(lifecycleObserver)
        onDispose {
            currentOnPositionSample?.invoke(exoPlayer.currentPosition.coerceAtLeast(0L), false)
            unregisterNetwork()
            lifecycleOwner.lifecycle.removeObserver(lifecycleObserver)
            exoPlayer.removeListener(playerListener)
            exoPlayer.release()
            if (currentEnableService) {
                NightPlaybackService.stop(context)
            }
        }
    }

    // Playlist configuration + next item prefetching without resetting active playback if already queued
    LaunchedEffect(streamUrl, nextStreamUrl, autoPlay, initialPositionMs) {
        stabilityTracker.onStreamSelected(streamUrl)
        if (!stabilityTracker.pausedDueToFailureLimit) {
            playerError = null
            val currentQueuedUri = exoPlayer.currentMediaItem?.localConfiguration?.uri?.toString()
            if (currentQueuedUri == streamUrl && exoPlayer.playbackState != Player.STATE_IDLE) {
                // Keep playing seamlessly; only update prefetched next item at index + 1
                val nextIndex = exoPlayer.currentMediaItemIndex + 1
                while (exoPlayer.mediaItemCount > nextIndex) {
                    exoPlayer.removeMediaItem(nextIndex)
                }
                if (!nextStreamUrl.isNullOrBlank() && nextStreamUrl != streamUrl) {
                    exoPlayer.addMediaItem(ExoMediaItem.fromUri(nextStreamUrl))
                }
            } else {
                val items = buildList {
                    add(ExoMediaItem.fromUri(streamUrl))
                    if (!nextStreamUrl.isNullOrBlank() && nextStreamUrl != streamUrl) {
                        add(ExoMediaItem.fromUri(nextStreamUrl))
                    }
                }
                exoPlayer.setMediaItems(items, 0, initialPositionMs.coerceAtLeast(0L))
                exoPlayer.prepare()
                exoPlayer.playWhenReady = autoPlay
                activeLogger.log(
                    "PLAYBACK",
                    "Stream geladen",
                    "prefetchNext=${!nextStreamUrl.isNullOrBlank()}, startMs=$initialPositionMs"
                )
            }
        }
    }

    Box(
        modifier = modifier
            .fillMaxWidth()
            .aspectRatio(16f / 9f)
            .background(Color.Black)
    ) {
        AndroidView(
            factory = { ctx ->
                PlayerView(ctx).apply {
                    player = exoPlayer
                    useController = !cleanFeedMode
                    keepScreenOn = isPlayerActive || cleanFeedMode
                }
            },
            update = { view ->
                if (view.player !== exoPlayer) {
                    view.player = exoPlayer
                }
                view.useController = !cleanFeedMode
                view.keepScreenOn = isPlayerActive || cleanFeedMode
            },
            modifier = Modifier.fillMaxSize()
        )

        if (showEmergencySlate) {
            LocalEmergencySlateLoop(
                reason = emergencyReason,
                errorNotice = playerError,
                showRetryButton = stabilityTracker.pausedDueToFailureLimit,
                onRetry = {
                    stabilityTracker.onManualReset()
                    playerError = null
                    showEmergencySlate = false
                    val items = buildList {
                        add(ExoMediaItem.fromUri(streamUrl))
                        if (!nextStreamUrl.isNullOrBlank() && nextStreamUrl != streamUrl) {
                            add(ExoMediaItem.fromUri(nextStreamUrl))
                        }
                    }
                    exoPlayer.setMediaItems(items, 0, 0L)
                    exoPlayer.prepare()
                    exoPlayer.playWhenReady = true
                }
            )
        } else if (playerError != null) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(Color(0xCC0B0F17))
                    .padding(16.dp),
                contentAlignment = Alignment.Center
            ) {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center
                ) {
                    Text(
                        text = playerError ?: "",
                        color = Color(0xFFFCA5A5),
                        fontSize = 13.sp
                    )
                    Spacer(Modifier.height(10.dp))
                    OutlinedButton(
                        onClick = {
                            stabilityTracker.onManualReset()
                            playerError = null
                            exoPlayer.setMediaItem(ExoMediaItem.fromUri(streamUrl))
                            exoPlayer.prepare()
                            exoPlayer.playWhenReady = true
                        }
                    ) {
                        Text("Erneut versuchen", color = Color(0xFFF1F5F9))
                    }
                }
            }
        }
    }
}

@Composable
private fun LocalEmergencySlateLoop(
    reason: String,
    errorNotice: String?,
    showRetryButton: Boolean,
    onRetry: () -> Unit
) {
    val transition = rememberInfiniteTransition(label = "emergency_slate_loop")
    val pulse by transition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 2200, easing = LinearEasing),
            repeatMode = RepeatMode.Restart
        ),
        label = "emergency_slate_pulse"
    )

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color(0xF00B0F17))
            .padding(20.dp),
        contentAlignment = Alignment.Center
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center
        ) {
            Image(
                painter = painterResource(id = R.drawable.ic_nighttv_emblem),
                contentDescription = null,
                modifier = Modifier.size(56.dp)
            )
            Spacer(Modifier.height(10.dp))
            Text(
                text = stringResource(R.string.emergency_slate_title),
                color = Color(0xFFF59E0B),
                fontWeight = FontWeight.Bold,
                fontSize = 18.sp
            )
            Spacer(Modifier.height(4.dp))
            Text(
                text = stringResource(R.string.emergency_slate_subtitle),
                color = Color(0xFFCBD5E1),
                fontSize = 12.sp,
                textAlign = TextAlign.Center
            )
            if (reason.isNotBlank()) {
                Text(
                    text = reason,
                    color = Color(0xFFFDE68A),
                    fontSize = 11.sp,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.padding(top = 4.dp)
                )
            }
            if (!errorNotice.isNullOrBlank()) {
                Text(
                    text = errorNotice,
                    color = Color(0xFFFCA5A5),
                    fontSize = 11.sp,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.padding(top = 4.dp)
                )
            }
            Spacer(Modifier.height(12.dp))
            LinearProgressIndicator(
                progress = { pulse },
                modifier = Modifier.fillMaxWidth(0.55f),
                color = Color(0xFFF59E0B),
                trackColor = Color(0x33FFFFFF)
            )
            if (showRetryButton) {
                Spacer(Modifier.height(10.dp))
                OutlinedButton(onClick = onRetry) {
                    Text("Manuell fortsetzen", color = Color(0xFFF1F5F9))
                }
            }
        }
    }
}
