package com.quoterbackflip.nighttv.ui

import android.Manifest
import android.content.Intent
import android.net.Uri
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
import androidx.compose.runtime.rememberCoroutineScope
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
import com.quoterbackflip.nighttv.live.LiveDestinationId
import com.quoterbackflip.nighttv.live.LiveDestinationSettings
import com.quoterbackflip.nighttv.live.LivePhase
import com.quoterbackflip.nighttv.live.LivePolicy
import com.quoterbackflip.nighttv.live.LiveSettingsStore
import com.quoterbackflip.nighttv.live.LiveStreamEngine
import com.quoterbackflip.nighttv.live.TwitchAccount
import com.quoterbackflip.nighttv.live.TwitchAuthClient
import com.quoterbackflip.nighttv.live.TwitchAuthPolicy
import com.quoterbackflip.nighttv.live.TwitchDeviceCode
import com.quoterbackflip.nighttv.live.TwitchPollState
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Tab „Live“: Ziele (Twitch/Kick) einrichten und das Sendebild live übertragen.
 * Gesendet wird nur die freigegebene Sendeliste mit Bauchbinde und Bumper.
 */
@Composable
fun LiveMobileTab(
    approvedCount: Int,
    shuffleEnabled: Boolean,
    showLowerThird: Boolean,
    bumperEnabled: Boolean
) {
    val context = LocalContext.current
    val store = remember(context) { LiveSettingsStore(context) }
    var settings by remember { mutableStateOf(store.load()) }
    // Eingabefelder zeigen den gespeicherten Schlüssel (verdeckt) und speichern jede gültige Eingabe sofort,
    // damit nichts verloren geht, wenn man zwischendurch in den Browser oder einen anderen Tab wechselt.
    val keyInputs = remember { mutableStateOf(settings.destinations.associate { it.id to it.streamKey }) }
    var urlInputs by remember { mutableStateOf(settings.destinations.associate { it.id to it.ingestUrl }) }
    var kbpsInput by remember { mutableStateOf(settings.videoKbps.toString()) }
    var confirmRights by remember { mutableStateOf(false) }
    var formMessage by remember { mutableStateOf("") }
    val status by LiveStreamEngine.status.collectAsState()
    val active = status.isActive

    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(active) {
        while (active) { now = System.currentTimeMillis(); delay(1000) }
    }

    val notificationLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }
    val scope = rememberCoroutineScope()
    var twitchAccount by remember { mutableStateOf(store.loadTwitchAccount()) }
    var clientIdInput by remember { mutableStateOf(twitchAccount.clientId) }
    var pendingCode by remember { mutableStateOf<TwitchDeviceCode?>(null) }
    var linkJob by remember { mutableStateOf<Job?>(null) }
    var twitchMessage by remember { mutableStateOf("") }
    var starting by remember { mutableStateOf(false) }

    fun applyTwitchKey(key: String) {
        settings = settings.copy(destinations = settings.destinations.map {
            if (it.id == LiveDestinationId.TWITCH) it.copy(enabled = true, streamKey = key, ingestUrl = it.ingestUrl.ifBlank { LiveDestinationId.TWITCH.defaultIngestUrl }) else it
        })
        store.save(settings)
        keyInputs.value = keyInputs.value + (LiveDestinationId.TWITCH to key)
    }

    fun storeAccount(account: TwitchAccount) {
        twitchAccount = account
        store.saveTwitchAccount(account)
    }

    fun connectTwitch() {
        val clientId = try { TwitchAuthPolicy.normalizeClientId(clientIdInput) } catch (error: IllegalArgumentException) {
            twitchMessage = error.message.orEmpty(); return
        }
        if (clientId.isBlank()) { twitchMessage = "Trage zuerst die Client-ID deiner Twitch-Anwendung ein."; return }
        storeAccount(twitchAccount.copy(clientId = clientId))
        linkJob?.cancel()
        linkJob = scope.launch {
            try {
                val code = withContext(Dispatchers.IO) { TwitchAuthClient.startDeviceFlow(clientId) }
                pendingCode = code
                twitchMessage = ""
                runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(code.verificationUri)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                val deadline = System.currentTimeMillis() + code.expiresInSeconds * 1000L
                var interval = code.intervalSeconds
                while (System.currentTimeMillis() < deadline) {
                    delay(interval * 1000L)
                    val (state, token) = withContext(Dispatchers.IO) { TwitchAuthClient.pollToken(clientId, code.deviceCode) }
                    when (state) {
                        TwitchPollState.OK -> {
                            val (account, key) = withContext(Dispatchers.IO) { TwitchAuthClient.accountAndKey(clientId, token!!) }
                            storeAccount(account)
                            applyTwitchKey(key)
                            twitchMessage = "Verknüpft mit „${account.displayName}“. Der Streamschlüssel ist eingetragen."
                            return@launch
                        }
                        TwitchPollState.PENDING -> Unit
                        TwitchPollState.SLOW_DOWN -> interval += 5
                        TwitchPollState.DENIED -> { twitchMessage = "Die Verbindung wurde auf Twitch abgelehnt."; return@launch }
                        TwitchPollState.EXPIRED -> { twitchMessage = "Der Code ist abgelaufen. Bitte erneut verbinden."; return@launch }
                        TwitchPollState.ERROR -> { twitchMessage = "Twitch-Anmeldung fehlgeschlagen. Bitte erneut versuchen."; return@launch }
                    }
                }
                twitchMessage = "Der Code ist abgelaufen. Bitte erneut verbinden."
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (error: Exception) {
                twitchMessage = error.message ?: "Twitch-Anmeldung fehlgeschlagen."
            } finally {
                pendingCode = null
            }
        }
    }

    fun disconnectTwitch() {
        val account = twitchAccount
        linkJob?.cancel()
        scope.launch {
            withContext(Dispatchers.IO) {
                runCatching {
                    val token = TwitchAuthClient.refresh(account.clientId, account.refreshToken)
                    TwitchAuthClient.revoke(account.clientId, token.accessToken)
                }
            }
            storeAccount(TwitchAccount(clientId = account.clientId))
            settings = settings.copy(destinations = settings.destinations.map {
                if (it.id == LiveDestinationId.TWITCH) it.copy(enabled = false, streamKey = "") else it
            })
            store.save(settings)
            keyInputs.value = keyInputs.value + (LiveDestinationId.TWITCH to "")
            twitchMessage = "Twitch-Konto getrennt."
        }
    }

    /** Vor dem Start: bei verknüpftem Konto den aktuellen Schlüssel holen. Fehler sind nicht fatal. */
    suspend fun refreshTwitchKeyIfLinked() {
        val account = twitchAccount
        if (!account.isLinked || !settings.destination(LiveDestinationId.TWITCH).enabled) return
        runCatching {
            withContext(Dispatchers.IO) {
                val token = TwitchAuthClient.refresh(account.clientId, account.refreshToken)
                TwitchAuthClient.accountAndKey(account.clientId, token.copy(refreshToken = token.refreshToken.ifBlank { account.refreshToken }))
            }
        }.onSuccess { (fresh, key) ->
            storeAccount(fresh)
            applyTwitchKey(key)
        }.onFailure { twitchMessage = it.message ?: "Twitch-Schlüssel konnte nicht aufgefrischt werden – der gespeicherte wird genutzt." }
    }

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
        // --- Status ---------------------------------------------------------
        Card(
            colors = CardDefaults.cardColors(containerColor = if (active) Color(0xFF3B0D12) else Color(0xFF131926)),
            border = BorderStroke(1.dp, if (active) Color(0xFFE5484D) else Color(0x22FFFFFF)),
            modifier = Modifier.fillMaxWidth()
        ) {
            Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                val headline = when (status.phase) {
                    LivePhase.LIVE -> "● LIVE seit ${formatElapsed(now - status.startedAtMs)}"
                    LivePhase.CONNECTING -> "Verbinde mit den Plattformen …"
                    LivePhase.ERROR -> "Live-Sendung mit Fehler beendet"
                    LivePhase.IDLE -> "Nicht live"
                }
                Text(headline, fontWeight = FontWeight.Bold, fontSize = 17.sp, color = if (active) Color(0xFFFF8A8F) else Color.White)
                if (status.currentTitle.isNotBlank()) Text("Jetzt: ${status.currentTitle}", fontSize = 13.sp, color = Color(0xFFCBD5E1))
                status.destinations.forEach { Text("${it.id.label}: ${it.state}", fontSize = 12.sp, color = Color(0xFF94A3B8)) }
                if (!active && status.message.isNotBlank()) Text(status.message, fontSize = 12.sp, color = if (status.phase == LivePhase.ERROR) Color(0xFFFCA5A5) else Color(0xFF94A3B8))
                Text("Sendeliste: $approvedCount freigegebene Videos · Bauchbinde ${if (showLowerThird) "an" else "aus"} · Bumper ${if (bumperEnabled) "an" else "aus"} · ${if (shuffleEnabled) "Zufall" else "der Reihe nach"}", fontSize = 11.sp, color = Color(0xFF64748B))
            }
        }

        if (!active) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Checkbox(checked = confirmRights, onCheckedChange = { confirmRights = it })
                Text("Ich bestätige, dass jedes Video der Sendeliste samt Musik- und Drittrechten auf den gewählten Plattformen gesendet werden darf.", fontSize = 12.sp, color = Color(0xFFCBD5E1))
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
                        starting = true
                        scope.launch {
                            refreshTwitchKeyIfLinked()
                            try {
                                LiveStreamEngine.start(context, settings, shuffleEnabled, showLowerThird, bumperEnabled)
                                formMessage = ""
                            } catch (error: IllegalArgumentException) {
                                formMessage = error.message ?: "Live-Start nicht möglich."
                            } finally {
                                starting = false
                            }
                        }
                    },
                    enabled = approvedCount > 0 && !starting,
                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFC8FA72), contentColor = Color(0xFF0D121C))
                ) { Text("Live gehen", fontWeight = FontWeight.Bold) }
            } else {
                OutlinedButton(onClick = { LiveStreamEngine.skip() }) { Text("Nächster Clip") }
                Button(
                    onClick = { LiveStreamEngine.stop() },
                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFE5484D))
                ) { Text("Live beenden") }
            }
        }
        if (formMessage.isNotBlank()) Text(formMessage, fontSize = 12.sp, color = Color(0xFFFBBF24))

        // --- Ziele ------------------------------------------------------------
        settings.destinations.forEach { destination ->
            Card(
                colors = CardDefaults.cardColors(containerColor = Color(0xFF131926)),
                border = BorderStroke(1.dp, Color(0x22FFFFFF)),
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
                    if (destination.id == LiveDestinationId.TWITCH) {
                        TwitchAccountSection(
                            account = twitchAccount,
                            clientIdInput = clientIdInput,
                            onClientIdChange = { clientIdInput = it },
                            pendingCode = pendingCode,
                            message = twitchMessage,
                            enabled = !active,
                            onConnect = { connectTwitch() },
                            onCancel = { linkJob?.cancel(); pendingCode = null; twitchMessage = "Verbindung abgebrochen." },
                            onOpenActivation = { uri -> runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(uri))) } },
                            onDisconnect = { disconnectTwitch() }
                        )
                    }
                    OutlinedTextField(
                        value = urlInputs[destination.id].orEmpty(),
                        onValueChange = { typed ->
                            urlInputs = urlInputs + (destination.id to typed)
                            val url = runCatching { LivePolicy.normalizeIngestUrl(typed) }.getOrNull()
                            if (url != null && url.isNotBlank()) updateDestination(destination.id) { it.copy(ingestUrl = url) }
                        },
                        label = { Text("Server-Adresse") },
                        placeholder = { Text(if (destination.id == LiveDestinationId.KICK) "rtmps://….live-video.net/app" else "rtmp://live.twitch.tv/app") },
                        singleLine = true,
                        enabled = !active,
                        textStyle = androidx.compose.ui.text.TextStyle(fontFamily = FontFamily.Monospace, fontSize = 13.sp),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                        modifier = Modifier.fillMaxWidth()
                    )
                    OutlinedTextField(
                        value = keyInputs.value[destination.id].orEmpty(),
                        onValueChange = { typed ->
                            keyInputs.value = keyInputs.value + (destination.id to typed)
                            val key = runCatching { LivePolicy.normalizeStreamKey(typed) }.getOrNull()
                            if (key != null && key.isNotBlank()) updateDestination(destination.id) { it.copy(streamKey = key) }
                        },
                        label = { Text("Streamschlüssel") },
                        supportingText = {
                            val typed = keyInputs.value[destination.id].orEmpty().trim()
                            val valid = typed.isEmpty() || runCatching { LivePolicy.normalizeStreamKey(typed) }.isSuccess
                            Text(
                                when {
                                    !valid -> "Ungültig: mind. 8 Zeichen, nur Buchstaben, Ziffern und _ - . ? = &"
                                    destination.streamKey.isNotBlank() -> "Gespeichert ${LivePolicy.maskKey(destination.streamKey)}"
                                    else -> "Wird automatisch verschlüsselt gespeichert."
                                },
                                color = if (valid) Color(0xFF94A3B8) else Color(0xFFFCA5A5)
                            )
                        },
                        singleLine = true,
                        enabled = !active,
                        visualTransformation = PasswordVisualTransformation(),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                        modifier = Modifier.fillMaxWidth()
                    )
                    if (destination.streamKey.isNotBlank() && !active) {
                        TextButton(onClick = { updateDestination(destination.id) { it.copy(streamKey = "") }; keyInputs.value = keyInputs.value + (destination.id to ""); formMessage = "Schlüssel für ${destination.id.label} gelöscht." }) {
                            Text("Schlüssel löschen")
                        }
                    }
                }
            }
        }

        Card(
            colors = CardDefaults.cardColors(containerColor = Color(0xFF131926)),
            border = BorderStroke(1.dp, Color(0x22FFFFFF)),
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
                Button(onClick = { saveSettings() }, enabled = !active) { Text("Ziele speichern") }
                Spacer(Modifier.height(2.dp))
                Text(
                    "Server-Adresse und Streamschlüssel stehen bei Twitch im Creator-Dashboard unter „Einstellungen → Stream“, bei Kick in den Stream-Einstellungen. " +
                        "Schlüssel werden verschlüsselt auf diesem Gerät gespeichert (Android Keystore). Gesendet wird nur das Sendebild in 720p – kein Bildschirm, keine Prüfvorschau. " +
                        "Bei Twitch und Kick gleichzeitig verdoppelt sich die Upload-Bandbreite.",
                    fontSize = 11.sp,
                    color = Color(0xFF94A3B8)
                )
            }
        }

        if (status.log.isNotEmpty()) {
            Card(
                colors = CardDefaults.cardColors(containerColor = Color(0xFF0D121C)),
                border = BorderStroke(1.dp, Color(0x22FFFFFF)),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(Modifier.padding(12.dp)) {
                    Text("Sendeprotokoll", fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                    Spacer(Modifier.width(4.dp))
                    status.log.reversed().take(20).forEach {
                        Text(it, fontSize = 11.sp, fontFamily = FontFamily.Monospace, color = Color(0xFF94A3B8))
                    }
                }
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

@Composable
private fun TwitchAccountSection(
    account: TwitchAccount,
    clientIdInput: String,
    onClientIdChange: (String) -> Unit,
    pendingCode: TwitchDeviceCode?,
    message: String,
    enabled: Boolean,
    onConnect: () -> Unit,
    onCancel: () -> Unit,
    onOpenActivation: (String) -> Unit,
    onDisconnect: () -> Unit
) {
    Card(
        colors = CardDefaults.cardColors(containerColor = Color(0xFF0D121C)),
        border = BorderStroke(1.dp, Color(0x33A78BFA)),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (account.isLinked) {
                Text("Verknüpft mit Twitch-Konto „${account.displayName.ifBlank { account.login }}“", fontWeight = FontWeight.SemiBold, fontSize = 13.sp, color = Color(0xFFC8FA72))
                Text("Der Streamschlüssel wird automatisch geholt und vor jedem „Live gehen“ aufgefrischt.", fontSize = 11.sp, color = Color(0xFF94A3B8))
                OutlinedButton(onClick = onDisconnect, enabled = enabled) { Text("Trennen") }
            } else if (pendingCode != null) {
                Text("Öffne twitch.tv/activate, melde dich an und gib diesen Code ein:", fontSize = 12.sp, color = Color(0xFFCBD5E1))
                Text(pendingCode.userCode, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold, fontSize = 26.sp, color = Color(0xFFC8FA72))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = { onOpenActivation(pendingCode.verificationUri) }) { Text("Twitch öffnen") }
                    OutlinedButton(onClick = onCancel) { Text("Abbrechen") }
                }
            } else {
                Text("Konto verknüpfen (optional): Der Schlüssel wird dann automatisch eingetragen.", fontSize = 12.sp, color = Color(0xFFCBD5E1))
                OutlinedTextField(
                    value = clientIdInput,
                    onValueChange = { onClientIdChange(it.trim().take(40)) },
                    label = { Text("Client-ID deiner Twitch-Anwendung") },
                    singleLine = true,
                    enabled = enabled,
                    textStyle = androidx.compose.ui.text.TextStyle(fontFamily = FontFamily.Monospace, fontSize = 13.sp),
                    modifier = Modifier.fillMaxWidth()
                )
                Button(onClick = onConnect, enabled = enabled) { Text("Mit Twitch verbinden") }
                Text(
                    "Client-ID: auf dev.twitch.tv/console/apps eine Anwendung registrieren (OAuth-Redirect-URL http://localhost, Kategorie „Broadcaster Suite“, Client-Typ „Öffentlich“). " +
                        "Ein Client-Secret wird nicht gebraucht. Angefragt wird nur „Streamschlüssel lesen“.",
                    fontSize = 11.sp,
                    color = Color(0xFF94A3B8)
                )
            }
            if (message.isNotBlank()) Text(message, fontSize = 12.sp, color = Color(0xFFFBBF24))
        }
    }
}
