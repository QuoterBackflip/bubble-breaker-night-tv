package com.quoterbackflip.nighttv.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.quoterbackflip.nighttv.data.ApprovalRules
import com.quoterbackflip.nighttv.data.RightsGate
import com.quoterbackflip.nighttv.live.ProgramPlanner
import com.quoterbackflip.nighttv.model.MediaItem

/**
 * Schnellprüfung: ein Kandidat pro Bildschirm. Ansehen/anhören, dann mit einem Tipp
 * freigeben (direkt in die Sendeliste), ablehnen oder auf später schieben.
 */
@Composable
fun QuickReviewScreen(
    queue: List<MediaItem>,
    /** Gibt null zurück, wenn freigegeben – sonst den Grund, warum es nicht ging. */
    onApprove: (item: MediaItem, topic: String, kick: Boolean, twitch: Boolean) -> String?,
    onReject: (MediaItem) -> Unit,
    onClose: () -> Unit
) {
    var skipped by remember { mutableStateOf(setOf<String>()) }
    var done by remember { mutableIntStateOf(0) }
    var approveError by remember { mutableStateOf<Pair<String, String>?>(null) }
    val remaining = queue.filter { it.id !in skipped }
    // Zuschauerwünsche zuerst.
    val item = remaining.sortedByDescending { it.wishBy.isNotBlank() }.firstOrNull()

    Column(modifier = Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
            Text("Schnellprüfung · noch ${remaining.size} · erledigt $done", fontWeight = FontWeight.SemiBold, fontSize = 15.sp, modifier = Modifier.weight(1f))
            TextButton(onClick = onClose) { Text("Beenden") }
        }
        if (item == null) {
            Text(
                if (queue.isEmpty()) "Keine Kandidaten zu prüfen." else "Alle durch. Übersprungene kommen beim nächsten Start wieder.",
                color = Color(0xFF94A3B8), fontSize = 13.sp
            )
            Button(onClick = onClose) { Text("Zurück zur Liste") }
            return@Column
        }

        val previewUrl = RightsGate.resolvePlayableStreamUrl(item)
        VideoPlayerBox(streamUrl = previewUrl, streamTitle = item.title, autoPlay = false)
        if (previewUrl.isBlank()) {
            Text("Dieses Video hat keine Datei, die am Handy läuft (z. B. altes .ogv-Format). Kann nicht gesendet werden – bitte ablehnen.", fontSize = 12.sp, color = Color(0xFFFCA5A5))
        }

        Column(
            modifier = Modifier.weight(1f).verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            if (item.wishBy.isNotBlank()) Text("★ Zuschauerwunsch von ${item.wishBy}", color = Color(0xFFC8FA72), fontSize = 13.sp)
            Text(item.title, fontWeight = FontWeight.SemiBold, fontSize = 16.sp, maxLines = 3, overflow = TextOverflow.Ellipsis)
            Text(
                "${item.source} · ${item.durationSeconds / 60} Min. · ${item.licenseName.ifBlank { "Lizenz unklar" }}",
                fontSize = 12.sp, color = Color(0xFF94A3B8)
            )
            var topic by remember(item.id) { mutableStateOf(ProgramPlanner.normalizeTopic(item.genre)) }
            OutlinedTextField(value = topic, onValueChange = { topic = it.take(40) }, label = { Text("Thema") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            ApprovalRules.autoBlockReason(item)?.let { reason ->
                Text("Keine Auto-Freigabe, weil: $reason", fontSize = 11.sp, color = Color(0xFFFBBF24))
            }
            if (item.safeStreamNote.isNotBlank()) Text(item.safeStreamNote, fontSize = 11.sp, color = Color(0xFFFDE68A))
            Card(
                colors = CardDefaults.cardColors(containerColor = Color(0xFF131926)),
                border = BorderStroke(1.dp, Color(0x22FFFFFF))
            ) {
                Text(
                    "Mit „Freigeben“ bestätigst du: angesehen und angehört, keine fremde Musik, Logos oder Aufnahmen, die nicht gesendet werden dürfen.",
                    fontSize = 11.sp, color = Color(0xFFCBD5E1), modifier = Modifier.padding(10.dp)
                )
            }

            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                Button(
                    onClick = { val err = onApprove(item, topic, true, false); if (err == null) done += 1 else approveError = item.id to err },
                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF10B981)),
                    modifier = Modifier.weight(1f).heightIn(min = 52.dp)
                ) { Text("Freigeben · Kick", maxLines = 1) }
                OutlinedButton(
                    onClick = { val err = onApprove(item, topic, true, true); if (err == null) done += 1 else approveError = item.id to err },
                    modifier = Modifier.weight(1f).heightIn(min = 52.dp)
                ) { Text("Kick + Twitch", maxLines = 1) }
            }
            approveError?.takeIf { it.first == item.id }?.let { (_, reason) ->
                Text("Freigabe nicht möglich: $reason. Bitte ablehnen.", fontSize = 13.sp, color = Color(0xFFFCA5A5), fontWeight = FontWeight.SemiBold)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                Button(
                    onClick = { onReject(item); done += 1 },
                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFE5484D)),
                    modifier = Modifier.weight(1f).heightIn(min = 52.dp)
                ) { Text("Ablehnen", maxLines = 1) }
                OutlinedButton(
                    onClick = { skipped = skipped + item.id },
                    modifier = Modifier.weight(1f).heightIn(min = 52.dp)
                ) { Text("Später", maxLines = 1) }
            }
        }
    }
}
