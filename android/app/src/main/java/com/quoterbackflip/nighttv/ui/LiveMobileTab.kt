package com.quoterbackflip.nighttv.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Forum
import androidx.compose.material.icons.filled.NightsStay
import androidx.compose.material.icons.filled.Podcasts
import androidx.compose.material.icons.filled.ReceiptLong
import androidx.compose.material.icons.filled.Title
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material3.MaterialTheme
import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.quoterbackflip.nighttv.live.ChatSettingsStore
import com.quoterbackflip.nighttv.live.LiveDestinationId
import com.quoterbackflip.nighttv.live.LiveDestinationSettings
import com.quoterbackflip.nighttv.live.LivePhase
import com.quoterbackflip.nighttv.live.LivePolicy
import com.quoterbackflip.nighttv.live.LiveSettingsStore
import com.quoterbackflip.nighttv.live.LiveStreamEngine
import kotlinx.coroutines.delay

/**
 * Tab „Live“: Ziele (Twitch/Kick) einrichten und das Sendebild live übertragen.
 * Gesendet wird nur die freigegebene Sendeliste mit Bauchbinde und Bumper.
 */
@Composable
fun LiveMobileTab(
    mode: LiveTabMode = LiveTabMode.LIVE,
    approvedCount: Int,
    shuffleEnabled: Boolean,
    showLowerThird: Boolean,
    bumperEnabled: Boolean,
    onShuffleChange: (Boolean) -> Unit = {},
    onLowerThirdChange: (Boolean) -> Unit = {},
    onBumperChange: (Boolean) -> Unit = {},
    managerExtra: @Composable () -> Unit = {}
) {
    val context = LocalContext.current
    val store = remember(context) { LiveSettingsStore(context) }
    var settings by remember { mutableStateOf(store.load()) }
    val keyInputs = remember { mutableStateOf(LiveDestinationId.entries.associateWith { "" }) }
    var urlInputs by remember { mutableStateOf(settings.destinations.associate { it.id to it.ingestUrl }) }
    var kbpsInput by remember { mutableStateOf(settings.videoKbps.toString()) }
    var confirmRights by remember { mutableStateOf(false) }
    var formMessage by remember { mutableStateOf("") }
    val chatStore = remember(context) { ChatSettingsStore(context) }
    val viewerStore = remember(context) { com.quoterbackflip.nighttv.live.ViewerStore(context) }
    var wishes by remember { mutableStateOf(viewerStore.wishes()) }
    LaunchedEffect(Unit) { while (true) { wishes = viewerStore.wishes(); delay(5_000) } }
    var chatSettings by remember { mutableStateOf(chatStore.load()) }
    val status by LiveStreamEngine.status.collectAsState()
    val active = status.isActive

    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(active) {
        while (active) { now = System.currentTimeMillis(); delay(1000) }
    }

    val notificationLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }

    fun saveSettings(): Boolean = try {
        val destinations = settings.destinations.map { destination ->
            val typedKey = keyInputs.value[destination.id].orEmpty()
            destination.copy(
                ingestUrl = LivePolicy.normalizeIngestUrl(urlInputs[destination.id].orEmpty()),
                streamKey = if (typedKey.isNotBlank()) LivePolicy.normalizeStreamKey(typedKey) else destination.streamKey
            )
        }
        val next = settings.copy(destinations = destinations, videoKbps = LivePolicy.clampVideoKbps(kbpsInput.toIntOrNull() ?: settings.videoKbps))
        store.save(next)
        settings = next
        chatStore.save(chatSettings)
        chatSettings = chatStore.load()
        keyInputs.value = LiveDestinationId.entries.associateWith { "" }
        kbpsInput = next.videoKbps.toString()
        formMessage = "Ziele gespeichert."
        true
    } catch (error: IllegalArgumentException) {
        formMessage = error.message ?: "Eingabe ungültig."
        false
    }

    fun updateDestination(id: LiveDestinationId, change: (LiveDestinationSettings) -> LiveDestinationSettings) {
        settings = settings.copy(destinations = settings.destinations.map { if (it.id == id) change(it) else it })
        store.save(settings)
    }

    Column(
        modifier = Modifier.verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        when (mode) {
            LiveTabMode.LIVE -> {
                // --- Status ---------------------------------------------------------
                Card(
                    colors = CardDefaults.cardColors(containerColor = Color.Transparent),
                    border = BorderStroke(1.dp, if (active) NtLive.copy(alpha = 0.6f) else NtStroke),
                    shape = MaterialTheme.shapes.large,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(
                        Modifier.fillMaxWidth().background(if (active) NtLiveBrush else NtHeroBrush).padding(18.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        NtPill(
                            when (status.phase) { LivePhase.LIVE -> "ON AIR"; LivePhase.CONNECTING -> "VERBINDE"; LivePhase.ERROR -> "FEHLER"; LivePhase.IDLE -> "BEREIT" },
                            when (status.phase) { LivePhase.LIVE -> NtLive; LivePhase.CONNECTING -> NtWarn; LivePhase.ERROR -> NtDangerText; LivePhase.IDLE -> NtAccent }
                        )
                        val headline = when (status.phase) {
                            LivePhase.LIVE -> "● LIVE seit ${formatElapsed(now - status.startedAtMs)}"
                            LivePhase.CONNECTING -> "Verbinde mit den Plattformen …"
                            LivePhase.ERROR -> "Live-Sendung mit Fehler beendet"
                            LivePhase.IDLE -> "Nicht live"
                        }
                        Text(headline, fontFamily = NtDisplay, fontWeight = FontWeight.Bold, fontSize = 24.sp, color = if (active) NtLiveText else NtText)
                        if (status.currentTitle.isNotBlank()) Text("Jetzt: ${status.currentTitle}", fontSize = 13.sp, color = NtText2)
                        if (active && status.pollLine.isNotBlank()) Text("Abstimmung: ${status.pollLine}", fontSize = 12.sp, color = NtAccent)
                        status.destinations.forEach { dest ->
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Text("${dest.id.label}: ${dest.state}", fontSize = 13.sp, color = NtText2, modifier = Modifier.weight(1f))
                                    if (active) {
                                        // Ziel einzeln aus/an, ohne die ganze Sendung zu beenden (z. B. Kick aus, wenn du auf der PlayStation streamst).
                                        Switch(
                                            checked = dest.state != "pausiert",
                                            onCheckedChange = { on -> LiveStreamEngine.setDestinationPaused(dest.id, !on) }
                                        )
                                    }
                                }
                            }
                        if (!active && status.message.isNotBlank()) Text(status.message, fontSize = 12.sp, color = if (status.phase == LivePhase.ERROR) NtDangerText else NtMuted)
                        Text("Sendeliste: $approvedCount freigegebene Videos · Bauchbinde ${if (showLowerThird) "an" else "aus"} · Bumper ${if (bumperEnabled) "an" else "aus"} · ${if (shuffleEnabled) "Zufall" else "der Reihe nach"}", fontSize = 11.sp, color = NtFaint)
                    }
                }

                if (!active) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(checked = confirmRights, onCheckedChange = { confirmRights = it })
                        Text("Ich bestätige, dass jedes Video der Sendeliste samt Musik- und Drittrechten auf den gewählten Plattformen gesendet werden darf.", fontSize = 12.sp, color = NtText2)
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (!active) {
                        Button(
                            onClick = {
                                if (!confirmRights) { formMessage = "Bitte bestätige zuerst die Senderechte."; return@Button }
                                if (!saveSettings()) return@Button
                                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                                    ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                                ) notificationLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                                try {
                                    LiveStreamEngine.start(context, settings, shuffleEnabled, showLowerThird, bumperEnabled)
                                    formMessage = ""
                                    // Für den Betrieb bei gesperrtem Bildschirm: Android/MIUI soll die App nicht
                                    // per Akku-Optimierung drosseln. Fragt nur, solange die Ausnahme fehlt.
                                    val power = context.getSystemService(android.content.Context.POWER_SERVICE) as? android.os.PowerManager
                                    if (power != null && !power.isIgnoringBatteryOptimizations(context.packageName)) {
                                        runCatching {
                                            context.startActivity(
                                                android.content.Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS)
                                                    .setData(android.net.Uri.parse("package:${context.packageName}"))
                                                    .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
                                            )
                                        }
                                    }
                                } catch (error: IllegalArgumentException) {
                                    formMessage = error.message ?: "Live-Start nicht möglich."
                                }
                            },
                            enabled = approvedCount > 0,
                            colors = ButtonDefaults.buttonColors(containerColor = NtAccent, contentColor = NtInk)
                            , modifier = Modifier.weight(1f).heightIn(min = 54.dp)
                        ) { Text("Live gehen", fontWeight = FontWeight.Bold, fontSize = 16.sp) }
                    } else {
                        OutlinedButton(onClick = { LiveStreamEngine.skip() }, modifier = Modifier.weight(1f).heightIn(min = 54.dp)) { Text("Nächster Clip") }
                        Button(
                            onClick = { LiveStreamEngine.stop() },
                            colors = ButtonDefaults.buttonColors(containerColor = NtLive, contentColor = NtText),
                            modifier = Modifier.weight(1f).heightIn(min = 54.dp)
                        ) { Text("Live beenden", fontWeight = FontWeight.Bold) }
                    }
                }
                if (active) {
                    Row {
                        TextButton(onClick = { LiveStreamEngine.testGreeting() }) { Text("Begrüßung testen") }
                        TextButton(onClick = { LiveStreamEngine.testReaction() }) { Text("Kommentar testen") }
                    }
                }
                if (formMessage.isNotBlank()) Text(formMessage, fontSize = 12.sp, color = NtWarn)

                // Sendeeinstellungen (früher im Sendung-Tab): gelten für die nächste Live-Sendung
                NtCollapsible(
                    key = "live_send",
                    title = "Sendeeinstellungen",
                    icon = Icons.Default.Tune,
                    summary = listOf(if (shuffleEnabled) "Zufall" else "Reihenfolge", if (showLowerThird) "Bauchbinde" else null, if (bumperEnabled) "Themen-Bumper" else null).filterNotNull().joinToString(" · "),
                    initiallyOpen = false
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("Zufällige Reihenfolge", fontSize = 14.sp, modifier = Modifier.weight(1f))
                        Switch(checked = shuffleEnabled, enabled = !active, onCheckedChange = onShuffleChange)
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("Titel-/Lizenz-Bauchbinde im Bild", fontSize = 14.sp, modifier = Modifier.weight(1f))
                        Switch(checked = showLowerThird, enabled = !active, onCheckedChange = onLowerThirdChange)
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("Themen-Bumper zwischen Blöcken (6 s)", fontSize = 14.sp, modifier = Modifier.weight(1f))
                        Switch(checked = bumperEnabled, enabled = !active, onCheckedChange = onBumperChange)
                    }
                    NtHelp("Änderungen gelten ab dem nächsten „Live gehen“. Die Themenwahl im Chat bestimmt die Blöcke; „Zufall“ mischt die Videos innerhalb eines Themas.")
                }

                NtSectionTitle("Plattformen")
                // --- Ziele ------------------------------------------------------------
                settings.destinations.forEach { destination ->
                    Card(
                        colors = CardDefaults.cardColors(containerColor = NtSurfaceHi),
                        border = BorderStroke(1.dp, NtStroke),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(destination.id.label, fontWeight = FontWeight.SemiBold, fontSize = 16.sp, modifier = Modifier.weight(1f))
                                Switch(
                                    checked = destination.enabled,
                                    enabled = !active,
                                    onCheckedChange = { checked -> updateDestination(destination.id) { it.copy(enabled = checked) } }
                                )
                            }
                            OutlinedTextField(
                                value = urlInputs[destination.id].orEmpty(),
                                onValueChange = { urlInputs = urlInputs + (destination.id to it) },
                                label = { Text("Server-Adresse") },
                                placeholder = { Text(if (destination.id == LiveDestinationId.KICK) "rtmps://….live-video.net/app" else LivePolicy.TWITCH_INGEST) },
                                singleLine = true,
                                enabled = !active,
                                textStyle = androidx.compose.ui.text.TextStyle(fontFamily = FontFamily.Monospace, fontSize = 13.sp),
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                                modifier = Modifier.fillMaxWidth()
                            )
                            OutlinedTextField(
                                value = keyInputs.value[destination.id].orEmpty(),
                                onValueChange = { keyInputs.value = keyInputs.value + (destination.id to it) },
                                label = { Text(if (destination.streamKey.isNotBlank()) "Streamschlüssel (gespeichert ${LivePolicy.maskKey(destination.streamKey)})" else "Streamschlüssel") },
                                singleLine = true,
                                enabled = !active,
                                visualTransformation = PasswordVisualTransformation(),
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                                modifier = Modifier.fillMaxWidth()
                            )
                            if (destination.streamKey.isNotBlank() && !active) {
                                TextButton(onClick = { updateDestination(destination.id) { it.copy(streamKey = "") }; formMessage = "Schlüssel für ${destination.id.label} gelöscht." }) {
                                    Text("Schlüssel löschen")
                                }
                            }
                        }
                    }
                }
                Button(onClick = { saveSettings() }, enabled = !active, modifier = Modifier.fillMaxWidth()) { Text("Ziele speichern") }

                NtCollapsible(key = "video_log", title = "Video-Log (Lizenzen)", icon = Icons.Default.ReceiptLong, summary = "Welches Video lief wann – für Copyright-Meldungen", initiallyOpen = false, accent = NtMuted) {
                    var logRefresh by remember { mutableStateOf(0) }
                    val entries = remember(logRefresh, status.currentId) { com.quoterbackflip.nighttv.live.PlayHistory.load(context, 2_000) }
                    var timeQuery by remember { mutableStateOf("") }
                    val found = remember(timeQuery, entries) {
                        com.quoterbackflip.nighttv.live.PlayHistory.parseTime(timeQuery)?.let { com.quoterbackflip.nighttv.live.PlayHistory.findAt(entries, it) }
                    }
                    Card(
                        colors = CardDefaults.cardColors(containerColor = NtInk),
                        border = BorderStroke(1.dp, NtStroke),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedTextField(
                                value = timeQuery,
                                onValueChange = { timeQuery = it.take(30) },
                                label = { Text("Was lief um …? z. B. 21.12. 17:00 oder 16:00 UTC") },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth()
                            )
                            if (timeQuery.isNotBlank()) {
                                val hit = found
                                if (hit == null) Text("Kein Eintrag zu dieser Zeit (Format: TT.MM. HH:MM)", fontSize = 12.sp, color = NtMuted)
                                else Text(
                                    "Ab ${com.quoterbackflip.nighttv.live.PlayHistory.berlin(hit.startedAtMs)}: ${hit.title}\n" +
                                        "Quelle: ${hit.provider} · Lizenz: ${hit.license}" + (if (hit.publicDomain) " (gemeinfrei)" else "") + "\n${hit.pageUrl.ifBlank { hit.mediaUrl }}",
                                    fontSize = 12.sp, color = NtAccent
                                )
                            }
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                OutlinedButton(onClick = { logRefresh++ }) { Text("Aktualisieren") }
                                OutlinedButton(onClick = {
                                    val text = com.quoterbackflip.nighttv.live.PlayHistory.exportText(context)
                                    val send = android.content.Intent(android.content.Intent.ACTION_SEND).apply {
                                        type = "text/plain"
                                        putExtra(android.content.Intent.EXTRA_SUBJECT, "Bubble Breaker Video-Log")
                                        putExtra(android.content.Intent.EXTRA_TEXT, text.ifBlank { "Noch keine Einträge" })
                                    }
                                    runCatching { context.startActivity(android.content.Intent.createChooser(send, "Video-Log teilen").addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)) }
                                }) { Text("Teilen") }
                            }
                            Text("${entries.size} Einträge · neueste oben", fontSize = 11.sp, color = NtFaint)
                            Column(Modifier.heightIn(max = 300.dp).verticalScroll(rememberScrollState())) {
                                entries.takeLast(100).reversed().forEach { e ->
                                    Text(
                                        "${com.quoterbackflip.nighttv.live.PlayHistory.berlin(e.startedAtMs).substring(0, 16)}  ${e.title.take(50)}\n   ${e.provider} · ${e.license}" + if (e.publicDomain) " ✓" else "",
                                        fontSize = 11.sp, fontFamily = FontFamily.Monospace,
                                        color = if (e.publicDomain) NtMuted else Color(0xFFFFB86B)
                                    )
                                }
                            }
                        }
                    }
                }

                NtCollapsible(key = "live_log", title = "Sendeprotokoll", icon = Icons.Default.ReceiptLong, summary = status.log.lastOrNull()?.take(60) ?: "Noch keine Einträge", initiallyOpen = false, accent = NtMuted) {
                    // Nach einem Absturz oder Neustart der App: gespeichertes Protokoll der letzten Sendung zeigen.
                    if (!active && status.log.isEmpty()) {
                        val saved = remember { com.quoterbackflip.nighttv.live.LiveStreamEngine.savedLog(context, 40) }
                        if (saved.isNotEmpty()) {
                            Card(
                                colors = CardDefaults.cardColors(containerColor = NtInk),
                                border = BorderStroke(1.dp, NtStroke),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Column(Modifier.padding(12.dp)) {
                                    Text("Gespeichertes Protokoll (letzte Sendung)", fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                                    Column(Modifier.heightIn(max = 260.dp).verticalScroll(rememberScrollState())) { saved.reversed().forEach {
                                        Text(it, fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = NtMuted)
                                    } }
                                }
                            }
                        }
                    }

                    if (status.log.isNotEmpty()) {
                        Card(
                            colors = CardDefaults.cardColors(containerColor = NtInk),
                            border = BorderStroke(1.dp, NtStroke),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(Modifier.padding(12.dp)) {
                                Text("Sendeprotokoll", fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                                Spacer(Modifier.width(4.dp))
                                Column(Modifier.heightIn(max = 260.dp).verticalScroll(rememberScrollState())) { status.log.reversed().forEach {
                                    Text(it, fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = NtMuted)
                                } }
                            }
                        }
                    }
                }

            }
            LiveTabMode.SETTINGS -> {
                NtCollapsible(key = "set_bild", title = "Bild & Ton", icon = Icons.Default.Tune, summary = "${settings.videoKbps} kbit/s" + (if (settings.phoneAudio) " · Ton am Handy" else "") + (if (settings.fillScreen) " · Bild füllen" else ""), initiallyOpen = false, accent = NtAccent) {
                    Card(
                        colors = CardDefaults.cardColors(containerColor = NtSurfaceHi),
                        border = BorderStroke(1.dp, NtStroke),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedTextField(
                                value = kbpsInput,
                                onValueChange = { kbpsInput = it.filter(Char::isDigit).take(4) },
                                label = { Text("Videobitrate (kbit/s, ${LivePolicy.MIN_VIDEO_KBPS}–${LivePolicy.MAX_VIDEO_KBPS})") },
                                singleLine = true,
                                enabled = !active,
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                modifier = Modifier.fillMaxWidth()
                            )
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text("Ton auch am Handy abspielen", fontSize = 13.sp, modifier = Modifier.weight(1f))
                                Switch(checked = settings.phoneAudio, enabled = !active, onCheckedChange = { checked ->
                                    settings = settings.copy(phoneAudio = checked); store.save(settings)
                                })
                            }
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text("Bild füllen (4:3-Videos ohne schwarze Ränder, oben/unten wird etwas abgeschnitten)", fontSize = 13.sp, modifier = Modifier.weight(1f))
                                Switch(checked = settings.fillScreen, enabled = !active, onCheckedChange = { checked ->
                                    settings = settings.copy(fillScreen = checked); store.save(settings)
                                })
                            }
                            Button(onClick = { saveSettings() }, enabled = !active) { Text("Ziele speichern") }
                            Spacer(Modifier.height(2.dp))
                            NtHelp(
                                "Server-Adresse und Streamschlüssel stehen bei Twitch im Creator-Dashboard unter „Einstellungen → Stream“, bei Kick in den Stream-Einstellungen. " +
                                    "Schlüssel werden verschlüsselt auf diesem Gerät gespeichert (Android Keystore). Gesendet wird nur das Sendebild in 720p – kein Bildschirm, keine Prüfvorschau. " +
                                    "Bei Twitch und Kick gleichzeitig verdoppelt sich die Upload-Bandbreite.",
                                fontSize = 11.sp,
                                color = NtMuted
                            )
                        }
                    }
                }

                NtCollapsible(key = "set_lizenz", title = "Lizenz-Filter", icon = Icons.Default.Tune, summary = if (settings.onlyPublicDomain) "Nur gemeinfrei" else "Alle freigegebenen", initiallyOpen = false, accent = NtAccent) {
                    val counts = remember(settings.onlyPublicDomain) {
                        runCatching {
                            val list = com.quoterbackflip.nighttv.data.AppDataStore(context).loadCatalog().filter {
                                it.workflowArea == com.quoterbackflip.nighttv.model.WorkflowArea.SEND_LIST &&
                                    com.quoterbackflip.nighttv.data.RightsGate.canPlay(it)
                            }
                            list.size to list.count { com.quoterbackflip.nighttv.live.LicenseFilter.isPublicDomain(it) }
                        }.getOrDefault(0 to 0)
                    }
                    Card(
                        colors = CardDefaults.cardColors(containerColor = NtSurfaceHi),
                        border = BorderStroke(1.dp, NtStroke),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text("Nur gemeinfreie Videos senden", fontWeight = FontWeight.SemiBold, fontSize = 15.sp, modifier = Modifier.weight(1f))
                                Switch(checked = settings.onlyPublicDomain, enabled = !active, onCheckedChange = { checked ->
                                    settings = settings.copy(onlyPublicDomain = checked); store.save(settings)
                                })
                            }
                            Text("${counts.second} von ${counts.first} freigegebenen Videos sind gemeinfrei", fontSize = 13.sp, color = NtAccent)
                            NtHelp(
                                "Gemeinfrei heißt: Public Domain, CC0 oder Werke von US-Behörden (NASA, FedFlix). " +
                                    "Videos mit CC BY / BY-SA oder ohne klare Lizenz werden nur übersprungen, nicht gelöscht – Schalter aus, und alles läuft wieder. " +
                                    "Gilt ab dem nächsten Live-Start.",
                                fontSize = 11.sp,
                                color = NtMuted
                            )
                        }
                    }
                }

                NtCollapsible(key = "set_chat", title = "Chat & Zuschauer", icon = Icons.Default.Forum, summary = listOfNotNull(chatSettings.twitchChannel.takeIf { it.isNotBlank() }?.let { "Twitch #$it" }, chatSettings.kickChannel.takeIf { it.isNotBlank() }?.let { "Kick $it" }).joinToString(" · ").ifBlank { "Kein Chat verbunden" }, initiallyOpen = false, accent = NtAccent) {
                    // --- Zuschauer-Abstimmung -------------------------------------------------
                    Card(
                        colors = CardDefaults.cardColors(containerColor = NtSurfaceHi),
                        border = BorderStroke(1.dp, NtStroke),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text("Zuschauer-Abstimmung", fontWeight = FontWeight.SemiBold, fontSize = 16.sp, modifier = Modifier.weight(1f))
                                Switch(checked = chatSettings.pollEnabled, enabled = !active, onCheckedChange = { checked ->
                                    chatSettings = chatSettings.copy(pollEnabled = checked); chatStore.save(chatSettings)
                                })
                            }
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text("!wunsch nur für Mods", fontSize = 13.sp, modifier = Modifier.weight(1f))
                                Switch(checked = chatSettings.modCommandsOnly, enabled = !active, onCheckedChange = { checked ->
                                    chatSettings = chatSettings.copy(modCommandsOnly = checked); chatStore.save(chatSettings)
                                })
                            }
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text("Begrüßungs-Bot (neuester Zuschauer, max. alle 5 Min.)", fontSize = 13.sp, modifier = Modifier.weight(1f))
                                Switch(checked = chatSettings.greetEnabled, enabled = !active, onCheckedChange = { checked ->
                                    chatSettings = chatSettings.copy(greetEnabled = checked); chatStore.save(chatSettings)
                                })
                            }
                            OutlinedTextField(
                                value = chatSettings.twitchChannel,
                                onValueChange = { chatSettings = chatSettings.copy(twitchChannel = it); chatStore.save(chatSettings) },
                                label = { Text("Twitch-Kanalname") },
                                singleLine = true,
                                enabled = !active,
                                modifier = Modifier.fillMaxWidth()
                            )
                            OutlinedTextField(
                                value = chatSettings.kickChannel,
                                onValueChange = { chatSettings = chatSettings.copy(kickChannel = it); chatStore.save(chatSettings) },
                                label = { Text("Kick-Kanalname oder Chatroom-ID") },
                                singleLine = true,
                                enabled = !active,
                                modifier = Modifier.fillMaxWidth()
                            )
                            NtHelp(
                                "Gesendet wird in Themenblöcken zu je 3 Videos. In den letzten 10 Minuten des letzten Videos eines Blocks stehen oben rechts drei Themen zur Wahl – " +
                                    "Zuschauer tippen 1, 2 oder 3, das Gewinnerthema läuft als nächster Block. In der letzten Minute erscheint „Gleich im Programm“. " +
                                    "Chat-Befehle: !wunsch Thema (neues Thema wünschen – die App sucht Videos, du prüfst sie, danach laufen sie als Nächstes), " +
                                    "Umfrage: 3 Minuten nach Clipbeginn fragt das Bild 5 Minuten lang „Wie findest du das Video?“ – !top, !neutral oder !flop (auch mit Punkt). Die Bewertung wird nur erfasst (Sendeliste → „Schlechteste zuerst“), sie ändert nicht, wie oft ein Video läuft. !skip: Clip überspringen. " +
                                    "!skip: zwei verschiedene Zuschauer (Twitch und Kick zählen zusammen) oder ein Mod sofort – im Bild wird es nicht beworben. " +
                                    "„!wunsch nur für Mods“: Wünsche nehmen dann nur Moderatoren und du selbst an. " +
                                    "Der Begrüßungs-Bot zeigt höchstens alle 5 Minuten „Willkommen, Name!“ im Bild – für die Person, die zuletzt zum ersten Mal geschrieben hat. " +
                                    "Deine eigenen Nachrichten zählen für die Begrüßung nicht – zum Testen ein zweites Konto nehmen oder „Begrüßung testen“. " +
                                    "Der Chat wird nur gelesen, die App schreibt nichts hinein. Falls Kick den Kanalnamen blockiert, trag die Chatroom-ID (nur Ziffern) ein.",
                                fontSize = 11.sp,
                                color = NtMuted
                            )
                        }
                    }
                }

                NtCollapsible(key = "set_reaction", title = "Reaktions-Bot (KI)", icon = Icons.Default.AutoAwesome, summary = "Damals & heute – Einordnung im Bild", initiallyOpen = false, accent = NtAccent) {
                    val reactionStore = remember(context) { com.quoterbackflip.nighttv.live.ReactionSettingsStore(context) }
                    var reaction by remember { mutableStateOf(reactionStore.load()) }
                    var reactionKeyInput by remember { mutableStateOf("") }
                    var intervalInput by remember { mutableStateOf(reaction.intervalMinutes.toString()) }
                    var limitInput by remember { mutableStateOf(reaction.dailyLimit.toString()) }
                    var usedToday by remember { mutableStateOf(reactionStore.usedToday()) }
                    LaunchedEffect(active) { while (true) { usedToday = reactionStore.usedToday(); delay(10_000) } }
                    fun saveReaction(next: com.quoterbackflip.nighttv.live.ReactionSettings) { reaction = next; reactionStore.save(next) }
                    Card(
                        colors = CardDefaults.cardColors(containerColor = NtSurfaceHi),
                        border = BorderStroke(1.dp, NtStroke),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text("Reaktions-Bot", fontWeight = FontWeight.SemiBold, fontSize = 16.sp, modifier = Modifier.weight(1f))
                                Switch(checked = reaction.enabled, enabled = !active, onCheckedChange = { checked -> saveReaction(reaction.copy(enabled = checked)) })
                            }
                            Text(
                                when {
                                    reaction.apiKey.isBlank() -> "Kein API-Schlüssel gespeichert"
                                    else -> "✓ Schlüssel gespeichert · heute $usedToday von ${reaction.dailyLimit} Anfragen"
                                },
                                fontSize = 13.sp, color = if (reaction.apiKey.isBlank()) NtWarn else NtSuccess
                            )
                            OutlinedTextField(
                                value = reactionKeyInput,
                                onValueChange = { reactionKeyInput = it.trim() },
                                label = { Text(if (reaction.apiKey.isBlank()) "Gemini-API-Schlüssel" else "Neuer Gemini-API-Schlüssel (optional)") },
                                singleLine = true,
                                enabled = !active,
                                visualTransformation = PasswordVisualTransformation(),
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                                modifier = Modifier.fillMaxWidth()
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                OutlinedTextField(
                                    value = intervalInput,
                                    onValueChange = { intervalInput = it.filter(Char::isDigit).take(2) },
                                    label = { Text("Alle … Min.") },
                                    singleLine = true,
                                    enabled = !active,
                                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                    modifier = Modifier.weight(1f)
                                )
                                OutlinedTextField(
                                    value = limitInput,
                                    onValueChange = { limitInput = it.filter(Char::isDigit).take(4) },
                                    label = { Text("Tageslimit") },
                                    singleLine = true,
                                    enabled = !active,
                                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                    modifier = Modifier.weight(1f)
                                )
                            }
                            OutlinedTextField(
                                value = reaction.model,
                                onValueChange = { saveReaction(reaction.copy(model = it.trim())) },
                                label = { Text("Modell") },
                                singleLine = true,
                                enabled = !active,
                                modifier = Modifier.fillMaxWidth()
                            )
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text("Ton mitschicken (letzte 20 s)", fontSize = 13.sp, modifier = Modifier.weight(1f))
                                Switch(checked = reaction.withAudio, enabled = !active, onCheckedChange = { checked -> saveReaction(reaction.copy(withAudio = checked)) })
                            }
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Button(onClick = {
                                    saveReaction(reaction.copy(
                                        apiKey = reactionKeyInput.ifBlank { reaction.apiKey },
                                        intervalMinutes = (intervalInput.toIntOrNull() ?: reaction.intervalMinutes).coerceIn(1, 60),
                                        dailyLimit = (limitInput.toIntOrNull() ?: reaction.dailyLimit).coerceIn(1, 5000)
                                    ))
                                    reaction = reactionStore.load()
                                    reactionKeyInput = ""
                                    intervalInput = reaction.intervalMinutes.toString()
                                    limitInput = reaction.dailyLimit.toString()
                                }, enabled = !active) { Text("Speichern") }
                                if (reaction.apiKey.isNotBlank()) {
                                    OutlinedButton(onClick = { saveReaction(reaction.copy(apiKey = "", enabled = false)) }, enabled = !active) { Text("Schlüssel löschen") }
                                }
                            }
                            NtHelp(
                                "Alle paar Minuten ordnet eine KI (Google Gemini) das laufende Video oben links im Bild ein: Was zeigt es über die Gesellschaft damals, und wie ist das heute? " +
                                    "Grundlage sind Titel, Quelle und Thema, mit „Ton mitschicken“ zusätzlich die letzten 20 Sekunden Ton. Jeder dritte Kommentar stellt dem Chat eine Frage. " +
                                    "Den API-Schlüssel bekommst du kostenlos bei Google AI Studio (aistudio.google.com → „Get API key“). Im kostenlosen Kontingent kostet das nichts, Google darf die Daten dann aber zur Verbesserung nutzen. " +
                                    "Mit Abrechnung zahlst du je Anfrage einen Bruchteil eines Cents; der Ton macht den größten Teil aus. Das Tageslimit zählt Anfragen und setzt sich um Mitternacht zurück. " +
                                    "Ein- und ausschalten geht nur vor dem Live-Start. Während der Sendung holt „Kommentar testen“ sofort einen Kommentar. Alles steht im Sendeprotokoll („Kommentar: …“).",
                                fontSize = 11.sp,
                                color = NtMuted
                            )
                        }
                    }
                }

                NtCollapsible(key = "set_kick", title = "Streamtitel · Kick", icon = Icons.Default.Title, summary = "Titel automatisch je Themenblock", initiallyOpen = false, accent = NtSuccess) {
                    // --- Streamtitel automatisch (Kick) ---------------------------------------------
                    val kickAuthStore = remember(context) { com.quoterbackflip.nighttv.live.KickAuthStore(context) }
                    var kickAuth by remember { mutableStateOf(kickAuthStore.load()) }
                    var kickLoginUrl by remember { mutableStateOf<String?>(null) }
                    var kickAuthMessage by remember { mutableStateOf("") }
                    Card(
                        colors = CardDefaults.cardColors(containerColor = NtSurfaceHi),
                        border = BorderStroke(1.dp, NtStroke),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text("Streamtitel automatisch (Kick)", fontWeight = FontWeight.SemiBold, fontSize = 16.sp, modifier = Modifier.weight(1f))
                                Switch(checked = kickAuth.enabled, onCheckedChange = { checked ->
                                    kickAuth = kickAuth.copy(enabled = checked); kickAuthStore.save(kickAuth)
                                })
                            }
                            Text(
                                if (kickAuth.loggedIn) "✓ Bei Kick angemeldet" else "Nicht angemeldet",
                                fontSize = 13.sp, color = if (kickAuth.loggedIn) NtSuccess else NtWarn
                            )
                            OutlinedTextField(
                                value = kickAuth.template,
                                onValueChange = { kickAuth = kickAuth.copy(template = it.take(140)); kickAuthStore.save(kickAuth) },
                                label = { Text("Titel-Vorlage für Kick und Twitch ({thema}, {titel})") },
                                modifier = Modifier.fillMaxWidth()
                            )
                            OutlinedTextField(
                                value = kickAuth.clientId,
                                onValueChange = { kickAuth = kickAuth.copy(clientId = it.trim()); kickAuthStore.save(kickAuth) },
                                label = { Text("Kick Client-ID") }, singleLine = true, modifier = Modifier.fillMaxWidth()
                            )
                            OutlinedTextField(
                                value = kickAuth.clientSecret,
                                onValueChange = { kickAuth = kickAuth.copy(clientSecret = it.trim()); kickAuthStore.save(kickAuth) },
                                label = { Text("Kick Client-Secret") }, singleLine = true,
                                visualTransformation = PasswordVisualTransformation(),
                                modifier = Modifier.fillMaxWidth()
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Button(
                                    onClick = { kickLoginUrl = com.quoterbackflip.nighttv.live.KickTitleUpdater.buildLoginUrl(context, kickAuth.clientId) },
                                    enabled = kickAuth.configured
                                ) { Text(if (kickAuth.loggedIn) "Neu anmelden" else "Bei Kick anmelden") }
                                if (kickAuth.loggedIn) {
                                    OutlinedButton(onClick = {
                                        com.quoterbackflip.nighttv.live.KickTitleUpdater.logout(context); kickAuth = kickAuthStore.load(); kickAuthMessage = "Abgemeldet."
                                    }) { Text("Abmelden") }
                                }
                            }
                            // Ausweg, wenn das eingebettete Fenster nicht lädt: im normalen Browser anmelden und die Adresse zurückkopieren.
                            var browserUrl by remember { mutableStateOf("") }
                            var pasted by remember { mutableStateOf("") }
                            TextButton(
                                onClick = {
                                    val url = com.quoterbackflip.nighttv.live.KickTitleUpdater.buildLoginUrl(context, kickAuth.clientId)
                                    browserUrl = url
                                    runCatching { context.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(url))) }
                                },
                                enabled = kickAuth.configured
                            ) { Text("Fenster lädt nicht? Im Browser anmelden") }
                            if (browserUrl.isNotBlank()) {
                                Text(
                                    "Im Browser anmelden und „Erlauben“ tippen. Danach zeigt der Browser eine Fehlerseite (localhost) – das ist richtig. " +
                                        "Die komplette Adresse aus der Adresszeile kopieren (beginnt mit http://localhost/nighttv-callback?code=…) und hier einfügen:",
                                    fontSize = 11.sp, color = NtMuted
                                )
                                OutlinedTextField(
                                    value = pasted,
                                    onValueChange = { pasted = it.trim() },
                                    label = { Text("Adresse aus dem Browser") },
                                    singleLine = true,
                                    modifier = Modifier.fillMaxWidth()
                                )
                                Button(
                                    onClick = {
                                        kickAuthMessage = "Melde an …"
                                        com.quoterbackflip.nighttv.live.KickTitleUpdater.finishLogin(context, pasted) { error ->
                                            kickAuth = kickAuthStore.load()
                                            kickAuthMessage = error ?: "Angemeldet – der Titel wird ab dem nächsten Themenblock gesetzt."
                                            if (error == null) { browserUrl = ""; pasted = "" }
                                        }
                                    },
                                    enabled = pasted.contains("code=")
                                ) { Text("Anmeldung abschließen") }
                            }
                            if (kickAuthMessage.isNotBlank()) Text(kickAuthMessage, fontSize = 12.sp, color = NtText2)
                            NtHelp(
                                "Einmalig: Auf kick.com → Einstellungen → Developer eine App anlegen. Als Redirect-URL genau " +
                                    "${com.quoterbackflip.nighttv.live.KickTitleUpdater.REDIRECT_URI} eintragen, die Berechtigungen „Kanal lesen“ und „Kanal schreiben“ " +
                                    "(channel:read, channel:write) wählen, dann Client-ID und Client-Secret hier einfügen und anmelden. " +
                                    "Der Titel wird bei jedem neuen Themenblock geändert, höchstens alle 2 Minuten.",
                                fontSize = 11.sp, color = NtMuted
                            )
                        }
                    }
                    kickLoginUrl?.let { url ->
                        KickLoginDialog(
                            loginUrl = url,
                            onRedirect = { redirect ->
                                kickLoginUrl = null
                                kickAuthMessage = "Melde an …"
                                com.quoterbackflip.nighttv.live.KickTitleUpdater.finishLogin(context, redirect) { error ->
                                    kickAuth = kickAuthStore.load()
                                    kickAuthMessage = error ?: "Angemeldet – der Titel wird ab dem nächsten Themenblock gesetzt."
                                }
                            },
                            onDismiss = { kickLoginUrl = null }
                        )
                    }
                }

                NtCollapsible(key = "set_twitch", title = "Streamtitel · Twitch", icon = Icons.Default.Title, summary = "Titel, Kategorie und Tags je Themenblock", initiallyOpen = false, accent = NtInfo) {
                    // --- Streamtitel automatisch (Twitch) -------------------------------------------
                    val twitchAuthStore = remember(context) { com.quoterbackflip.nighttv.live.TwitchAuthStore(context) }
                    var twitchAuth by remember { mutableStateOf(twitchAuthStore.load()) }
                    var twitchCode by remember { mutableStateOf<com.quoterbackflip.nighttv.live.TwitchTitleUpdater.DeviceCode?>(null) }
                    var twitchAuthMessage by remember { mutableStateOf("") }
                    Card(
                        colors = CardDefaults.cardColors(containerColor = NtSurfaceHi),
                        border = BorderStroke(1.dp, NtStroke),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text("Streamtitel automatisch (Twitch)", fontWeight = FontWeight.SemiBold, fontSize = 16.sp, modifier = Modifier.weight(1f))
                                Switch(checked = twitchAuth.enabled, onCheckedChange = { checked ->
                                    twitchAuth = twitchAuth.copy(enabled = checked); twitchAuthStore.save(twitchAuth)
                                })
                            }
                            Text(
                                if (twitchAuth.loggedIn) "✓ Bei Twitch angemeldet als ${twitchAuth.login}" else "Nicht angemeldet",
                                fontSize = 13.sp, color = if (twitchAuth.loggedIn) NtSuccess else NtWarn
                            )
                            OutlinedTextField(
                                value = twitchAuth.clientId,
                                onValueChange = { twitchAuth = twitchAuth.copy(clientId = it.trim()); twitchAuthStore.save(twitchAuth) },
                                label = { Text("Twitch Client-ID") }, singleLine = true, modifier = Modifier.fillMaxWidth()
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Button(
                                    onClick = {
                                        twitchAuthMessage = "Hole Code von Twitch …"
                                        com.quoterbackflip.nighttv.live.TwitchTitleUpdater.startLogin(
                                            context,
                                            onCode = { code ->
                                                twitchCode = code
                                                twitchAuthMessage = "Bestätige auf Twitch den Code ${code.userCode}."
                                                runCatching { context.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(code.verificationUri))) }
                                            },
                                            done = { error ->
                                                twitchCode = null
                                                twitchAuth = twitchAuthStore.load()
                                                twitchAuthMessage = error?.let { "Anmeldung fehlgeschlagen: $it" } ?: "Angemeldet – der Titel wird ab dem nächsten Themenblock gesetzt."
                                            }
                                        )
                                    },
                                    enabled = twitchAuth.clientId.isNotBlank() && twitchCode == null
                                ) { Text(if (twitchAuth.loggedIn) "Neu anmelden" else "Bei Twitch anmelden") }
                                if (twitchCode != null) {
                                    OutlinedButton(onClick = { com.quoterbackflip.nighttv.live.TwitchTitleUpdater.cancelLogin(); twitchCode = null; twitchAuthMessage = "Abgebrochen." }) { Text("Abbrechen") }
                                } else if (twitchAuth.loggedIn) {
                                    OutlinedButton(onClick = {
                                        com.quoterbackflip.nighttv.live.TwitchTitleUpdater.logout(context); twitchAuth = twitchAuthStore.load(); twitchAuthMessage = "Abgemeldet."
                                    }) { Text("Abmelden") }
                                }
                            }
                            twitchCode?.let { code ->
                                Text("Code: ${code.userCode}", fontWeight = FontWeight.Bold, fontSize = 22.sp, color = NtAccent)
                                Text("Der Browser öffnet twitch.tv/activate – dort anmelden, Code bestätigen und „Autorisieren“ tippen. Danach zurück in die App, sie merkt es von selbst.", fontSize = 11.sp, color = NtMuted)
                            }
                            if (twitchAuth.loggedIn) {
                                TextButton(onClick = {
                                    twitchAuthMessage = "Sende Testtitel …"
                                    val kickTemplate = com.quoterbackflip.nighttv.live.KickAuthStore(context).load().template
                                    val title = com.quoterbackflip.nighttv.live.KickTitleUpdater.render(kickTemplate, "Weltraum", "Testvideo")
                                    com.quoterbackflip.nighttv.live.TwitchTitleUpdater.sendNow(context, title, "Weltraum") { line -> twitchAuthMessage = line }
                                }) { Text("Titel jetzt testen (Thema Weltraum)") }
                            }
                            if (twitchAuthMessage.isNotBlank()) Text(twitchAuthMessage, fontSize = 12.sp, color = NtText2)
                            NtHelp(
                                "Einmalig: Auf dev.twitch.tv/console eine Anwendung registrieren – OAuth-Redirect-URL http://localhost, " +
                                    "Kategorie z. B. „Broadcaster Suite“, Clienttyp „Öffentlich“ (Public). Die Client-ID hier einfügen und anmelden. " +
                                    "Es wird kein Client-Secret gebraucht. Die Titel-Vorlage steht oben im Kick-Bereich und gilt für beide. " +
                                    "Bei jedem Themenblock wechseln auch Kategorie (z. B. Weltraum → Science & Technology, Tiere → Animals, Musik → Music, sonst Just Chatting) und Tags.",
                                fontSize = 11.sp, color = NtMuted
                            )
                        }
                    }
                }

                NtCollapsible(key = "set_auto", title = "Nachtmodus & Auto-Freigabe", icon = Icons.Default.NightsStay, summary = (if (chatSettings.nightMode) "Nachtmodus ${chatSettings.nightStartHour}–${chatSettings.nightEndHour} Uhr" else "Nachtmodus aus") + (if (chatSettings.autoApproveKick) " · Auto-Freigabe an" else ""), initiallyOpen = false, accent = NtWarn) {
                    // --- Automatik: Nachtmodus & Auto-Freigabe ------------------------------------
                    Card(
                        colors = CardDefaults.cardColors(containerColor = NtSurfaceHi),
                        border = BorderStroke(1.dp, NtStroke),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text("Automatik", fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text("Nachtmodus", fontSize = 13.sp, modifier = Modifier.weight(1f))
                                Switch(checked = chatSettings.nightMode, onCheckedChange = { checked ->
                                    chatSettings = chatSettings.copy(nightMode = checked); chatStore.save(chatSettings)
                                })
                            }
                            if (chatSettings.nightMode) {
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                                    OutlinedTextField(
                                        value = chatSettings.nightStartHour.toString(),
                                        onValueChange = { v -> v.filter(Char::isDigit).take(2).toIntOrNull()?.takeIf { it in 0..23 }?.let { chatSettings = chatSettings.copy(nightStartHour = it); chatStore.save(chatSettings) } },
                                        label = { Text("von (Uhr)") }, singleLine = true,
                                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                        modifier = Modifier.weight(1f)
                                    )
                                    OutlinedTextField(
                                        value = chatSettings.nightEndHour.toString(),
                                        onValueChange = { v -> v.filter(Char::isDigit).take(2).toIntOrNull()?.takeIf { it in 0..23 }?.let { chatSettings = chatSettings.copy(nightEndHour = it); chatStore.save(chatSettings) } },
                                        label = { Text("bis (Uhr)") }, singleLine = true,
                                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                        modifier = Modifier.weight(1f)
                                    )
                                }
                                NtHelp("Nachts laufen nur freigegebene Videos. Neue Wünsche werden angenommen und im Bild mit „kommt morgen ins Programm“ angekündigt – außer die Auto-Freigabe ist an.", fontSize = 11.sp, color = NtMuted)
                            }
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text("Auto-Freigabe sicherer Quellen (nur Kick)", fontSize = 13.sp, modifier = Modifier.weight(1f))
                                Switch(checked = chatSettings.autoApproveKick, onCheckedChange = { checked ->
                                    chatSettings = chatSettings.copy(autoApproveKick = checked); chatStore.save(chatSettings)
                                })
                            }
                            NtHelp(
                                "Gibt Kandidaten ohne dich frei und legt sie in die Sendeliste: NASA, FedFlix, Blender-Filme sowie Commons/Open-Source-Movies mit gemeinfreier, CC0- oder CC-BY-Lizenz; " +
                                    "20–150 Min., keine Filme, keine Musikvideos, keine Musik-Hinweise im Titel. Diese Videos werden NIE an Twitch gesendet. " +
                                    "Sie wurden nicht angesehen – fremde Musik oder Logos sind möglich. Das Risiko liegt bei dir.",
                                fontSize = 11.sp,
                                color = if (chatSettings.autoApproveKick) NtWarn else NtMuted
                            )
                        }
                    }
                }

            }
            LiveTabMode.MANAGER -> {
                NtSectionTitle("Wünsche aus dem Chat")
                // --- Wunschliste ---------------------------------------------------------------
                Card(
                    colors = CardDefaults.cardColors(containerColor = NtSurfaceHi),
                    border = BorderStroke(1.dp, NtStroke),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("Wunschliste aus dem Chat (${wishes.size})", fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
                        if (wishes.isEmpty()) {
                            Text("Noch keine Wünsche. Zuschauer schreiben z. B. „!wunsch Dinosaurier“.", fontSize = 12.sp, color = NtMuted)
                        }
                        wishes.forEach { wish ->
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text("${wish.topic} · von ${wish.user} (${wish.platform})", fontSize = 13.sp, modifier = Modifier.weight(1f))
                                TextButton(onClick = { viewerStore.removeWish(wish.topic); wishes = viewerStore.wishes() }) { Text("Löschen") }
                            }
                        }
                        NtHelp("Die App sucht jede Minute den ältesten Wunsch. Treffer landen im Tab „Prüfen“ mit ★. Gibst du sie frei, kommen sie automatisch in die Sendeliste und laufen als Nächstes.", fontSize = 11.sp, color = NtMuted)
                    }
                }

                NtSectionTitle("Bewertungen der Zuschauer")
                ViewerRatingsPanel()
                managerExtra()
            }
        }
    }
}

private fun formatElapsed(ms: Long): String {
    val total = (ms / 1000).coerceAtLeast(0)
    val h = total / 3600
    val m = (total / 60) % 60
    val s = total % 60
    return if (h > 0) "%d:%02d:%02d".format(h, m, s) else "%d:%02d".format(m, s)
}

/** Welche Teile der Live-Seite gezeigt werden: Sendung steuern, Einstellungen oder Manager. */
enum class LiveTabMode { LIVE, SETTINGS, MANAGER }

/** Manager: Was die Zuschauer per Umfrage bewertet haben – nur erfasst, steuert nichts. */
@Composable
fun ViewerRatingsPanel() {
    val context = LocalContext.current
    val store = remember(context) { com.quoterbackflip.nighttv.live.ViewerStore(context) }
    val catalog = remember(context) { com.quoterbackflip.nighttv.data.AppDataStore(context).loadCatalog() }
    val scores = remember { store.itemScores() }
    val topicScores = remember { store.topicScores() }
    val rated = catalog.filter { scores.containsKey(it.id) }.sortedBy { scores[it.id] ?: 0 }

    Card(
        colors = CardDefaults.cardColors(containerColor = NtSurface),
        border = BorderStroke(1.dp, NtStroke),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (rated.isEmpty() && topicScores.isEmpty()) {
                Text("Noch keine Bewertungen. Während der Sendung fragt das Bild „Wie findest du das Video?“ – die Antworten landen hier.", fontSize = 13.sp, color = NtMuted)
            }
            if (topicScores.isNotEmpty()) {
                Text("Themen", fontFamily = NtDisplay, fontWeight = FontWeight.Bold, fontSize = 15.sp)
                topicScores.entries.sortedByDescending { it.value }.forEach { (topic, score) ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(com.quoterbackflip.nighttv.live.ProgramPlanner.normalizeTopic(topic), fontSize = 13.sp, color = NtText2, modifier = Modifier.weight(1f))
                        Text(if (score > 0) "+$score" else "$score", fontSize = 13.sp, fontWeight = FontWeight.Bold, color = if (score >= 0) NtSuccess else NtDangerText)
                    }
                }
            }
            if (rated.isNotEmpty()) {
                Spacer(Modifier.height(4.dp))
                Text("Videos (schlechteste zuerst)", fontFamily = NtDisplay, fontWeight = FontWeight.Bold, fontSize = 15.sp)
                rated.take(30).forEach { item ->
                    val score = scores[item.id] ?: 0
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(item.title, fontSize = 13.sp, color = NtText, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                            Text(com.quoterbackflip.nighttv.live.ProgramPlanner.normalizeTopic(item.genre), fontSize = 11.sp, color = NtMuted)
                        }
                        Text(if (score > 0) "+$score" else "$score", fontSize = 14.sp, fontWeight = FontWeight.Bold, color = if (score >= 0) NtSuccess else NtDangerText)
                    }
                }
                NtHelp("Die Bewertung ändert nicht, wie oft ein Video läuft. Schlechte Videos entfernst du unter Sendung → Sendeliste → „Schlechteste zuerst“ → „Raus“.")
            }
        }
    }
}

