package com.quoterbackflip.nighttv.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.runtime.collectAsState
import androidx.compose.ui.draw.clip
import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.view.WindowManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Cast
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.VideoLibrary
import androidx.compose.material.icons.filled.Dashboard
import androidx.compose.material.icons.filled.LiveTv
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Shuffle
import androidx.compose.material.icons.filled.SkipNext
import androidx.compose.material.icons.filled.SkipPrevious
import androidx.compose.material.icons.filled.VerifiedUser
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.core.content.ContextCompat
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.quoterbackflip.nighttv.data.AppDataStore
import com.quoterbackflip.nighttv.data.DiagnosticsLogger
import com.quoterbackflip.nighttv.data.DiscoveryAdapters
import com.quoterbackflip.nighttv.data.NetworkMonitor
import com.quoterbackflip.nighttv.data.RightsGate
import com.quoterbackflip.nighttv.model.ApprovalStatus
import com.quoterbackflip.nighttv.model.ContentReview
import com.quoterbackflip.nighttv.model.DiscoveryHit
import com.quoterbackflip.nighttv.model.LicenseSignalFilter
import com.quoterbackflip.nighttv.model.MediaItem
import com.quoterbackflip.nighttv.model.ProviderId
import com.quoterbackflip.nighttv.model.ReviewFilter
import com.quoterbackflip.nighttv.model.RightsReview
import com.quoterbackflip.nighttv.model.SourceFetchOutcome
import com.quoterbackflip.nighttv.model.VideoTypeOption
import com.quoterbackflip.nighttv.model.WorkflowArea
import com.quoterbackflip.nighttv.playback.NightPlaybackService
import com.quoterbackflip.nighttv.playback.NotificationPermissionPolicy
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.time.Instant
import java.util.UUID


private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NightTvApp() {
    val context = LocalContext.current
    val dataStore = remember(context) { AppDataStore(context) }
    val networkMonitor = remember(context) { NetworkMonitor(context) }
    val diagnosticsLogger = remember(context) { DiagnosticsLogger(context) }
    val adapters = remember { DiscoveryAdapters() }
    val scope = rememberCoroutineScope()

    var selectedTab by remember { mutableIntStateOf(1) }
    var tabBeforeSettings by remember { mutableIntStateOf(1) }
    var settingsPage by remember { mutableIntStateOf(0) }
    var catalog by remember { mutableStateOf(dataStore.loadCatalog()) }
    var rejectedKeys by remember { mutableStateOf(dataStore.loadRejectedKeys()) }
    var isOnline by remember { mutableStateOf(networkMonitor.isOnline()) }
    var statusMessage by remember { mutableStateOf("") }
    var notificationPermissionRequested by rememberSaveable { mutableStateOf(false) }

    val notificationPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            diagnosticsLogger.log("PERMISSION", "POST_NOTIFICATIONS erteilt")
        } else {
            diagnosticsLogger.log("PERMISSION", "POST_NOTIFICATIONS abgelehnt – Wiedergabe läuft weiter")
            statusMessage = NotificationPermissionPolicy.DENIED_STATUS_NOTICE
        }
    }

    LaunchedEffect(selectedTab) {
        if (selectedTab == 2) {
            val isGranted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                ContextCompat.checkSelfPermission(
                    context,
                    Manifest.permission.POST_NOTIFICATIONS
                ) == PackageManager.PERMISSION_GRANTED
            } else {
                true
            }
            if (NotificationPermissionPolicy.shouldRequestRuntimePermission(
                    sdkInt = Build.VERSION.SDK_INT,
                    alreadyRequested = notificationPermissionRequested,
                    isGranted = isGranted
                )
            ) {
                notificationPermissionRequested = true
                notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            } else {
                notificationPermissionRequested = true
            }
        }
    }

    DisposableEffect(networkMonitor, diagnosticsLogger) {
        val unregisterNet = networkMonitor.observeOnline { online ->
            isOnline = online
            diagnosticsLogger.log("APP_NET", if (online) "Online erkannt" else "Offline erkannt")
        }
        val unregisterThermal = diagnosticsLogger.observeThermalChanges()
        diagnosticsLogger.log("APP", "Night-TV Oberfläche gestartet")
        onDispose {
            unregisterNet()
            unregisterThermal()
        }
    }

    // Discovery state
    var searchQuery by remember { mutableStateOf("") }
    var searchJob by remember { mutableStateOf<Job?>(null) }
    var searchProgress by remember { mutableIntStateOf(0) }
    var searchTotal by remember { mutableIntStateOf(0) }
    // Standard: nur Lizenzen, die wir senden dürfen. Gilt für Suche, Auto-Vorrat und Zuschauerwünsche; die Wahl wird gemerkt.
    val licensePrefs = remember(context) { context.getSharedPreferences("ui_prefs", android.content.Context.MODE_PRIVATE) }
    var licenseFilter by remember {
        mutableStateOf(LicenseSignalFilter.entries.firstOrNull { it.name == licensePrefs.getString("licenseFilter", null) } ?: LicenseSignalFilter.ALLOWED)
    }
    val activeProviders = remember {
        mutableStateListOf(
            ProviderId.COMMONS_CC,
            ProviderId.OPEN_SOURCE_MOVIES,
            ProviderId.FEDFLIX,
            ProviderId.PEERTUBE,
            ProviderId.BLENDER_OPEN_MOVIES,
            ProviderId.PRELINGER,
            ProviderId.CCC_MEDIA,
            ProviderId.COMMONS,
            ProviderId.INTERNET_ARCHIVE,
            ProviderId.NASA
        )
    }
    var discoveryHits by remember { mutableStateOf<List<DiscoveryHit>>(emptyList()) }
    var sourceOutcomes by remember { mutableStateOf<List<SourceFetchOutcome>>(emptyList()) }

    // Review state
    var reviewFilter by remember { mutableStateOf(ReviewFilter.ALL) }
    var reviewSearch by remember { mutableStateOf("") }
    var expandedReviewId by remember { mutableStateOf<String?>(null) }
    var activePreviewId by remember { mutableStateOf<String?>(null) }

    // Broadcast & Bumper state
    var broadcastIndex by remember { mutableIntStateOf(0) }
    var initialResumePositionMs by remember { mutableLongStateOf(0L) }
    var resumeAutoPlay by remember { mutableStateOf(false) }
    // Zufall ist Standard, damit nicht jede Sendung mit demselben Video beginnt. Die Wahl wird gemerkt.
    val shufflePrefs = remember(context) { context.getSharedPreferences("ui_prefs", android.content.Context.MODE_PRIVATE) }
    var shuffleEnabled by remember { mutableStateOf(shufflePrefs.getBoolean("shuffle", true)) }
    var cleanFeedFullscreen by remember { mutableStateOf(false) }
    var showLowerThirdOverlay by remember { mutableStateOf(true) }
    var bumperEnabled by remember { mutableStateOf(true) }
    var activeBumperTopics by remember { mutableStateOf<Pair<String, String>?>(null) }

    // Startup resume (< 10 minutes after interruption/crash)
    LaunchedEffect(Unit) {
        val approvedPlaylist = catalog.filter { it.workflowArea == WorkflowArea.SEND_LIST && RightsGate.canPlay(it) }
        val checkpoint = dataStore.loadPlaybackCheckpoint()
        val resumeTarget = PlaybackResumePolicy.shouldResume(
            checkpoint = checkpoint,
            availableItemIds = approvedPlaylist.map { it.id }.toSet(),
            nowEpochMs = System.currentTimeMillis()
        )
        if (resumeTarget != null) {
            val idx = approvedPlaylist.indexOfFirst { it.id == resumeTarget.itemId }
            if (idx >= 0) {
                broadcastIndex = idx
                initialResumePositionMs = resumeTarget.positionMs
                resumeAutoPlay = true
                selectedTab = 2
                statusMessage = "Letzte Sendung automatisch fortgesetzt (Unterbrechung vor ${resumeTarget.ageSeconds}s)."
                diagnosticsLogger.log("RESUME", "Wiedergabe fortgesetzt", "itemId=${resumeTarget.itemId}, posMs=${resumeTarget.positionMs}")
            }
        }
    }

    LaunchedEffect(activeBumperTopics) {
        if (activeBumperTopics != null) {
            delay(6_000L)
            activeBumperTopics = null
        }
    }

    fun persistCatalog(next: List<MediaItem>) {
        catalog = next
        dataStore.saveCatalog(next)
    }

    fun persistRejected(next: Set<String>) {
        rejectedKeys = next
        dataStore.saveRejectedKeys(next)
    }

    // Einmalig: bisherige Videos ohne Thema automatisch einordnen (Titel reicht meist).
    LaunchedEffect(Unit) {
        val untagged = catalog.filter { it.genre.isBlank() }
        if (untagged.isNotEmpty()) {
            persistCatalog(catalog.map { item ->
                if (item.genre.isNotBlank()) item else {
                    val guess = com.quoterbackflip.nighttv.data.TopicTagger.guessTopic(item.title, item.safeStreamNote, "")
                    item.copy(genre = if (guess.isBlank()) "" else com.quoterbackflip.nighttv.live.ProgramPlanner.normalizeTopic(guess))
                }
            })
            statusMessage = "${untagged.size} Videos automatisch einem Thema zugeordnet."
        }
    }


    // ---- Shorts: vorgemerkte Clips schneiden (Standard: erst wenn keine Sendung läuft) ----
    val shortsStore = remember(context) { com.quoterbackflip.nighttv.live.ShortsStore(context) }
    var shortsVersion by remember { mutableIntStateOf(0) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(30_000)
            runCatching { shortsStore.cleanup() }
            if (!shortsStore.enabled) continue
            val live = com.quoterbackflip.nighttv.live.LiveStreamEngine.status.value.isActive
            if (live && !shortsStore.renderWhileLive) continue
            val next = shortsStore.load().firstOrNull {
                it.status == com.quoterbackflip.nighttv.live.ShortClip.PENDING ||
                    (it.status == com.quoterbackflip.nighttv.live.ShortClip.FAILED && it.attempts < 3)
            } ?: continue
            shortsStore.update(next.id) { it.copy(status = com.quoterbackflip.nighttv.live.ShortClip.RENDERING, attempts = it.attempts + 1) }
            shortsVersion++
            val out = java.io.File(shortsStore.dir, "${next.id}.mp4")
            val result = com.quoterbackflip.nighttv.live.ShortsRenderer.render(context, next, out)
            result.onSuccess { file ->
                shortsStore.update(next.id) { it.copy(status = com.quoterbackflip.nighttv.live.ShortClip.READY, filePath = file.absolutePath, error = "") }
                diagnosticsLogger.log("SHORT_READY", "Short fertig", next.title.take(60))
                statusMessage = "Neuer Short fertig: „${next.title.take(40)}“ (Manager → Shorts)"
            }.onFailure { e ->
                shortsStore.update(next.id) { it.copy(status = com.quoterbackflip.nighttv.live.ShortClip.FAILED, error = (e.message ?: "Fehler").take(160)) }
                diagnosticsLogger.log("SHORT_FAIL", "Short fehlgeschlagen", (e.message ?: "").take(120))
            }
            shortsVersion++
        }
    }

    // Einmalig (Themen-Regeln v2): Videos neu einordnen, deren Thema nur vom Suchbegriff kam.
    // Beispiel: Film über das Deutsche Reich lief unter „Medizin & Körper“. Nur ändern, wenn der Titel klar ein anderes Thema zeigt.
    LaunchedEffect(Unit) {
        val prefs = context.getSharedPreferences("ui_prefs", android.content.Context.MODE_PRIVATE)
        if (!prefs.getBoolean("retagV2", false)) {
            var changed = 0
            val next = catalog.map { item ->
                if (item.wishBy.isNotBlank()) return@map item
                val guess = com.quoterbackflip.nighttv.data.TopicTagger.guessTopic(item.title, item.safeStreamNote, "")
                if (guess == com.quoterbackflip.nighttv.live.ProgramPlanner.FALLBACK_TOPIC || com.quoterbackflip.nighttv.live.ProgramPlanner.sameTopic(guess, item.genre)) item
                else { changed += 1; item.copy(genre = com.quoterbackflip.nighttv.live.ProgramPlanner.normalizeTopic(guess)) }
            }
            if (changed > 0) {
                persistCatalog(next)
                statusMessage = "$changed Videos neu einem Thema zugeordnet (genauere Erkennung)."
            }
            prefs.edit().putBoolean("retagV2", true).apply()
        }
    }

    // ---- Auto-Vorrat: sucht im Hintergrund (solange die App läuft) neue Kandidaten ----
    val uiPrefs = remember(context) { context.getSharedPreferences("ui_prefs", android.content.Context.MODE_PRIVATE) }
    var autoRefill by remember { mutableStateOf(uiPrefs.getBoolean("autoRefill", false)) }
    var autoRefillInfo by remember { mutableStateOf("") }
    LaunchedEffect(autoRefill) {
        uiPrefs.edit().putBoolean("autoRefill", autoRefill).apply()
        while (autoRefill) {
            val waiting = catalog.count { it.workflowArea == WorkflowArea.REVIEW }
            if (waiting >= AUTO_REFILL_TARGET) {
                autoRefillInfo = "Vorrat voll ($waiting Kandidaten warten auf Prüfung)."
            } else if (!networkMonitor.isOnline()) {
                autoRefillInfo = "Vorrat: offline, neuer Versuch später."
            } else if (searchJob == null) {
                val topic = adapters.surpriseTopics.random()
                autoRefillInfo = "Vorrat sucht gerade: „$topic“ …"
                var added = 0
                for (provider in activeProviders.toList()) {
                    if (!autoRefill) break
                    val outcome = kotlinx.coroutines.withTimeoutOrNull(PROVIDER_TIMEOUT_MS) {
                        adapters.searchProvider(provider, topic, limit = 15, filter = licenseFilter)
                    } ?: continue
                    val known = catalog.map { it.externalKey }.toSet() + rejectedKeys
                    val fresh = outcome.hits.filter {
                        !it.discoveryOnly && it.externalKey !in known && it.directMediaUrl.isNotBlank()
                    }.distinctBy { it.externalKey }
                    if (fresh.isNotEmpty()) {
                        persistCatalog(catalog + fresh.map { candidateFromHit(it.copy(searchTopic = topic)) })
                        added += fresh.size
                    }
                    if (catalog.count { it.workflowArea == WorkflowArea.REVIEW } >= AUTO_REFILL_TARGET) break
                }
                val time = java.text.SimpleDateFormat("HH:mm", java.util.Locale.GERMANY).format(java.util.Date())
                autoRefillInfo = "Vorrat $time: $added neue Kandidaten zu „$topic“. Nächste Runde in ${AUTO_REFILL_INTERVAL_MS / 60_000} Min."
                diagnosticsLogger.log("AUTO_REFILL", "Vorrat aufgefüllt", "topic=$topic, added=$added")
            }
            delay(AUTO_REFILL_INTERVAL_MS)
        }
        if (!autoRefill) autoRefillInfo = ""
    }

    // ---- Zuschauerwünsche: „!wunsch Thema“ aus dem Chat wird sofort gesucht (unabhängig vom Auto-Vorrat) ----
    val viewerStore = remember(context) { com.quoterbackflip.nighttv.live.ViewerStore(context) }
    var wishInfo by remember { mutableStateOf("") }
    var quickReview by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        while (true) {
            // Auto-Freigabe (nur Kick, nur sichere Quellen) – läuft jede Minute über alle wartenden Kandidaten.
            if (com.quoterbackflip.nighttv.live.ChatSettingsStore(context).load().autoApproveKick) {
                val now = Instant.now().toString()
                var autoCount = 0
                val next = catalog.map { item ->
                    if (item.workflowArea == WorkflowArea.REVIEW && item.status != ApprovalStatus.APPROVED) {
                        com.quoterbackflip.nighttv.data.ApprovalRules.autoApprove(item, now)?.also { autoCount += 1 } ?: item
                    } else item
                }
                if (autoCount > 0) {
                    persistCatalog(next)
                    diagnosticsLogger.log("AUTO_APPROVE", "Automatisch freigegeben (Kick)", "count=$autoCount")
                    statusMessage = "$autoCount Videos automatisch für Kick freigegeben und in die Sendeliste gelegt."
                }
            }
            // Vom Chat aussortierte Videos (genug Stimmen, klar „flop“) auf die Ruheliste schieben – nicht löschen.
            // Dort (Tab Manager) kann man sie zurückholen oder endgültig löschen. Die Suche schlägt sie nicht neu vor.
            val removedIds = viewerStore.autoRemovedIds()
            if (removedIds.isNotEmpty()) {
                val gone = catalog.filter { it.id in removedIds && it.workflowArea == WorkflowArea.SEND_LIST }
                if (gone.isNotEmpty()) {
                    persistCatalog(catalog.map { if (it.id in removedIds && it.workflowArea == WorkflowArea.SEND_LIST) it.copy(workflowArea = WorkflowArea.ARCHIVE) else it })
                    diagnosticsLogger.log("AUTO_REST", "Vom Chat auf die Ruheliste", gone.joinToString { it.title.take(40) })
                    statusMessage = "${gone.size} schlecht bewertete(s) Video(s) auf die Ruheliste verschoben: " + gone.joinToString { "„${it.title.take(30)}“" }
                }
                viewerStore.clearAutoRemoved(removedIds)
            }
            val wish = viewerStore.wishes().firstOrNull()
            if (wish != null && searchJob == null && networkMonitor.isOnline()) {
                wishInfo = "Suche Zuschauerwunsch „${wish.topic}“ von ${wish.user} …"
                var added = 0
                for (provider in activeProviders.toList()) {
                    val outcome = kotlinx.coroutines.withTimeoutOrNull(PROVIDER_TIMEOUT_MS) {
                        adapters.searchProvider(provider, wish.topic, limit = 6, filter = licenseFilter)
                    } ?: continue
                    val known = catalog.map { it.externalKey }.toSet() + rejectedKeys
                    val fresh = outcome.hits.filter {
                        !it.discoveryOnly && it.externalKey !in known && it.directMediaUrl.isNotBlank()
                    }.distinctBy { it.externalKey }
                    if (fresh.isNotEmpty()) {
                        persistCatalog(catalog + fresh.map { candidateFromHit(it.copy(searchTopic = wish.topic, wishBy = wish.user)) })
                        added += fresh.size
                    }
                    if (added >= 6) break
                }
                viewerStore.removeWish(wish.topic)
                wishInfo = if (added > 0) "Wunsch „${wish.topic}“ (${wish.user}): $added Kandidaten im Tab Prüfen." else "Wunsch „${wish.topic}“ (${wish.user}): keine passenden Videos gefunden."
                diagnosticsLogger.log("WISH_SEARCH", wish.topic, "user=${wish.user}, added=$added")
                if (added > 0) statusMessage = wishInfo
            }
            delay(60_000L)
        }
    }

    fun cancelSearch() {
        searchJob?.cancel()
        searchJob = null
        searchProgress = 0
        searchTotal = 0
        statusMessage = "Suchlauf abgebrochen."
    }

    fun runSearch(surprise: Boolean) {
        isOnline = networkMonitor.isOnline()
        if (!isOnline) {
            statusMessage = "Keine Internetverbindung. Gespeicherte Bibliothek und Sendeliste bleiben offline verfügbar."
            return
        }
        searchJob?.cancel()
        val chosenQuery = if (surprise) adapters.surpriseTopics.random() else searchQuery
        val selected = activeProviders.toList()
        searchTotal = selected.size
        searchProgress = 0
        statusMessage = if (surprise) {
            "Überraschungs-Suchlauf („$chosenQuery“) gestartet…"
        } else {
            "Suche über ${selected.size} Quellen gestartet…"
        }

        searchJob = scope.launch {
            val outcomes = mutableListOf<SourceFetchOutcome>()
            val existingKeys = catalog.map { it.externalKey }.toSet() + rejectedKeys
            val collectedHits = mutableListOf<DiscoveryHit>()
            var addedCount = 0

            // Alle Quellen gleichzeitig abfragen: Eine langsame Quelle (z. B. Internet Archive)
            // blockiert so nicht mehr die anderen, und jede Quelle hat ein festes Zeitlimit.
            val channel = kotlinx.coroutines.channels.Channel<SourceFetchOutcome>(kotlinx.coroutines.channels.Channel.UNLIMITED)
            selected.forEach { provider ->
                launch {
                    val result = kotlinx.coroutines.withTimeoutOrNull(PROVIDER_TIMEOUT_MS) {
                        adapters.searchProvider(provider, chosenQuery, limit = 15, filter = licenseFilter)
                    } ?: SourceFetchOutcome(provider, false, emptyList(), "Zeitüberschreitung – Quelle hat nicht rechtzeitig geantwortet.")
                    channel.send(result)
                }
            }
            repeat(selected.size) {
                val result = channel.receive()
                outcomes.add(result)
                searchProgress += 1
                result.hits.forEach { hit ->
                    if (collectedHits.none { it.externalKey == hit.externalKey }) {
                        collectedHits.add(hit.copy(alreadyStagedOrRejected = hit.externalKey in existingKeys, searchTopic = chosenQuery))
                    }
                }
                sourceOutcomes = outcomes.toList()
                discoveryHits = collectedHits.toList()
                // Treffer direkt als (gesperrte) Prüfkandidaten ablegen – kein manuelles „Zur Prüfung“ mehr.
                val known = catalog.map { it.externalKey }.toSet() + rejectedKeys
                val fresh = result.hits.filter { hit ->
                    !hit.discoveryOnly && hit.directMediaUrl.isNotBlank() && hit.externalKey !in known
                }.distinctBy { it.externalKey }
                if (fresh.isNotEmpty()) {
                    persistCatalog(catalog + fresh.map { candidateFromHit(it.copy(searchTopic = chosenQuery)) })
                    addedCount += fresh.size
                }
            }

            searchJob = null
            val failures = outcomes.count { !it.ok }
            statusMessage = (if (addedCount > 0) "$addedCount neue Kandidaten zu „$chosenQuery“ – stehen unten zum Prüfen bereit."
                else "Keine neuen Videos zu „$chosenQuery“ gefunden (bekannte und abgelehnte werden übersprungen).") +
                (if (failures > 0) " $failures Quelle(n) nicht erreichbar." else "")
        }
    }

    val sendPlaylist = remember(catalog) {
        catalog.filter { it.workflowArea == WorkflowArea.SEND_LIST && RightsGate.canPlay(it) }
    }

    val keepWindowAwake = (cleanFeedFullscreen || selectedTab == 2) && sendPlaylist.isNotEmpty()
    DisposableEffect(context, keepWindowAwake) {
        val window = context.findActivity()?.window
        if (keepWindowAwake) {
            window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else {
            window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
        onDispose {
            window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    fun nextBroadcastIndex(currentIdx: Int): Int {
        if (sendPlaylist.size <= 1) return 0
        return if (shuffleEnabled) {
            (sendPlaylist.indices - currentIdx).random()
        } else {
            (currentIdx + 1) % sendPlaylist.size
        }
    }

    fun itemTopicLabel(item: MediaItem): String =
        item.genre.ifBlank { VideoTypeOption.fromWire(item.videoType).label }

    fun saveCheckpointSample(item: MediaItem, positionMs: Long, isPlaying: Boolean) {
        val streamUrl = RightsGate.resolvePlayableStreamUrl(item) ?: return
        dataStore.savePlaybackCheckpoint(
            PlaybackCheckpoint(
                itemId = item.id,
                streamUrl = streamUrl,
                positionMs = positionMs,
                savedAtEpochMs = System.currentTimeMillis(),
                wasPlaying = isPlaying
            )
        )
    }

    fun formatAttributionLine(item: MediaItem): String {
        val creator = item.rightsHolder.ifBlank { "Urheber siehe Quelle" }
        val license = item.licenseName.ifBlank { "Manuell geprüft" }
        return "Quelle: ${item.source} · Urheber: $creator · Lizenz: $license"
    }

    fun triggerTransitionToIndex(currentIdx: Int, targetIdx: Int) {
        if (sendPlaylist.isEmpty()) return
        val fromItem = sendPlaylist.getOrNull(currentIdx)
        val toItem = sendPlaylist.getOrNull(targetIdx)
        if (bumperEnabled && fromItem != null && toItem != null && fromItem.id != toItem.id) {
            activeBumperTopics = itemTopicLabel(fromItem) to itemTopicLabel(toItem)
        }
        initialResumePositionMs = 0L
        broadcastIndex = targetIdx
    }

    // Vollbild-Clean-Feed für Cast / HDMI / OBS-Screen-Capture auf Twitch & Kick (nur freigegebene Sendeliste)
    if (cleanFeedFullscreen && sendPlaylist.isNotEmpty()) {
        val safeIdx = broadcastIndex.coerceIn(0, sendPlaylist.lastIndex)
        val item = sendPlaylist[safeIdx]
        val nextIdx = if (sendPlaylist.size > 1) nextBroadcastIndex(safeIdx) else null
        val nextItem = nextIdx?.let { sendPlaylist.getOrNull(it) }
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black)
        ) {
            VideoPlayerBox(
                streamUrl = RightsGate.resolvePlayableStreamUrl(item),
                nextStreamUrl = nextItem?.let { RightsGate.resolvePlayableStreamUrl(it) },
                streamTitle = item.title,
                initialPositionMs = initialResumePositionMs,
                autoPlay = true,
                cleanFeedMode = true,
                enableBackgroundService = true,
                networkMonitor = networkMonitor,
                diagnosticsLogger = diagnosticsLogger,
                modifier = Modifier.align(Alignment.Center),
                onPositionSample = { posMs, playing -> saveCheckpointSample(item, posMs, playing) },
                onPlaybackEnded = {
                    triggerTransitionToIndex(safeIdx, nextBroadcastIndex(safeIdx))
                },
                onPlaybackFailed = { reason ->
                    diagnosticsLogger.log("CLEAN_FEED_FAIL", item.title, reason)
                    if (sendPlaylist.size > 1) {
                        statusMessage = "Clean-Feed überspringt „${item.title}“: $reason"
                        triggerTransitionToIndex(safeIdx, nextBroadcastIndex(safeIdx))
                    } else {
                        statusMessage = "Clean-Feed pausiert bei „${item.title}“: $reason"
                    }
                }
            )

            activeBumperTopics?.let { (oldTopic, newTopic) ->
                BubbleBumperOverlay(
                    oldTopic = oldTopic,
                    newTopic = newTopic,
                    modifier = Modifier.fillMaxSize()
                )
            }

            if (showLowerThirdOverlay && RightsGate.canPlay(item)) {
                Column(
                    modifier = Modifier
                        .align(Alignment.BottomStart)
                        .background(Color(0xB30B0F17))
                        .padding(horizontal = 16.dp, vertical = 10.dp)
                ) {
                    Text(item.title, color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                    Text(
                        text = formatAttributionLine(item),
                        color = NtWarn,
                        fontSize = 12.sp
                    )
                }
            }

            IconButton(
                onClick = { cleanFeedFullscreen = false },
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(12.dp)
            ) {
                Icon(Icons.Default.Close, contentDescription = "Clean-Feed schließen", tint = Color.White)
            }
        }
        return
    }

    NightTheme {
        val liveStatus by com.quoterbackflip.nighttv.live.LiveStreamEngine.status.collectAsState()
        val reviewCount = catalog.count {
            it.workflowArea == WorkflowArea.REVIEW || it.workflowArea == WorkflowArea.LIBRARY
        }
        // Meldungen verschwinden nach 8 s von selbst (bleiben aber bis dahin wie bisher sichtbar).
        LaunchedEffect(statusMessage) {
            if (statusMessage.isNotBlank()) { delay(8_000); statusMessage = "" }
        }
        val tabTitles = listOf("Suchen & Prüfen", "Suchen & Prüfen", "Sendeliste", "Manager", "Live", "Einstellungen")
        Scaffold(
            containerColor = NtInk,
            topBar = {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(NtBgElevated)
                        .statusBarsPadding()
                        .padding(horizontal = 16.dp, vertical = 12.dp)
                ) {
                    // Wortmarke
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier.size(38.dp).clip(RoundedCornerShape(12.dp)).background(NtAccent)
                    ) { Icon(Icons.Default.LiveTv, contentDescription = null, tint = NtInk, modifier = Modifier.size(22.dp)) }
                    Spacer(Modifier.width(12.dp))
                    Column(Modifier.weight(1f)) {
                        Text("NIGHT·TV", fontFamily = NtDisplay, fontWeight = FontWeight.Bold, fontSize = 19.sp, letterSpacing = 1.sp, color = NtText)
                        Text(tabTitles.getOrElse(selectedTab) { "" }, fontSize = 12.sp, color = NtMuted, maxLines = 1)
                    }
                    when {
                        liveStatus.isActive -> NtPill("LIVE", NtLive)
                        isOnline -> NtPill("ONLINE", NtSuccess)
                        else -> NtPill("OFFLINE", NtDangerText)
                    }
                    Spacer(Modifier.width(4.dp))
                    // Einstellungen (Stream, Chat, Titel, Nachtmodus, Quellen) – kein eigener Tab mehr
                    IconButton(onClick = {
                        if (selectedTab == 5) selectedTab = tabBeforeSettings
                        else { tabBeforeSettings = selectedTab; selectedTab = 5 }
                    }) {
                        Icon(
                            if (selectedTab == 5) Icons.Default.Close else Icons.Default.Settings,
                            contentDescription = if (selectedTab == 5) "Einstellungen schließen" else "Einstellungen",
                            tint = if (selectedTab == 5) NtAccent else NtText2
                        )
                    }
                }
            },
            bottomBar = {
                NavigationBar(containerColor = NtBgElevated, tonalElevation = 0.dp) {
                    val itemColors = NavigationBarItemDefaults.colors(
                        selectedIconColor = NtInk,
                        selectedTextColor = NtAccent,
                        indicatorColor = NtAccent,
                        unselectedIconColor = NtMuted,
                        unselectedTextColor = NtMuted
                    )
                    @Composable
                    fun navIcon(icon: androidx.compose.ui.graphics.vector.ImageVector, badge: Int, live: Boolean = false) {
                        BadgedBox(badge = {
                            when {
                                live -> Badge(containerColor = NtLive) { }
                                badge > 0 -> Badge(containerColor = NtWarn, contentColor = NtInk) { Text(if (badge > 99) "99+" else badge.toString(), fontSize = 10.sp) }
                            }
                        }) { Icon(icon, contentDescription = null) }
                    }
                    NavigationBarItem(
                        selected = selectedTab == 0 || selectedTab == 1, onClick = { selectedTab = 1 }, colors = itemColors,
                        icon = { navIcon(Icons.Default.VerifiedUser, reviewCount) },
                        label = { Text("Prüfen", maxLines = 1, fontSize = 11.sp) }
                    )
                    NavigationBarItem(
                        selected = selectedTab == 2, onClick = { selectedTab = 2 }, colors = itemColors,
                        icon = { navIcon(Icons.Default.VideoLibrary, 0) },
                        label = { Text("Sendeliste", maxLines = 1, fontSize = 11.sp) }
                    )
                    NavigationBarItem(
                        selected = selectedTab == 3, onClick = { selectedTab = 3 }, colors = itemColors,
                        icon = { navIcon(Icons.Default.Dashboard, 0) },
                        label = { Text("Manager", maxLines = 1, fontSize = 11.sp) }
                    )
                    NavigationBarItem(
                        selected = selectedTab == 4, onClick = { selectedTab = 4 }, colors = itemColors,
                        icon = { navIcon(Icons.Default.LiveTv, 0, live = liveStatus.isActive) },
                        label = { Text("Live", maxLines = 1, fontSize = 11.sp) }
                    )
                }
            }
        ) { innerPadding ->
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .background(NtInk)
                    .padding(innerPadding)
                    .padding(horizontal = 14.dp, vertical = 10.dp)
            ) {
                AnimatedVisibility(visible = statusMessage.isNotBlank()) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(bottom = 10.dp)
                            .clip(RoundedCornerShape(14.dp))
                            .background(NtSurfaceHi)
                            .border(1.dp, NtStroke, RoundedCornerShape(14.dp))
                            .padding(start = 14.dp, end = 4.dp, top = 6.dp, bottom = 6.dp)
                    ) {
                        Box(Modifier.size(8.dp).clip(CircleShape).background(NtAccent))
                        Spacer(Modifier.width(10.dp))
                        Text(statusMessage, color = NtText2, fontSize = 13.sp, modifier = Modifier.weight(1f))
                        IconButton(onClick = { statusMessage = "" }, modifier = Modifier.size(32.dp)) {
                            Icon(Icons.Default.Close, contentDescription = "Meldung schließen", tint = NtMuted, modifier = Modifier.size(16.dp))
                        }
                    }
                }

                when (selectedTab) {
                    0, 1 -> if (quickReview) QuickReviewScreen(
                        queue = catalog.filter { it.workflowArea == WorkflowArea.REVIEW && it.status != ApprovalStatus.APPROVED },
                        onApprove = { item, topic, kick, twitch ->
                            val approvedItem = com.quoterbackflip.nighttv.data.ApprovalRules.quickApprove(
                                item.copy(genre = com.quoterbackflip.nighttv.live.ProgramPlanner.normalizeTopic(topic)), kick, twitch, Instant.now().toString()
                            )
                            val reason = RightsGate.blockReason(approvedItem)
                            if (reason == null) {
                                persistCatalog(catalog.map { if (it.id == item.id) approvedItem else it })
                                statusMessage = "Freigegeben und in der Sendeliste: ${item.title}"
                            } else {
                                statusMessage = "„${item.title}“: $reason – bitte ablehnen."
                            }
                            reason
                        },
                        onReject = { item ->
                            persistRejected(rejectedKeys + item.externalKey)
                            persistCatalog(catalog.filterNot { it.id == item.id })
                        },
                        onClose = { quickReview = false }
                    ) else ReviewMobileTab(
                        onStartQuickReview = { quickReview = true },
                        items = catalog.filter {
                            it.workflowArea == WorkflowArea.REVIEW || it.workflowArea == WorkflowArea.LIBRARY
                        },
                        allCatalog = catalog,
                        filter = reviewFilter,
                        onFilterChange = { reviewFilter = it },
                        searchText = reviewSearch,
                        onSearchChange = { reviewSearch = it },
                        expandedId = expandedReviewId,
                        onToggleExpand = { id -> expandedReviewId = if (expandedReviewId == id) null else id },
                        onFocusItem = { id -> expandedReviewId = id },
                        activePreviewId = activePreviewId,
                        onTogglePreview = { id -> activePreviewId = if (activePreviewId == id) null else id },
                        onSaveApproval = { approvedItem ->
                            // Zuschauerwunsch: nach vollständiger Freigabe automatisch in die Sendeliste – läuft dann als Nächstes.
                            val asSend = approvedItem.copy(workflowArea = WorkflowArea.SEND_LIST)
                            val updated = if (approvedItem.wishBy.isNotBlank() && approvedItem.status == ApprovalStatus.APPROVED && RightsGate.canPlay(asSend)) asSend else approvedItem
                            persistCatalog(catalog.map { if (it.id == updated.id) updated else it })
                            statusMessage = if (updated.status == ApprovalStatus.APPROVED) {
                                "Prüfung freigegeben: ${updated.title}. Jetzt optional zur Sendeliste hinzufügen."
                            } else {
                                "Prüfung gespeichert — fehlende Haken halten den Eintrag gesperrt."
                            }
                        },
                        onAddToSendList = { item ->
                            val candidate = item.copy(workflowArea = WorkflowArea.SEND_LIST)
                            if (RightsGate.canPlay(candidate)) {
                                persistCatalog(catalog.map { if (it.id == item.id) candidate else it })
                                statusMessage = "In Sendeliste aufgenommen: ${item.title}"
                            } else {
                                statusMessage = "Sendeliste blockiert: Rechte-/Inhaltsprüfung nicht vollständig."
                            }
                        },
                        onSetTopic = { item, topic ->
                            persistCatalog(catalog.map { if (it.id == item.id) it.copy(genre = com.quoterbackflip.nighttv.live.ProgramPlanner.normalizeTopic(topic)) else it })
                            statusMessage = "Thema gesetzt: ${com.quoterbackflip.nighttv.live.ProgramPlanner.normalizeTopic(topic)}"
                        },
                        onDelete = { item ->
                            persistRejected(rejectedKeys + item.externalKey)
                            persistCatalog(catalog.filterNot { it.id == item.id })
                            statusMessage = "Abgelehnt & entfernt: ${item.title}"
                        },
                        header = {
                            NtCollapsible(
                                key = "search_panel",
                                title = "Neue Videos suchen",
                                icon = Icons.Default.Search,
                                summary = if (searchJob != null) "Suche läuft … ($searchProgress/$searchTotal)" else "Treffer landen direkt hier unten zum Prüfen",
                                initiallyOpen = true
                            ) {
                                SearchPanel(
                                    searchQuery = searchQuery,
                                    onQueryChange = { searchQuery = it },
                                    isSearching = searchJob != null,
                                    progress = searchProgress,
                                    total = searchTotal,
                                    activeProviders = activeProviders,
                                    onToggleProvider = { p ->
                                        if (p in activeProviders && activeProviders.size > 1) activeProviders.remove(p)
                                        else if (p !in activeProviders) activeProviders.add(p)
                                    },
                                    onSelectCcOnlyProviders = {
                                        activeProviders.clear()
                                        activeProviders.addAll(ProviderId.entries.filter { it.isCcRestreamFocused })
                                        statusMessage = "Nur CC-/PD-fokussierte Quellen aktiviert (ohne NC)."
                                    },
                                    onSelectAllProviders = {
                                        activeProviders.clear()
                                        activeProviders.addAll(ProviderId.entries)
                                        statusMessage = "Alle aktiven Quellen ausgewählt."
                                    },
                                    licenseFilter = licenseFilter,
                                    onSelectLicenseFilter = { licenseFilter = it; licensePrefs.edit().putString("licenseFilter", it.name).apply() },
                                    onSearch = { runSearch(surprise = false) },
                                    onSurprise = { runSearch(surprise = true) },
                                    onCancelSearch = { cancelSearch() },
                                    outcomes = sourceOutcomes,
                                    autoRefill = autoRefill,
                                    autoRefillInfo = autoRefillInfo,
                                    onToggleAutoRefill = { autoRefill = it }
                                )
                            }
                        }
                    )

                    2 -> SendListManagerTab(
                        playlist = sendPlaylist,
                        currentId = liveStatus.currentId,
                        onRemove = { item ->
                            persistCatalog(
                                catalog.map {
                                    if (it.id == item.id) it.copy(workflowArea = WorkflowArea.LIBRARY) else it
                                }
                            )
                            statusMessage = "Aus der Sendeliste genommen: ${item.title}"
                        }
                    )

                    4 -> LiveMobileTab(
                        approvedCount = sendPlaylist.size,
                        shuffleEnabled = shuffleEnabled,
                        showLowerThird = showLowerThirdOverlay,
                        bumperEnabled = bumperEnabled,
                        onShuffleChange = { shuffleEnabled = it; shufflePrefs.edit().putBoolean("shuffle", it).apply() },
                        onLowerThirdChange = { showLowerThirdOverlay = it },
                        onBumperChange = { bumperEnabled = it }
                    )

                    3 -> LiveMobileTab(
                        mode = LiveTabMode.MANAGER,
                        approvedCount = sendPlaylist.size,
                        shuffleEnabled = shuffleEnabled,
                        showLowerThird = showLowerThirdOverlay,
                        bumperEnabled = bumperEnabled,
                        managerExtra = {
                            ShortsPanel(shortsStore, shortsVersion, onChanged = { shortsVersion++ })
                            RestListPanel(
                                items = catalog.filter { it.workflowArea == WorkflowArea.ARCHIVE },
                                onRestore = { item ->
                                    viewerStore.resetVotes(item.id)
                                    persistCatalog(catalog.map { if (it.id == item.id) it.copy(workflowArea = WorkflowArea.SEND_LIST) else it })
                                    statusMessage = "Zurück in der Sendeliste: ${item.title}"
                                },
                                onDelete = { item ->
                                    persistRejected(rejectedKeys + item.externalKey)
                                    persistCatalog(catalog.filterNot { it.id == item.id })
                                    statusMessage = "Endgültig gelöscht: ${item.title}"
                                }
                            )
                        }
                    )

                    else -> Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            FilterChip(selected = settingsPage == 0, onClick = { settingsPage = 0 }, label = { Text("Stream & Chat", maxLines = 1) })
                            FilterChip(selected = settingsPage == 1, onClick = { settingsPage = 1 }, label = { Text("Quellen & Diagnose", maxLines = 1) })
                        }
                        if (settingsPage == 0) LiveMobileTab(
                            mode = LiveTabMode.SETTINGS,
                            approvedCount = sendPlaylist.size,
                            shuffleEnabled = shuffleEnabled,
                            showLowerThird = showLowerThirdOverlay,
                            bumperEnabled = bumperEnabled
                        ) else SourcesStatusMobileTab(
                        isOnline = isOnline,
                        onRecheckNetwork = {
                            isOnline = networkMonitor.isOnline()
                            statusMessage = if (isOnline) "Internetverbindung aktiv." else "Offline erkannt."
                        },
                        storagePath = dataStore.storagePathDescription,
                        catalog = catalog,
                        rejectedCount = rejectedKeys.size,
                        diagnosticsLogger = diagnosticsLogger,
                        onExportLogs = {
                            val shareIntent = diagnosticsLogger.createShareIntent()
                            if (shareIntent != null) {
                                context.startActivity(Intent.createChooser(shareIntent, "Ereignislog exportieren"))
                            } else {
                                statusMessage = "Ereignislog konnte nicht exportiert werden."
                            }
                        },
                        onClearRejected = {
                            persistRejected(emptySet())
                            statusMessage = "Liste ausgeschlossener Treffer zurückgesetzt."
                        }
                    )
                    }
                }
            }
        }
    }
}

/**
 * Suche oben im Tab „Prüfen“ (früher eigener Tab): Treffer landen direkt als gesperrte Prüfkandidaten
 * in der Liste darunter – kein Rüberschicken mehr.
 */
@Composable
private fun SearchPanel(
    searchQuery: String,
    onQueryChange: (String) -> Unit,
    isSearching: Boolean,
    progress: Int,
    total: Int,
    activeProviders: List<ProviderId>,
    onToggleProvider: (ProviderId) -> Unit,
    onSelectCcOnlyProviders: () -> Unit,
    onSelectAllProviders: () -> Unit,
    licenseFilter: LicenseSignalFilter,
    onSelectLicenseFilter: (LicenseSignalFilter) -> Unit,
    onSearch: () -> Unit,
    onSurprise: () -> Unit,
    onCancelSearch: () -> Unit,
    outcomes: List<SourceFetchOutcome>,
    autoRefill: Boolean,
    autoRefillInfo: String,
    onToggleAutoRefill: (Boolean) -> Unit
) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        run {
            Card(modifier = Modifier.fillMaxWidth()) {
                Column(Modifier.padding(12.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text("Vorrat automatisch auffüllen", fontWeight = FontWeight.SemiBold)
                            Text(
                                "Sucht alle ${AUTO_REFILL_INTERVAL_MS / 60_000} Min. ein Zufallsthema über die gewählten Quellen und legt neue Treffer als Prüfkandidaten ab (bis $AUTO_REFILL_TARGET). Ist im Live-Tab die Auto-Freigabe (nur Kick) an, gehen sichere Treffer von selbst in die Sendeliste – sonst gibst du frei.",
                                style = MaterialTheme.typography.bodySmall
                            )
                        }
                        Switch(checked = autoRefill, onCheckedChange = onToggleAutoRefill)
                    }
                    if (autoRefillInfo.isNotBlank()) {
                        Spacer(Modifier.height(6.dp))
                        Text(autoRefillInfo, style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
            Spacer(Modifier.height(8.dp))
        }
        run {
            OutlinedTextField(
                value = searchQuery,
                onValueChange = onQueryChange,
                label = { Text("Thema oder Stichwort (optional)") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            Spacer(Modifier.height(8.dp))

            Row(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                Button(
                    onClick = onSurprise,
                    enabled = !isSearching,
                    colors = ButtonDefaults.buttonColors(containerColor = NtAccent),
                    modifier = Modifier
                        .weight(1f)
                        .heightIn(min = 48.dp)
                ) {
                    Text("Überrasch mich!", fontWeight = FontWeight.SemiBold, maxLines = 1)
                }
                if (isSearching) {
                    OutlinedButton(
                        onClick = onCancelSearch,
                        modifier = Modifier.heightIn(min = 48.dp)
                    ) {
                        Text("Stopp", maxLines = 1)
                    }
                } else {
                    OutlinedButton(
                        onClick = onSearch,
                        modifier = Modifier.heightIn(min = 48.dp)
                    ) {
                        Text("Suchen", maxLines = 1)
                    }
                }
            }

            if (isSearching && total > 0) {
                Spacer(Modifier.height(8.dp))
                LinearProgressIndicator(
                    progress = { progress.toFloat() / total.toFloat() },
                    modifier = Modifier.fillMaxWidth()
                )
                Text(
                    text = "Prüfe Quelle $progress von $total…",
                    fontSize = 11.sp,
                    color = NtMuted,
                    modifier = Modifier.padding(top = 4.dp)
                )
            }

            Spacer(Modifier.height(8.dp))
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier.fillMaxWidth()
            ) {
                Text("Aktive Quellen", fontSize = 11.sp, color = NtMuted)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    FilterChip(
                        selected = activeProviders.isNotEmpty() && activeProviders.all { it.isCcRestreamFocused },
                        onClick = onSelectCcOnlyProviders,
                        label = { Text("Nur CC/PD", fontSize = 11.sp, maxLines = 1) }
                    )
                    FilterChip(
                        selected = activeProviders.size == ProviderId.entries.size,
                        onClick = onSelectAllProviders,
                        label = { Text("Alle", fontSize = 11.sp, maxLines = 1) }
                    )
                }
            }
            LazyRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                items(ProviderId.entries) { p ->
                    FilterChip(
                        selected = p in activeProviders,
                        onClick = { onToggleProvider(p) },
                        label = { Text(p.shortName, maxLines = 1) }
                    )
                }
            }

            Spacer(Modifier.height(4.dp))
            Text("Lizenz-Filter", fontSize = 11.sp, color = NtMuted)
            LazyRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                items(LicenseSignalFilter.entries) { filter ->
                    FilterChip(
                        selected = licenseFilter == filter,
                        onClick = { onSelectLicenseFilter(filter) },
                        label = { Text(filter.label, maxLines = 1) }
                    )
                }
            }
            Text(
                when (licenseFilter) {
                    LicenseSignalFilter.ALLOWED -> "Public Domain, CC0, US-Behörden, CC BY und CC BY-SA. Ist beim Senden „Nur gemeinfreie Videos“ an, werden CC-BY-Videos dort übersprungen."
                    LicenseSignalFilter.PUBLIC_DOMAIN_ONLY -> "Public Domain, CC0 und US-Behörden (NASA, FedFlix)."
                    LicenseSignalFilter.ALLOW_DERIVATIVES_ONLY -> "Lizenz kann unklar sein – vor der Freigabe selbst prüfen."
                    LicenseSignalFilter.ALL -> "Auch Videos ohne klare Lizenz – vor der Freigabe selbst prüfen."
                },
                fontSize = 11.sp,
                color = NtMuted
            )
        }

        val failedOutcomes = outcomes.filter { !it.ok }
        if (failedOutcomes.isNotEmpty()) {
            run {
                Card(
                    colors = CardDefaults.cardColors(containerColor = NtWarnSurface),
                    border = BorderStroke(1.dp, NtAccent)
                ) {
                    Column(Modifier.padding(12.dp)) {
                        Text("Nicht erreichbare Quellen", fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                        failedOutcomes.forEach {
                            Text("• ${it.message}", fontSize = 12.sp, color = NtWarnSoft)
                        }
                    }
                }
            }
        }

    }
}

@Composable
private fun ReviewMobileTab(
    onStartQuickReview: () -> Unit,
    items: List<MediaItem>,
    allCatalog: List<MediaItem>,
    filter: ReviewFilter,
    onFilterChange: (ReviewFilter) -> Unit,
    searchText: String,
    onSearchChange: (String) -> Unit,
    expandedId: String?,
    onToggleExpand: (String) -> Unit,
    onFocusItem: (String) -> Unit,
    activePreviewId: String?,
    onTogglePreview: (String) -> Unit,
    onSaveApproval: (MediaItem) -> Unit,
    onSetTopic: (MediaItem, String) -> Unit,
    onAddToSendList: (MediaItem) -> Unit,
    onDelete: (MediaItem) -> Unit,
    header: @Composable () -> Unit = {}
) {
    val filtered = remember(items, filter, searchText) {
        items.filter { item ->
            val matchesFilter = when (filter) {
                ReviewFilter.ALL -> true
                ReviewFilter.CANDIDATES -> item.status != ApprovalStatus.APPROVED
                ReviewFilter.APPROVED -> item.status == ApprovalStatus.APPROVED
            }
            val matchesSearch = searchText.isBlank() ||
                item.title.contains(searchText, ignoreCase = true) ||
                item.source.contains(searchText, ignoreCase = true)
            matchesFilter && matchesSearch
        }
    }

    LazyColumn(
        verticalArrangement = Arrangement.spacedBy(10.dp),
        contentPadding = PaddingValues(bottom = 16.dp)
    ) {
        item { header() }
        item {
            OutlinedTextField(
                value = searchText,
                onValueChange = onSearchChange,
                label = { Text("Kandidaten filtern") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            Spacer(Modifier.height(6.dp))
            Text(
                text = "Wischen: rechts = Nächster · links = Ablehnen (Freigabe nur über Bestätigung).",
                fontSize = 11.sp,
                color = NtMuted
            )
            Spacer(Modifier.height(4.dp))
            val waiting = items.count { it.status != ApprovalStatus.APPROVED }
            Button(
                onClick = onStartQuickReview,
                enabled = waiting > 0,
                colors = ButtonDefaults.buttonColors(containerColor = NtAccent, contentColor = NtInk),
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)
            ) { Text("Schnellprüfung starten ($waiting)", fontWeight = FontWeight.Bold) }
            Spacer(Modifier.height(4.dp))
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(ReviewFilter.entries) { f ->
                    FilterChip(
                        selected = filter == f,
                        onClick = { onFilterChange(f) },
                        label = { Text(f.label, maxLines = 1) }
                    )
                }
            }
        }

        if (filtered.isEmpty()) {
            item {
                Text(
                    text = "Keine passenden Prüfkandidaten. Übernimm Videos aus „Suche“.",
                    color = NtMuted,
                    fontSize = 14.sp,
                    modifier = Modifier.padding(top = 12.dp)
                )
            }
        }

        items(filtered, key = { it.id }) { item ->
            val isExpanded = expandedId == item.id
            var safeReviewed by remember(item.id) {
                mutableStateOf(item.contentReview.outcome == "safe" && item.contentReview.fullVideoAndAudioReviewed)
            }
            var twitchOk by remember(item.id) { mutableStateOf(item.rightsReview.twitch) }
            var kickOk by remember(item.id) { mutableStateOf(item.rightsReview.kick) }
            var creatorMusicOk by remember(item.id) { mutableStateOf(item.rightsReview.creatorAndEmbeddedRightsChecked) }
            var ndChecked by remember(item.id) { mutableStateOf(item.rightsReview.noDerivativesTermsChecked) }
            var filmRightsOk by remember(item.id) { mutableStateOf(item.rightsReview.filmRightsChecked) }
            var musicRightsOk by remember(item.id) { mutableStateOf(item.rightsReview.musicAndMasterRightsChecked) }
            var visualRightsOk by remember(item.id) { mutableStateOf(item.rightsReview.visualRightsChecked) }
            var shortException by remember(item.id) { mutableStateOf(item.shortDurationException) }
            var selectedVideoType by remember(item.id) { mutableStateOf(VideoTypeOption.fromWire(item.videoType)) }
            var selectedStreamUrl by remember(item.id) {
                mutableStateOf(RightsGate.resolvePlayableStreamUrl(item) ?: "")
            }
            var evidenceUrl by remember(item.id) { mutableStateOf(item.rightsEvidenceUrl) }
            var rightsHolder by remember(item.id) { mutableStateOf(item.rightsHolder) }
            var previewSeekRequestMs by remember(item.id) { mutableStateOf<Long?>(null) }
            var swipeAccumulator by remember(item.id) { mutableFloatStateOf(0f) }

            val templateMatch = remember(allCatalog, item.id, item.provider) {
                allCatalog.firstOrNull { other ->
                    other.id != item.id &&
                        other.provider == item.provider &&
                        (other.rightsEvidenceUrl.isNotBlank() || other.rightsHolder.isNotBlank())
                }
            }

            Card(
                colors = CardDefaults.cardColors(containerColor = NtSurface),
                border = BorderStroke(
                    1.dp,
                    if (item.status == ApprovalStatus.APPROVED) Color(0x5510B981) else NtStroke
                ),
                modifier = Modifier
                    .fillMaxWidth()
                    .pointerInput(item.id, filtered) {
                        detectHorizontalDragGestures(
                            onDragStart = { swipeAccumulator = 0f },
                            onHorizontalDrag = { _, dragAmount ->
                                swipeAccumulator += dragAmount
                            },
                            onDragEnd = {
                                if (swipeAccumulator >= 120f) {
                                    val idx = filtered.indexOfFirst { it.id == item.id }
                                    val next = if (idx >= 0 && filtered.size > 1) filtered[(idx + 1) % filtered.size] else null
                                    if (next != null) {
                                        onFocusItem(next.id)
                                    }
                                } else if (swipeAccumulator <= -120f) {
                                    onDelete(item)
                                }
                                swipeAccumulator = 0f
                            },
                            onDragCancel = { swipeAccumulator = 0f }
                        )
                    }
            ) {
                Column(Modifier.padding(14.dp)) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { onToggleExpand(item.id) }
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(item.title, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                            if (item.wishBy.isNotBlank()) {
                                Text("★ Zuschauerwunsch von ${item.wishBy} – nach Freigabe sofort in der Sendeliste", fontSize = 12.sp, color = NtAccent)
                            }
                            Text(
                                text = "Thema: ${com.quoterbackflip.nighttv.live.ProgramPlanner.normalizeTopic(item.genre)} · ${item.source} · ${item.durationSeconds / 60} Min. · " +
                                    if (item.status == ApprovalStatus.APPROVED) "Freigegeben" else "Gesperrt",
                                fontSize = 12.sp,
                                color = if (item.status == ApprovalStatus.APPROVED) NtSuccess else NtWarn
                            )
                        }
                        if (item.status == ApprovalStatus.APPROVED) {
                            Icon(Icons.Default.CheckCircle, contentDescription = "Freigegeben", tint = NtSuccess)
                        }
                    }

                    if (!isExpanded) {
                        Spacer(Modifier.height(8.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedButton(
                                onClick = { onToggleExpand(item.id) },
                                modifier = Modifier.heightIn(min = 44.dp)
                            ) {
                                Text("Prüfung öffnen", maxLines = 1)
                            }
                            if (item.status == ApprovalStatus.APPROVED) {
                                Button(
                                    onClick = { onAddToSendList(item) },
                                    colors = ButtonDefaults.buttonColors(containerColor = NtSuccess),
                                    modifier = Modifier.heightIn(min = 44.dp)
                                ) {
                                    Text("Zur Sendeliste", maxLines = 1)
                                }
                            }
                        }
                    } else {
                        var topicInput by remember(item.id) { mutableStateOf(item.genre) }
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 6.dp)) {
                            OutlinedTextField(
                                value = topicInput,
                                onValueChange = { topicInput = it.take(40) },
                                label = { Text("Thema") },
                                singleLine = true,
                                modifier = Modifier.weight(1f)
                            )
                            OutlinedButton(onClick = { onSetTopic(item, topicInput) }, modifier = Modifier.heightIn(min = 44.dp)) { Text("Setzen", maxLines = 1) }
                        }
                        if (item.safeStreamNote.isNotBlank()) {
                            Text(
                                text = item.safeStreamNote,
                                fontSize = 12.sp,
                                color = NtWarnSoft,
                                modifier = Modifier.padding(top = 6.dp)
                            )
                        }

                        Spacer(Modifier.height(8.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedButton(
                                onClick = { onTogglePreview(item.id) },
                                modifier = Modifier.heightIn(min = 44.dp)
                            ) {
                                Text(if (activePreviewId == item.id) "Vorschau schließen" else "Videovorschau laden")
                            }
                            OutlinedButton(
                                onClick = {
                                    val idx = filtered.indexOfFirst { it.id == item.id }
                                    val next = if (idx >= 0 && filtered.size > 1) filtered[(idx + 1) % filtered.size] else null
                                    if (next != null) onFocusItem(next.id) else onToggleExpand(item.id)
                                },
                                modifier = Modifier.heightIn(min = 44.dp)
                            ) {
                                Text("Weiter", maxLines = 1)
                            }
                        }

                        if (activePreviewId == item.id) {
                            Spacer(Modifier.height(8.dp))
                            if (item.directSources.size > 1) {
                                Text("Streamqualität (<= 5 Mbit/s)", fontSize = 11.sp, color = NtMuted)
                                LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    items(item.directSources) { src ->
                                        FilterChip(
                                            selected = selectedStreamUrl == src.url,
                                            onClick = { selectedStreamUrl = src.url },
                                            label = { Text("${src.label} (${src.bitrate / 1000} kbps)", maxLines = 1) }
                                        )
                                    }
                                }
                                Spacer(Modifier.height(6.dp))
                            }
                            val durationMs = (item.durationSeconds.coerceAtLeast(60L) * 1000L)
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                modifier = Modifier.fillMaxWidth().padding(bottom = 6.dp)
                            ) {
                                OutlinedButton(
                                    onClick = { previewSeekRequestMs = (durationMs * 5L) / 100L },
                                    modifier = Modifier.weight(1f).heightIn(min = 40.dp)
                                ) {
                                    Text("Anfang", fontSize = 11.sp, maxLines = 1)
                                }
                                OutlinedButton(
                                    onClick = { previewSeekRequestMs = durationMs / 2L },
                                    modifier = Modifier.weight(1f).heightIn(min = 40.dp)
                                ) {
                                    Text("Mitte", fontSize = 11.sp, maxLines = 1)
                                }
                                OutlinedButton(
                                    onClick = { previewSeekRequestMs = (durationMs * 90L) / 100L },
                                    modifier = Modifier.weight(1f).heightIn(min = 40.dp)
                                ) {
                                    Text("Ende", fontSize = 11.sp, maxLines = 1)
                                }
                            }
                            VideoPlayerBox(
                                streamUrl = selectedStreamUrl.ifBlank { RightsGate.resolvePlayableStreamUrl(item) },
                                seekRequestMs = previewSeekRequestMs
                            )
                        }

                        HorizontalDivider(modifier = Modifier.padding(vertical = 10.dp), color = NtStroke)

                        if (templateMatch != null) {
                            OutlinedButton(
                                onClick = {
                                    // Vorlage füllt ausschließlich Textfelder vor – Bestätigungshaken bleiben unberührt
                                    if (rightsHolder.isBlank() && templateMatch.rightsHolder.isNotBlank()) {
                                        rightsHolder = templateMatch.rightsHolder
                                    }
                                    if (evidenceUrl.isBlank() && templateMatch.rightsEvidenceUrl.isNotBlank()) {
                                        evidenceUrl = templateMatch.rightsEvidenceUrl
                                    }
                                },
                                modifier = Modifier.fillMaxWidth().padding(bottom = 8.dp)
                            ) {
                                Text("Rechte-Vorlage von „${templateMatch.source}“ vorbefüllen (ohne Haken)", fontSize = 12.sp)
                            }
                        }

                        Text("Videoart", fontSize = 11.sp, color = NtMuted)
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            items(VideoTypeOption.entries) { vt ->
                                FilterChip(
                                    selected = selectedVideoType == vt,
                                    onClick = { selectedVideoType = vt },
                                    label = { Text(vt.label, maxLines = 1) }
                                )
                            }
                        }

                        CheckLine("Vollständiges Video & Audio geprüft (Safe-Stream)", safeReviewed) { safeReviewed = it }
                        CheckLine("Kommerzielle Ausstrahlung auf Twitch erlaubt", twitchOk) { twitchOk = it }
                        CheckLine("Kommerzielle Ausstrahlung auf Kick erlaubt", kickOk) { kickOk = it }
                        CheckLine("Urheber-, Musik- & Drittmaterialrechte geprüft", creatorMusicOk) { creatorMusicOk = it }

                        if (selectedVideoType == VideoTypeOption.FILM) {
                            CheckLine("Film-/Vorführrechte ausdrücklich geklärt", filmRightsOk) { filmRightsOk = it }
                            CheckLine("Bild-/Szenenrechte ausdrücklich geklärt", visualRightsOk) { visualRightsOk = it }
                        } else if (selectedVideoType == VideoTypeOption.MUSIC_VIDEO) {
                            CheckLine("Musik-/Tonträgerrechte (Master & Publishing) geklärt", musicRightsOk) { musicRightsOk = it }
                            CheckLine("Bild-/Performance-Rechte geklärt", visualRightsOk) { visualRightsOk = it }
                        }

                        if (item.noDerivatives) {
                            CheckLine("ND-Bedingung: keine Bearbeitung im Stream", ndChecked) { ndChecked = it }
                        }
                        if (item.durationSeconds in 1 until (20 * 60)) {
                            CheckLine("Kurzvideo-Ausnahme (< 20 Min.) bestätigt", shortException) { shortException = it }
                        }

                        OutlinedTextField(
                            value = rightsHolder,
                            onValueChange = { rightsHolder = it },
                            label = { Text("Rechteinhaber (optional)") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth().padding(top = 6.dp)
                        )
                        OutlinedTextField(
                            value = evidenceUrl,
                            onValueChange = { evidenceUrl = it },
                            label = { Text("Rechte-/Lizenzlink HTTPS (optional)") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth().padding(top = 6.dp)
                        )

                        Spacer(Modifier.height(10.dp))
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Button(
                                onClick = {
                                    val now = Instant.now().toString()
                                    val mediaTypeOk = when (selectedVideoType) {
                                        VideoTypeOption.FILM -> filmRightsOk && visualRightsOk
                                        VideoTypeOption.MUSIC_VIDEO -> musicRightsOk && visualRightsOk
                                        else -> true
                                    }
                                    // Mindestens eine Plattform; gesendet wird später nur dorthin, wofür freigegeben ist.
                                    val allChecksPassed = safeReviewed && (twitchOk || kickOk) && creatorMusicOk &&
                                        mediaTypeOk &&
                                        (!item.noDerivatives || ndChecked) &&
                                        (item.durationSeconds >= 20 * 60 || shortException)
                                    val normalizedEvidence = RightsGate.normalizeHttps(evidenceUrl)
                                    val updated = item.copy(
                                        videoType = selectedVideoType.wireValue,
                                        selectedDirectSourceUrl = selectedStreamUrl,
                                        status = if (allChecksPassed) ApprovalStatus.APPROVED else ApprovalStatus.CANDIDATE,
                                        workflowArea = if (allChecksPassed) WorkflowArea.LIBRARY else WorkflowArea.REVIEW,
                                        redistribution = allChecksPassed,
                                        rightsHolder = rightsHolder.trim(),
                                        rightsEvidenceUrl = normalizedEvidence,
                                        shortDurationException = shortException,
                                        shortDurationExceptionReviewedAt = if (shortException) now else "",
                                        contentReview = ContentReview(
                                            outcome = if (safeReviewed) "safe" else "pending",
                                            fullVideoAndAudioReviewed = safeReviewed,
                                            reviewedAt = if (safeReviewed) now else ""
                                        ),
                                        rightsReview = RightsReview(
                                            twitch = twitchOk,
                                            kick = kickOk,
                                            creatorAndEmbeddedRightsChecked = creatorMusicOk,
                                            noDerivativesTermsChecked = ndChecked,
                                            filmRightsChecked = filmRightsOk,
                                            musicAndMasterRightsChecked = musicRightsOk,
                                            visualRightsChecked = visualRightsOk,
                                            userRightsAttested = allChecksPassed && normalizedEvidence.isEmpty(),
                                            evidenceProvided = normalizedEvidence.isNotEmpty(),
                                            reviewedAt = if (allChecksPassed) now else ""
                                        )
                                    )
                                    onSaveApproval(updated)
                                },
                                modifier = Modifier.weight(1f).heightIn(min = 48.dp)
                            ) {
                                Text("Speichern", maxLines = 1)
                            }

                            OutlinedButton(
                                onClick = { onDelete(item) },
                                modifier = Modifier.heightIn(min = 48.dp)
                            ) {
                                Text("Ablehnen", maxLines = 1)
                            }
                        }

                        if (item.status == ApprovalStatus.APPROVED) {
                            Spacer(Modifier.height(8.dp))
                            Button(
                                onClick = { onAddToSendList(item) },
                                colors = ButtonDefaults.buttonColors(containerColor = NtSuccess),
                                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)
                            ) {
                                Text("Zur Sendeliste hinzufügen", maxLines = 1)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun BroadcastMobileTab(
    playlist: List<MediaItem>,
    currentIndex: Int,
    initialPositionMs: Long,
    initialAutoPlay: Boolean,
    shuffleEnabled: Boolean,
    showLowerThirdOverlay: Boolean,
    bumperEnabled: Boolean,
    activeBumperTopics: Pair<String, String>?,
    networkMonitor: NetworkMonitor,
    diagnosticsLogger: DiagnosticsLogger,
    onPositionSample: (MediaItem, Long, Boolean) -> Unit,
    onToggleShuffle: () -> Unit,
    onToggleLowerThird: () -> Unit,
    onToggleBumper: () -> Unit,
    onEnterCleanFeed: () -> Unit,
    onSelectIndex: (Int) -> Unit,
    onPlaybackFailed: (MediaItem, String) -> Unit,
    onRemoveFromSendList: (MediaItem) -> Unit
) {
    var autoPlayOnNext by remember(initialAutoPlay) { mutableStateOf(initialAutoPlay) }
    var listMode by remember { mutableStateOf(false) }
    var topicFilter by remember { mutableStateOf<String?>(null) }
    var listSearch by remember { mutableStateOf("") }
    var listSort by remember { mutableStateOf("az") }

    Column(verticalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxSize()) {
        if (playlist.isEmpty()) {
            Card(
                colors = CardDefaults.cardColors(containerColor = NtSurface),
                border = BorderStroke(1.dp, NtStroke),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(Modifier.padding(16.dp)) {
                    Text("Sendeliste ist leer", fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = "Prüfe Videos im Tab „Prüfen“ manuell für Twitch & Kick und füge sie ausdrücklich zur Sendeliste hinzu.",
                        color = NtMuted,
                        fontSize = 13.sp
                    )
                }
            }
            return
        }

        val safeIndex = currentIndex.coerceIn(0, playlist.lastIndex)
        val activeItem = playlist[safeIndex]

        // Umschalter: „Sendeliste“ zeigt nur die Liste über die ganze Höhe – zum Durchsehen und Aussortieren.
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
            FilterChip(selected = !listMode, onClick = { listMode = false }, label = { Text("Player", maxLines = 1) })
            FilterChip(selected = listMode, onClick = { listMode = true }, label = { Text("Sendeliste (${playlist.size})", maxLines = 1) })
        }
        if (listMode) {
            // Sendeliste verwalten: nach Thema filtern, suchen, sortieren (z. B. schlechteste Chat-Bewertung zuerst).
            val listContext = LocalContext.current
            val scores = remember(playlist) { com.quoterbackflip.nighttv.live.ViewerStore(listContext).itemScores() }
            val topicCounts = remember(playlist) {
                playlist.groupingBy { com.quoterbackflip.nighttv.live.ProgramPlanner.normalizeTopic(it.genre) }.eachCount().toList().sortedByDescending { it.second }
            }
            val shown = playlist
                .filter { topicFilter == null || com.quoterbackflip.nighttv.live.ProgramPlanner.sameTopic(it.genre, topicFilter.orEmpty()) }
                .filter { listSearch.isBlank() || it.title.contains(listSearch, ignoreCase = true) || it.source.contains(listSearch, ignoreCase = true) }
                .let { list ->
                    when (listSort) {
                        "flop" -> list.sortedBy { scores[it.id] ?: 0 }
                        "top" -> list.sortedByDescending { scores[it.id] ?: 0 }
                        "kurz" -> list.sortedBy { it.durationSeconds }
                        "auto" -> list.sortedByDescending { com.quoterbackflip.nighttv.data.ApprovalRules.isAutoApproved(it) }
                        else -> list.sortedBy { it.title.lowercase() }
                    }
                }
            OutlinedTextField(
                value = listSearch,
                onValueChange = { listSearch = it },
                label = { Text("Suchen (Titel oder Quelle)") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                item { FilterChip(selected = topicFilter == null, onClick = { topicFilter = null }, label = { Text("Alle (${playlist.size})", maxLines = 1) }) }
                items(topicCounts) { (topic, count) ->
                    FilterChip(selected = topicFilter == topic, onClick = { topicFilter = if (topicFilter == topic) null else topic }, label = { Text("$topic ($count)", maxLines = 1) })
                }
            }
            LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                items(listOf("az" to "A–Z", "flop" to "Schlechteste zuerst", "top" to "Beste zuerst", "kurz" to "Kürzeste zuerst", "auto" to "Auto-Freigaben zuerst")) { (key, label) ->
                    FilterChip(selected = listSort == key, onClick = { listSort = key }, label = { Text(label, maxLines = 1) })
                }
            }
            Text("${shown.size} von ${playlist.size} · Vorschau-Player pausiert, eine Live-Sendung läuft weiter.", fontSize = 11.sp, color = NtMuted)
            LazyColumn(
                verticalArrangement = Arrangement.spacedBy(6.dp),
                modifier = Modifier.fillMaxWidth().weight(1f)
            ) {
                items(shown, key = { it.id }) { item ->
                    SendListRow(
                        item,
                        isPlaying = item.id == activeItem.id,
                        onSelect = { listMode = false; onSelectIndex(playlist.indexOf(item)) },
                        onRemove = { onRemoveFromSendList(item) }
                    )
                }
            }
            return
        }
        val nextIndex = if (playlist.size > 1) {
            if (shuffleEnabled) (playlist.indices - safeIndex).random() else (safeIndex + 1) % playlist.size
        } else null
        val nextItem = nextIndex?.let { playlist.getOrNull(it) }

        Box(modifier = Modifier.fillMaxWidth()) {
            VideoPlayerBox(
                streamUrl = RightsGate.resolvePlayableStreamUrl(activeItem),
                nextStreamUrl = nextItem?.let { RightsGate.resolvePlayableStreamUrl(it) },
                streamTitle = activeItem.title,
                initialPositionMs = initialPositionMs,
                autoPlay = autoPlayOnNext,
                enableBackgroundService = true,
                networkMonitor = networkMonitor,
                diagnosticsLogger = diagnosticsLogger,
                onPositionSample = { posMs, playing -> onPositionSample(activeItem, posMs, playing) },
                onPlaybackEnded = {
                    if (playlist.size > 1 && nextIndex != null) {
                        autoPlayOnNext = true
                        onSelectIndex(nextIndex)
                    } else {
                        autoPlayOnNext = false
                    }
                },
                onPlaybackFailed = { reason ->
                    onPlaybackFailed(activeItem, reason)
                    if (playlist.size > 1 && nextIndex != null) {
                        autoPlayOnNext = true
                        onSelectIndex(nextIndex)
                    } else {
                        autoPlayOnNext = false
                    }
                }
            )

            activeBumperTopics?.let { (oldTopic, newTopic) ->
                BubbleBumperOverlay(
                    oldTopic = oldTopic,
                    newTopic = newTopic,
                    modifier = Modifier.matchParentSize()
                )
            }
        }

        // Player bleibt oben stehen, alles darunter scrollt – so ist die ganze Sendeliste erreichbar.
        LazyColumn(
            verticalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier.fillMaxWidth().weight(1f)
        ) {
            item(key = "__controls") {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Column {
                    Text(activeItem.title, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                    Text(
                        text = "${activeItem.source} · Clip ${safeIndex + 1} von ${playlist.size} · Kein automatischer Twitch-/Kick-Start",
                        fontSize = 12.sp,
                        color = NtMuted
                    )
                }

                Column(
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        OutlinedButton(
                            onClick = { onSelectIndex((safeIndex - 1 + playlist.size) % playlist.size) },
                            modifier = Modifier.heightIn(min = 48.dp)
                        ) {
                            Icon(Icons.Default.SkipPrevious, contentDescription = "Vorheriges")
                        }
                        OutlinedButton(
                            onClick = {
                                onSelectIndex(
                                    if (shuffleEnabled && playlist.size > 1) {
                                        (playlist.indices - safeIndex).random()
                                    } else {
                                        (safeIndex + 1) % playlist.size
                                    }
                                )
                            },
                            modifier = Modifier.heightIn(min = 48.dp)
                        ) {
                            Icon(Icons.Default.SkipNext, contentDescription = "Nächstes")
                        }
                        FilterChip(
                            selected = shuffleEnabled,
                            onClick = onToggleShuffle,
                            leadingIcon = { Icon(Icons.Default.Shuffle, contentDescription = null) },
                            label = { Text("Shuffle", maxLines = 1) },
                            modifier = Modifier.heightIn(min = 48.dp)
                        )
                    }
                    Button(
                        onClick = onEnterCleanFeed,
                        colors = ButtonDefaults.buttonColors(containerColor = NtAccent),
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(min = 48.dp)
                    ) {
                        Icon(Icons.Default.Cast, contentDescription = null)
                        Spacer(Modifier.width(6.dp))
                        Text("Vollbild Clean-Feed", maxLines = 1)
                    }
                }

                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text("Titel-/Lizenz-Bauchbinde im Vollbild", fontSize = 12.sp, color = NtText2)
                    Switch(checked = showLowerThirdOverlay, onCheckedChange = { onToggleLowerThird() })
                }

                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text("Themen-Bumper zwischen Videos (6s)", fontSize = 12.sp, color = NtText2)
                    Switch(checked = bumperEnabled, onCheckedChange = { onToggleBumper() })
                }
                }
            }
            item(key = "__listhead") {
                Text("Sendeliste · ${playlist.size} Videos", fontWeight = FontWeight.SemiBold, fontSize = 13.sp, color = NtText2)
            }
            items(playlist, key = { it.id }) { item ->
                SendListRow(item, isPlaying = item.id == activeItem.id, onSelect = { onSelectIndex(playlist.indexOf(item)) }, onRemove = { onRemoveFromSendList(item) })
            }
        }
    }
}

@Composable
private fun SendListRow(item: MediaItem, isPlaying: Boolean, onSelect: () -> Unit, onRemove: () -> Unit) {
    val context = LocalContext.current
    val score = remember(item.id) { com.quoterbackflip.nighttv.live.ViewerStore(context).itemScores()[item.id] ?: 0 }
    Card(
        colors = CardDefaults.cardColors(containerColor = if (isPlaying) NtSurfaceHi else NtSurface),
        border = BorderStroke(1.dp, if (isPlaying) NtAccent else NtStroke),
        modifier = Modifier.fillMaxWidth().clickable { onSelect() }
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp).fillMaxWidth()
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(item.title, fontSize = 14.sp, fontWeight = FontWeight.Medium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Text(
                    "${com.quoterbackflip.nighttv.live.ProgramPlanner.normalizeTopic(item.genre)} · ${item.source} · ${item.durationSeconds / 60} Min." +
                        if (score != 0) " · Chat ${if (score > 0) "+" else ""}$score" else "",
                    fontSize = 11.sp, color = NtMuted
                )
                if (com.quoterbackflip.nighttv.data.ApprovalRules.isAutoApproved(item)) {
                    Text("Automatisch freigegeben (nur Kick, nicht angesehen)", fontSize = 11.sp, color = NtWarn)
                }
                if (score <= com.quoterbackflip.nighttv.live.ViewerStore.FLOP_HINT_SCORE) {
                    Text("Der Chat mag das nicht – rausnehmen?", fontSize = 11.sp, color = NtDangerText)
                }
            }
            OutlinedButton(onClick = onRemove, modifier = Modifier.heightIn(min = 40.dp)) {
                Text("Raus", maxLines = 1)
            }
        }
    }
}

@Composable
private fun BubbleBumperOverlay(
    oldTopic: String,
    newTopic: String,
    modifier: Modifier = Modifier
) {
    Box(
        modifier = modifier
            .background(Color(0xE60B0F17))
            .padding(24.dp),
        contentAlignment = Alignment.Center
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(
                text = "BUBBLE BREAKER · NIGHT-TV",
                color = NtAccent,
                fontWeight = FontWeight.Bold,
                fontSize = 12.sp
            )
            Spacer(Modifier.height(8.dp))
            Text(
                text = "Blase gebrochen: $oldTopic → $newTopic",
                color = Color.White,
                fontWeight = FontWeight.SemiBold,
                fontSize = 18.sp
            )
        }
    }
}

@Composable
private fun SourcesStatusMobileTab(
    isOnline: Boolean,
    onRecheckNetwork: () -> Unit,
    storagePath: String,
    catalog: List<MediaItem>,
    rejectedCount: Int,
    diagnosticsLogger: DiagnosticsLogger,
    onExportLogs: () -> Unit,
    onClearRejected: () -> Unit
) {
    val (logLines, logBytes) = remember(catalog.size, rejectedCount) { diagnosticsLogger.getLogStats() }

    LazyColumn(
        verticalArrangement = Arrangement.spacedBy(10.dp),
        contentPadding = PaddingValues(bottom = 16.dp)
    ) {
        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = NtSurface),
                border = BorderStroke(1.dp, NtStroke),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(Modifier.padding(14.dp)) {
                    Text("Speicher, Netzwerk & Diagnose", fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = "Netzwerk: ${if (isOnline) "Verbunden" else "Offline"}",
                        fontSize = 13.sp,
                        color = if (isOnline) NtSuccess else NtDangerText
                    )
                    Text("App-Speicher: $storagePath", fontSize = 11.sp, color = NtMuted)
                    Text("Ereignislog (max. 1 MB): $logLines Einträge · ${logBytes / 1024} KB", fontSize = 11.sp, color = NtMuted)
                    Spacer(Modifier.height(8.dp))
                    Text(
                        text = "Kandidaten: ${catalog.count { it.workflowArea == WorkflowArea.REVIEW }} · " +
                            "Bibliothek: ${catalog.count { it.workflowArea == WorkflowArea.LIBRARY }} · " +
                            "Sendeliste: ${catalog.count { it.workflowArea == WorkflowArea.SEND_LIST }} · " +
                            "Ausgeschlossen: $rejectedCount",
                        fontSize = 12.sp,
                        color = NtText
                    )
                    Spacer(Modifier.height(10.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(onClick = onRecheckNetwork, modifier = Modifier.heightIn(min = 44.dp)) {
                            Text("Netz prüfen")
                        }
                        OutlinedButton(onClick = onExportLogs, modifier = Modifier.heightIn(min = 44.dp)) {
                            Text("Ereignislog exportieren")
                        }
                    }
                    if (rejectedCount > 0) {
                        Spacer(Modifier.height(8.dp))
                        OutlinedButton(onClick = onClearRejected, modifier = Modifier.heightIn(min = 44.dp)) {
                            Text("Ausschlüsse leeren")
                        }
                    }
                }
            }
        }

        item {
            Text("Quellenübersicht", fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
        }

        items(ProviderId.entries) { p ->
            Card(
                colors = CardDefaults.cardColors(containerColor = NtSurface),
                border = BorderStroke(1.dp, NtStroke),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(Modifier.padding(12.dp)) {
                    Text(p.displayName, fontWeight = FontWeight.Medium, fontSize = 14.sp)
                    Text(
                        text = if (p.discoveryOnly) {
                            "Discovery-only · Übernahme und Ausstrahlung technisch gesperrt"
                        } else {
                            "Aktiver Adapter · Übernahme nur als gesperrter Prüfkandidat"
                        },
                        fontSize = 12.sp,
                        color = if (p.discoveryOnly) NtDangerText else NtMuted
                    )
                }
            }
        }
    }
}

@Composable
private fun CheckLine(label: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .clickable { onChange(!checked) }
    ) {
        Checkbox(checked = checked, onCheckedChange = onChange)
        Text(text = label, fontSize = 13.sp, color = NtText)
    }
}


/** Treffer als gesperrten Prüfkandidaten anlegen (manuell oder durch den Auto-Vorrat). */
internal fun candidateFromHit(hit: DiscoveryHit): MediaItem = MediaItem(
    id = UUID.randomUUID().toString(),
    externalKey = hit.externalKey,
    title = hit.title,
    provider = hit.provider,
    source = hit.sourceLabel,
    // Zuschauerwunsch behält das gewünschte Thema, sonst ordnet der TopicTagger automatisch zu.
    genre = (if (hit.wishBy.isNotBlank()) hit.searchTopic else com.quoterbackflip.nighttv.data.TopicTagger.guessTopic(hit.title, hit.description, hit.searchTopic))
        .let { if (it.isBlank()) "" else com.quoterbackflip.nighttv.live.ProgramPlanner.normalizeTopic(it) },
    wishBy = hit.wishBy,
    videoType = if (hit.videoType == "other") com.quoterbackflip.nighttv.data.TopicTagger.guessVideoType("${hit.title} ${hit.description}") else hit.videoType,
    status = ApprovalStatus.CANDIDATE,
    workflowArea = WorkflowArea.REVIEW,
    redistribution = false,
    durationSeconds = hit.durationSeconds,
    originalPageUrl = hit.originalPageUrl,
    directMediaUrl = hit.directMediaUrl,
    directSources = hit.directSources,
    licenseId = hit.licenseId,
    licenseName = hit.licenseName,
    licenseUrl = hit.licenseUrl,
    rightsEvidenceUrl = hit.rightsEvidenceUrl,
    rightsHolder = hit.rightsHolder,
    noDerivatives = hit.noDerivatives,
    safeStreamNote = hit.safeStreamWarning
)

private const val AUTO_REFILL_TARGET = 60
private const val AUTO_REFILL_INTERVAL_MS = 20L * 60_000L
private const val PROVIDER_TIMEOUT_MS = 60_000L


/** Ruheliste: Videos, die der Chat aussortiert hat. Laufen nicht mehr, sind aber nicht gelöscht. */
@Composable
private fun RestListPanel(items: List<MediaItem>, onRestore: (MediaItem) -> Unit, onDelete: (MediaItem) -> Unit) {
    NtSectionTitle("Ruheliste (${items.size})")
    Card(
        colors = CardDefaults.cardColors(containerColor = NtSurface),
        border = BorderStroke(1.dp, NtStroke),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (items.isEmpty()) {
                Text("Leer. Bekommt ein Video mindestens 5 Stimmen und davon 60 % „flop“, wandert es automatisch hierher und läuft nicht mehr.", fontSize = 13.sp, color = NtMuted)
            }
            items.forEach { item ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(item.title, fontSize = 13.sp, maxLines = 2)
                        Text(item.genre.ifBlank { "Gemischt" }, fontSize = 11.sp, color = NtMuted)
                    }
                    TextButton(onClick = { onRestore(item) }) { Text("Zurückholen") }
                    TextButton(onClick = { onDelete(item) }) { Text("Löschen", color = NtDangerText) }
                }
            }
        }
    }
}


/** Shorts: automatisch geschnittene 60-s-Clips (hochkant). Teilen → z. B. YouTube-App → als Short hochladen. */
@Composable
private fun ShortsPanel(store: com.quoterbackflip.nighttv.live.ShortsStore, version: Int, onChanged: () -> Unit) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val clips = remember(version) { store.load().reversed() }
    var enabled by remember { mutableStateOf(store.enabled) }
    var whileLive by remember { mutableStateOf(store.renderWhileLive) }
    NtSectionTitle("Shorts (${clips.count { it.status == com.quoterbackflip.nighttv.live.ShortClip.READY }} fertig)")
    Card(
        colors = CardDefaults.cardColors(containerColor = NtSurface),
        border = BorderStroke(1.dp, NtStroke),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                "Wenn die KI das 2. Video eines Themas einordnet, entsteht ein 60-s-Clip im Hochformat – er endet, wenn die Einblendung verschwindet. " +
                    "Höchstens ${store.maxPerNight} pro Nacht; Themen ohne Clip in der letzten Nacht kommen zuerst dran. Nur Videos, deren Lizenz Bearbeitung erlaubt.",
                fontSize = 12.sp, color = NtMuted
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Shorts erstellen", Modifier.weight(1f), fontSize = 14.sp)
                Switch(checked = enabled, onCheckedChange = { enabled = it; store.enabled = it })
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("Auch während der Sendung schneiden", fontSize = 14.sp)
                    Text("Aus = erst nach der Sendung (schont den Stream)", fontSize = 11.sp, color = NtMuted)
                }
                Switch(checked = whileLive, onCheckedChange = { whileLive = it; store.renderWhileLive = it })
            }
            var perNight by remember { mutableIntStateOf(store.maxPerNight) }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Clips pro Nacht: $perNight", Modifier.weight(1f), fontSize = 14.sp)
                TextButton(onClick = { if (perNight > 1) { perNight--; store.maxPerNight = perNight } }) { Text("–") }
                TextButton(onClick = { if (perNight < 6) { perNight++; store.maxPerNight = perNight } }) { Text("+") }
            }
            Text("Speicher: ${store.usedMb()} MB · fertige Clips werden nach 7 Tagen gelöscht, höchstens 10 bleiben liegen.", fontSize = 11.sp, color = NtMuted)
            if (clips.isEmpty()) Text("Noch keine Clips.", fontSize = 13.sp, color = NtMuted)
            clips.forEach { clip ->
                Column(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                    Text(clip.title, fontSize = 13.sp, maxLines = 2)
                    Text("${clip.topic} · ${clip.status}" + if (clip.error.isNotBlank()) " – ${clip.error}" else "", fontSize = 11.sp, color = NtMuted)
                    Row {
                        if (clip.status == com.quoterbackflip.nighttv.live.ShortClip.READY) {
                            TextButton(onClick = { shareShort(context, clip) }) { Text("Teilen / Hochladen") }
                            TextButton(onClick = {
                                val cm = context.getSystemService(android.content.Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
                                cm.setPrimaryClip(android.content.ClipData.newPlainText("Short", clip.youtubeTitle + "\n\n" + clip.youtubeDescription))
                                android.widget.Toast.makeText(context, "Titel + Beschreibung kopiert", android.widget.Toast.LENGTH_SHORT).show()
                            }) { Text("Text kopieren") }
                        }
                        TextButton(onClick = { store.delete(clip.id); onChanged() }) { Text("Löschen", color = NtDangerText) }
                    }
                }
            }
        }
    }
}

private fun shareShort(context: android.content.Context, clip: com.quoterbackflip.nighttv.live.ShortClip) {
    val file = java.io.File(clip.filePath)
    if (!file.exists()) return
    val uri = androidx.core.content.FileProvider.getUriForFile(context, context.packageName + ".fileprovider", file)
    val send = android.content.Intent(android.content.Intent.ACTION_SEND).apply {
        type = "video/mp4"
        putExtra(android.content.Intent.EXTRA_STREAM, uri)
        putExtra(android.content.Intent.EXTRA_TITLE, clip.youtubeTitle)
        putExtra(android.content.Intent.EXTRA_SUBJECT, clip.youtubeTitle)
        putExtra(android.content.Intent.EXTRA_TEXT, clip.youtubeDescription)
        addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    context.startActivity(android.content.Intent.createChooser(send, "Short teilen"))
}
