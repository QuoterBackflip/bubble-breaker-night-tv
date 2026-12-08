package com.quoterbackflip.nighttv.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.quoterbackflip.nighttv.data.AppDataStore
import com.quoterbackflip.nighttv.data.DiscoveryAdapters
import com.quoterbackflip.nighttv.data.NetworkMonitor
import com.quoterbackflip.nighttv.data.RightsGate
import com.quoterbackflip.nighttv.model.ApprovalStatus
import com.quoterbackflip.nighttv.model.ContentReview
import com.quoterbackflip.nighttv.model.DiscoveryHit
import com.quoterbackflip.nighttv.model.MediaItem
import com.quoterbackflip.nighttv.model.ProviderId
import com.quoterbackflip.nighttv.model.RightsReview
import com.quoterbackflip.nighttv.model.SourceFetchOutcome
import com.quoterbackflip.nighttv.model.WorkflowArea
import kotlinx.coroutines.launch
import java.time.Instant
import java.util.UUID

private val NightColors = darkColorScheme(
    primary = Color(0xFFF59E0B),
    onPrimary = Color(0xFF0B0F17),
    background = Color(0xFF0B0F17),
    surface = Color(0xFF131926),
    onBackground = Color(0xFFF1F5F9),
    onSurface = Color(0xFFF1F5F9)
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NightTvApp() {
    val context = LocalContext.current
    val dataStore = remember(context) { AppDataStore(context) }
    val networkMonitor = remember(context) { NetworkMonitor(context) }
    val adapters = remember { DiscoveryAdapters() }
    val scope = rememberCoroutineScope()

    var selectedTab by remember { mutableIntStateOf(0) }
    var catalog by remember { mutableStateOf(dataStore.loadCatalog()) }
    var rejectedKeys by remember { mutableStateOf(dataStore.loadRejectedKeys()) }
    var isOnline by remember { mutableStateOf(networkMonitor.isOnline()) }
    var statusMessage by remember { mutableStateOf("") }

    var searchQuery by remember { mutableStateOf("") }
    var searching by remember { mutableStateOf(false) }
    val activeProviders = remember {
        mutableStateListOf(
            ProviderId.COMMONS,
            ProviderId.INTERNET_ARCHIVE,
            ProviderId.PRELINGER,
            ProviderId.CCC_MEDIA,
            ProviderId.BLENDER_OPEN_MOVIES,
            ProviderId.NASA,
            ProviderId.PEERTUBE
        )
    }
    var discoveryHits by remember { mutableStateOf<List<DiscoveryHit>>(emptyList()) }
    var sourceOutcomes by remember { mutableStateOf<List<SourceFetchOutcome>>(emptyList()) }

    var activeReviewPreviewId by remember { mutableStateOf<String?>(null) }
    var broadcastIndex by remember { mutableIntStateOf(0) }

    fun persistCatalog(next: List<MediaItem>) {
        catalog = next
        dataStore.saveCatalog(next)
    }

    fun persistRejected(next: Set<String>) {
        rejectedKeys = next
        dataStore.saveRejectedKeys(next)
    }

    fun runSearch(surprise: Boolean) {
        isOnline = networkMonitor.isOnline()
        if (!isOnline) {
            statusMessage = "Keine Internetverbindung. Lokale Bibliothek und Sendeliste bleiben offline verfügbar."
            return
        }
        val query = if (surprise) listOf("documentary", "space", "ocean", "history", "nature").random() else searchQuery
        searching = true
        statusMessage = "Suche läuft über ${activeProviders.size} Quellen..."
        scope.launch {
            val outcomes = activeProviders.map { provider ->
                adapters.searchProvider(provider, query, limit = 6)
            }
            val existingKeys = catalog.map { it.externalKey }.toSet() + rejectedKeys
            val mergedHits = outcomes.flatMap { it.hits }.map { hit ->
                hit.copy(alreadyStagedOrRejected = hit.externalKey in existingKeys)
            }
            sourceOutcomes = outcomes
            discoveryHits = mergedHits
            searching = false
            val failures = outcomes.count { !it.ok }
            statusMessage = if (failures > 0) {
                "${mergedHits.size} Treffer geladen ($failures Quelle(n) nicht erreichbar)."
            } else {
                "${mergedHits.size} Treffer als gesperrte Vorschläge geladen."
            }
        }
    }

    MaterialTheme(colorScheme = NightColors) {
        Scaffold(
            topBar = {
                TopAppBar(
                    title = {
                        Column {
                            Text("Bubble Breaker · Night-TV", fontWeight = FontWeight.Bold, fontSize = 18.sp)
                            Text(
                                text = "Speicher: ${dataStore.storagePathDescription}",
                                fontSize = 11.sp,
                                color = Color(0xFF94A3B8),
                                maxLines = 1
                            )
                        }
                    },
                    colors = TopAppBarDefaults.topAppBarColors(containerColor = Color(0xFF0D121C))
                )
            },
            bottomBar = {
                NavigationBar(containerColor = Color(0xFF0D121C)) {
                    NavigationBarItem(
                        selected = selectedTab == 0,
                        onClick = { selectedTab = 0 },
                        icon = {},
                        label = { Text("Suche") }
                    )
                    NavigationBarItem(
                        selected = selectedTab == 1,
                        onClick = { selectedTab = 1 },
                        icon = {},
                        label = {
                            val reviewCount = catalog.count { it.workflowArea == WorkflowArea.REVIEW || it.workflowArea == WorkflowArea.LIBRARY }
                            Text("Prüfung ($reviewCount)")
                        }
                    )
                    NavigationBarItem(
                        selected = selectedTab == 2,
                        onClick = { selectedTab = 2 },
                        icon = {},
                        label = {
                            val sendCount = catalog.count { it.workflowArea == WorkflowArea.SEND_LIST && RightsGate.canPlay(it) }
                            Text("Sendung ($sendCount)")
                        }
                    )
                }
            }
        ) { innerPadding ->
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding)
                    .padding(horizontal = 16.dp, vertical = 12.dp)
            ) {
                if (!isOnline) {
                    Card(
                        colors = CardDefaults.cardColors(containerColor = Color(0xFF3F1D1D)),
                        modifier = Modifier.fillMaxWidth().padding(bottom = 10.dp)
                    ) {
                        Text(
                            text = "Offline-Modus: Keine aktive Internetverbindung erkannt. Bestehende gespeicherte Einträge bleiben einsehbar.",
                            color = Color(0xFFFECACA),
                            fontSize = 12.sp,
                            modifier = Modifier.padding(12.dp)
                        )
                    }
                }

                if (statusMessage.isNotBlank()) {
                    Text(
                        text = statusMessage,
                        color = Color(0xFFFBBF24),
                        fontSize = 12.sp,
                        modifier = Modifier.padding(bottom = 8.dp)
                    )
                }

                when (selectedTab) {
                    0 -> DiscoveryTab(
                        searchQuery = searchQuery,
                        onQueryChange = { searchQuery = it },
                        searching = searching,
                        activeProviders = activeProviders,
                        onToggleProvider = { p ->
                            if (p in activeProviders && activeProviders.size > 1) activeProviders.remove(p)
                            else if (p !in activeProviders) activeProviders.add(p)
                        },
                        onSearch = { runSearch(surprise = false) },
                        onSurprise = { runSearch(surprise = true) },
                        outcomes = sourceOutcomes,
                        hits = discoveryHits,
                        onStageHit = { hit ->
                            if (hit.discoveryOnly || hit.alreadyStagedOrRejected) return@DiscoveryTab
                            val newItem = MediaItem(
                                id = UUID.randomUUID().toString(),
                                externalKey = hit.externalKey,
                                title = hit.title,
                                provider = hit.provider,
                                source = hit.sourceLabel,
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
                            persistCatalog(catalog + newItem)
                            discoveryHits = discoveryHits.map {
                                if (it.externalKey == hit.externalKey) it.copy(alreadyStagedOrRejected = true) else it
                            }
                            statusMessage = "Als gesperrter Prüfkandidat gespeichert: ${hit.title}"
                        },
                        onRejectHit = { hit ->
                            persistRejected(rejectedKeys + hit.externalKey)
                            discoveryHits = discoveryHits.filterNot { it.externalKey == hit.externalKey }
                        }
                    )

                    1 -> ReviewTab(
                        items = catalog.filter { it.workflowArea == WorkflowArea.REVIEW || it.workflowArea == WorkflowArea.LIBRARY },
                        activePreviewId = activeReviewPreviewId,
                        onTogglePreview = { id ->
                            activeReviewPreviewId = if (activeReviewPreviewId == id) null else id
                        },
                        onSaveApproval = { updated ->
                            persistCatalog(catalog.map { if (it.id == updated.id) updated else it })
                            statusMessage = if (updated.status == ApprovalStatus.APPROVED) {
                                "Freigabe gespeichert: ${updated.title} (noch nicht in Sendeliste)"
                            } else {
                                "Prüfung unvollständig — Kandidat bleibt gesperrt."
                            }
                        },
                        onAddToSendList = { item ->
                            val candidate = item.copy(workflowArea = WorkflowArea.SEND_LIST)
                            if (RightsGate.canPlay(candidate)) {
                                persistCatalog(catalog.map { if (it.id == item.id) candidate else it })
                                statusMessage = "Ausdrücklich zur Sendeliste hinzugefügt: ${item.title}"
                            } else {
                                statusMessage = "Sendefreigabe blockiert: Rechte- und Inhaltsprüfung nicht vollständig."
                            }
                        },
                        onDelete = { item ->
                            persistRejected(rejectedKeys + item.externalKey)
                            persistCatalog(catalog.filterNot { it.id == item.id })
                        }
                    )

                    else -> BroadcastTab(
                        playlist = catalog.filter { it.workflowArea == WorkflowArea.SEND_LIST && RightsGate.canPlay(it) },
                        currentIndex = broadcastIndex,
                        onSelectIndex = { broadcastIndex = it },
                        onRemoveFromSendList = { item ->
                            persistCatalog(
                                catalog.map {
                                    if (it.id == item.id) it.copy(workflowArea = WorkflowArea.LIBRARY) else it
                                }
                            )
                            broadcastIndex = 0
                        }
                    )
                }
            }
        }
    }
}

@Composable
private fun DiscoveryTab(
    searchQuery: String,
    onQueryChange: (String) -> Unit,
    searching: Boolean,
    activeProviders: List<ProviderId>,
    onToggleProvider: (ProviderId) -> Unit,
    onSearch: () -> Unit,
    onSurprise: () -> Unit,
    outcomes: List<SourceFetchOutcome>,
    hits: List<DiscoveryHit>,
    onStageHit: (DiscoveryHit) -> Unit,
    onRejectHit: (DiscoveryHit) -> Unit
) {
    LazyColumn(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            OutlinedTextField(
                value = searchQuery,
                onValueChange = onQueryChange,
                label = { Text("Suchbegriff (optional)") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = onSearch,
                    enabled = !searching,
                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFF59E0B))
                ) {
                    Text(if (searching) "Suche..." else "Quellen durchsuchen")
                }
                OutlinedButton(onClick = onSurprise, enabled = !searching) {
                    Text("Überrasch mich!")
                }
            }
            Spacer(Modifier.height(8.dp))
            Row(
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                ProviderId.entries.take(4).forEach { p ->
                    FilterChip(
                        selected = p in activeProviders,
                        onClick = { onToggleProvider(p) },
                        label = { Text(p.displayName, fontSize = 11.sp) }
                    )
                }
            }
            Row(
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                ProviderId.entries.drop(4).forEach { p ->
                    FilterChip(
                        selected = p in activeProviders,
                        onClick = { onToggleProvider(p) },
                        label = { Text(p.displayName, fontSize = 11.sp) }
                    )
                }
            }
        }

        val failedOutcomes = outcomes.filter { !it.ok }
        if (failedOutcomes.isNotEmpty()) {
            item {
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color(0xFF2B1F12)),
                    border = BorderStroke(1.dp, Color(0xFFF59E0B))
                ) {
                    Column(Modifier.padding(12.dp)) {
                        Text("Quellen-Hinweise", fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                        failedOutcomes.forEach {
                            Text("• ${it.message}", fontSize = 12.sp, color = Color(0xFFFDE68A))
                        }
                    }
                }
            }
        }

        items(hits, key = { it.externalKey }) { hit ->
            Card(
                colors = CardDefaults.cardColors(containerColor = Color(0xFF131926)),
                border = BorderStroke(1.dp, Color(0x22FFFFFF)),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(Modifier.padding(14.dp)) {
                    Text(hit.title, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                    Text(
                        text = "${hit.sourceLabel} · ${hit.durationSeconds / 60} Min. · ${hit.licenseName.ifBlank { "Lizenz prüfen" }}",
                        fontSize = 12.sp,
                        color = Color(0xFF94A3B8)
                    )
                    if (hit.safeStreamWarning.isNotBlank()) {
                        Text(
                            text = hit.safeStreamWarning,
                            fontSize = 12.sp,
                            color = Color(0xFFFBBF24),
                            modifier = Modifier.padding(top = 4.dp)
                        )
                    }
                    Spacer(Modifier.height(8.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (hit.discoveryOnly) {
                            Text(
                                text = "Discovery-only (Übernahme gesperrt)",
                                fontSize = 12.sp,
                                color = Color(0xFFFCA5A5)
                            )
                        } else {
                            Button(
                                onClick = { onStageHit(hit) },
                                enabled = !hit.alreadyStagedOrRejected
                            ) {
                                Text(if (hit.alreadyStagedOrRejected) "Bereits im Workflow" else "Zur Prüfung übernehmen")
                            }
                            OutlinedButton(onClick = { onRejectHit(hit) }) {
                                Text("Ausschließen")
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ReviewTab(
    items: List<MediaItem>,
    activePreviewId: String?,
    onTogglePreview: (String) -> Unit,
    onSaveApproval: (MediaItem) -> Unit,
    onAddToSendList: (MediaItem) -> Unit,
    onDelete: (MediaItem) -> Unit
) {
    if (items.isEmpty()) {
        Text(
            text = "Noch keine Prüfkandidaten. Suche zuerst Videos unter „Suche“ und übernimm sie gesperrt zur Prüfung.",
            color = Color(0xFF94A3B8),
            fontSize = 14.sp
        )
        return
    }

    LazyColumn(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        items(items, key = { it.id }) { item ->
            var safeReviewed by remember(item.id) {
                mutableStateOf(item.contentReview.outcome == "safe" && item.contentReview.fullVideoAndAudioReviewed)
            }
            var twitchOk by remember(item.id) { mutableStateOf(item.rightsReview.twitch) }
            var kickOk by remember(item.id) { mutableStateOf(item.rightsReview.kick) }
            var creatorMusicOk by remember(item.id) { mutableStateOf(item.rightsReview.creatorAndEmbeddedRightsChecked) }
            var ndChecked by remember(item.id) { mutableStateOf(item.rightsReview.noDerivativesTermsChecked) }
            var shortException by remember(item.id) { mutableStateOf(item.shortDurationException) }
            var evidenceUrl by remember(item.id) { mutableStateOf(item.rightsEvidenceUrl) }
            var rightsHolder by remember(item.id) { mutableStateOf(item.rightsHolder) }

            Card(
                colors = CardDefaults.cardColors(containerColor = Color(0xFF131926)),
                border = BorderStroke(1.dp, Color(0x22FFFFFF)),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(Modifier.padding(14.dp)) {
                    Text(item.title, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                    Text(
                        text = "${item.source} · Status: ${if (item.status == ApprovalStatus.APPROVED) "Freigegeben (Bibliothek)" else "Gesperrter Kandidat"}",
                        fontSize = 12.sp,
                        color = if (item.status == ApprovalStatus.APPROVED) Color(0xFF34D399) else Color(0xFFFBBF24)
                    )
                    if (item.safeStreamNote.isNotBlank()) {
                        Text(item.safeStreamNote, fontSize = 12.sp, color = Color(0xFFFDE68A))
                    }

                    Spacer(Modifier.height(8.dp))
                    OutlinedButton(onClick = { onTogglePreview(item.id) }) {
                        Text(if (activePreviewId == item.id) "Vorschau schließen" else "Videovorschau laden")
                    }
                    if (activePreviewId == item.id) {
                        Spacer(Modifier.height(8.dp))
                        VideoPlayerBox(streamUrl = RightsGate.resolvePlayableStreamUrl(item))
                    }

                    HorizontalDivider(modifier = Modifier.padding(vertical = 10.dp), color = Color(0x22FFFFFF))

                    CheckLine("Vollständiges Video & Audio geprüft (Safe-Stream)", safeReviewed) { safeReviewed = it }
                    CheckLine("Kommerzielle Nutzung auf Twitch bestätigt", twitchOk) { twitchOk = it }
                    CheckLine("Kommerzielle Nutzung auf Kick bestätigt", kickOk) { kickOk = it }
                    CheckLine("Urheber-, Musik- & Drittmaterialrechte geprüft", creatorMusicOk) { creatorMusicOk = it }

                    if (item.noDerivatives) {
                        CheckLine("ND-Lizenzbedingungen (keine Bearbeitung) eingehalten", ndChecked) { ndChecked = it }
                    }
                    if (item.durationSeconds in 1 until (20 * 60)) {
                        CheckLine("Kurzvideo-Ausnahme (< 20 Min.) ausdrücklich bestätigt", shortException) { shortException = it }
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
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(
                            onClick = {
                                val now = Instant.now().toString()
                                val allChecksPassed = safeReviewed && twitchOk && kickOk && creatorMusicOk &&
                                    (!item.noDerivatives || ndChecked) &&
                                    (item.durationSeconds >= 20 * 60 || shortException)
                                val normalizedEvidence = RightsGate.normalizeHttps(evidenceUrl)
                                val updated = item.copy(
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
                                        userRightsAttested = allChecksPassed && normalizedEvidence.isEmpty(),
                                        evidenceProvided = normalizedEvidence.isNotEmpty(),
                                        reviewedAt = if (allChecksPassed) now else ""
                                    )
                                )
                                onSaveApproval(updated)
                            }
                        ) {
                            Text("Prüfung speichern")
                        }

                        if (item.status == ApprovalStatus.APPROVED) {
                            Button(
                                onClick = { onAddToSendList(item) },
                                colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF10B981))
                            ) {
                                Text("Zur Sendeliste")
                            }
                        }

                        OutlinedButton(onClick = { onDelete(item) }) {
                            Text("Entfernen")
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun BroadcastTab(
    playlist: List<MediaItem>,
    currentIndex: Int,
    onSelectIndex: (Int) -> Unit,
    onRemoveFromSendList: (MediaItem) -> Unit
) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Card(
            colors = CardDefaults.cardColors(containerColor = Color(0xFF131926)),
            border = BorderStroke(1.dp, Color(0x22FFFFFF)),
            modifier = Modifier.fillMaxWidth()
        ) {
            Text(
                text = "Lokaler Sendelisten-Player · Startet keinen öffentlichen Twitch- oder Kick-Stream.",
                fontSize = 12.sp,
                color = Color(0xFF94A3B8),
                modifier = Modifier.padding(12.dp)
            )
        }

        if (playlist.isEmpty()) {
            Text(
                text = "Die Sendeliste ist leer. Videos müssen zuerst vollständig geprüft, freigegeben und ausdrücklich zur Sendeliste hinzugefügt werden.",
                color = Color(0xFF94A3B8),
                fontSize = 14.sp
            )
            return
        }

        val safeIndex = currentIndex.coerceIn(0, playlist.lastIndex)
        val activeItem = playlist[safeIndex]
        val streamUrl = RightsGate.resolvePlayableStreamUrl(activeItem)

        VideoPlayerBox(
            streamUrl = streamUrl,
            onPlaybackEnded = {
                if (playlist.isNotEmpty()) {
                    onSelectIndex((safeIndex + 1) % playlist.size)
                }
            }
        )

        Row(
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.fillMaxWidth()
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(activeItem.title, fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                Text("${activeItem.source} · ${safeIndex + 1} / ${playlist.size}", fontSize = 12.sp, color = Color(0xFF94A3B8))
            }
            Button(onClick = { onSelectIndex((safeIndex + 1) % playlist.size) }) {
                Text("Nächstes")
            }
        }

        LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(playlist, key = { it.id }) { item ->
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color(0xFF131926)),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                        modifier = Modifier.padding(12.dp).fillMaxWidth()
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(item.title, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                            Text(item.source, fontSize = 11.sp, color = Color(0xFF94A3B8))
                        }
                        OutlinedButton(onClick = { onRemoveFromSendList(item) }) {
                            Text("Aus Sendeliste")
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun CheckLine(label: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier.fillMaxWidth()
    ) {
        Checkbox(checked = checked, onCheckedChange = onChange)
        Text(text = label, fontSize = 13.sp, color = Color(0xFFE2E8F0))
    }
}
