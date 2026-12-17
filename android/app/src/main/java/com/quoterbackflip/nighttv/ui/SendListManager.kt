package com.quoterbackflip.nighttv.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadataRetriever
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.quoterbackflip.nighttv.data.ApprovalRules
import com.quoterbackflip.nighttv.data.RightsGate
import com.quoterbackflip.nighttv.live.ProgramPlanner
import com.quoterbackflip.nighttv.live.ViewerStore
import com.quoterbackflip.nighttv.model.MediaItem
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import java.io.File

/**
 * Vorschaubilder für Videos: ein Standbild aus dem Video selbst (bei ~20 % der Länge),
 * einmal geladen und auf dem Gerät gespeichert. Höchstens zwei gleichzeitig, um das Netz zu schonen.
 */
object Thumbnails {
    private val gate = Semaphore(2)
    private val memory = HashMap<String, Bitmap>()
    private val failed = HashSet<String>()

    suspend fun load(context: Context, item: MediaItem): Bitmap? {
        synchronized(memory) { memory[item.id]?.let { return it } }
        if (item.id in failed) return null
        val file = File(File(context.applicationContext.cacheDir, "thumbs").apply { mkdirs() }, "${item.id}.jpg")
        return withContext(Dispatchers.IO) {
            if (file.exists()) BitmapFactory.decodeFile(file.path)?.let { return@withContext remember(item.id, it) }
            val url = RightsGate.resolvePlayableStreamUrl(item)
            if (url.isBlank()) { failed += item.id; return@withContext null }
            gate.withPermit {
                val bitmap = runCatching {
                    val retriever = MediaMetadataRetriever()
                    try {
                        retriever.setDataSource(url, mapOf("User-Agent" to "NightTV/1.0"))
                        val atUs = (item.durationSeconds.coerceAtLeast(10) * 1_000_000L / 5)
                        retriever.getScaledFrameAtTime(atUs, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, 320, 180)
                            ?: retriever.getFrameAtTime(atUs, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                    } finally {
                        runCatching { retriever.release() }
                    }
                }.getOrNull()
                if (bitmap == null) { failed += item.id; null } else {
                    runCatching { file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.JPEG, 80, it) } }
                    remember(item.id, bitmap)
                }
            }
        }
    }

    private fun remember(id: String, bitmap: Bitmap): Bitmap {
        synchronized(memory) { memory[id] = bitmap }
        return bitmap
    }
}

@Composable
fun VideoThumbnail(item: MediaItem, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    var bitmap by remember(item.id) { mutableStateOf<Bitmap?>(null) }
    var tried by remember(item.id) { mutableStateOf(false) }
    LaunchedEffect(item.id) {
        bitmap = Thumbnails.load(context, item)
        tried = true
    }
    Box(
        contentAlignment = Alignment.Center,
        modifier = modifier
            .aspectRatio(16f / 9f)
            .clip(RoundedCornerShape(12.dp))
            .background(Brush.linearGradient(listOf(Color(0xFF1C2340), Color(0xFF111522))))
    ) {
        val bmp = bitmap
        if (bmp != null) {
            Image(bmp.asImageBitmap(), contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        } else {
            Text(
                if (tried) ProgramPlanner.normalizeTopic(item.genre).take(1) else "…",
                fontFamily = NtDisplay, fontWeight = FontWeight.Bold, fontSize = 22.sp, color = NtAccent.copy(alpha = 0.7f)
            )
        }
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier.align(Alignment.BottomEnd).padding(6.dp).clip(RoundedCornerShape(6.dp)).background(Color(0xCC06070D)).padding(horizontal = 6.dp, vertical = 2.dp)
        ) { Text("${item.durationSeconds / 60} Min.", fontSize = 10.sp, color = NtText, fontWeight = FontWeight.SemiBold) }
    }
}

/**
 * Sendung = Verwaltung der Sendeliste: Vorschaubilder, Thema, Chat-Bewertung, Suche, Filter, Sortierung, „Raus“.
 * Antippen öffnet eine kurze Vorschau. Gesendet wird ausschließlich über den Live-Tab.
 */
@Composable
fun SendListManagerTab(playlist: List<MediaItem>, onRemove: (MediaItem) -> Unit, currentId: String = "") {
    val context = LocalContext.current
    var topicFilter by remember { mutableStateOf<String?>(null) }
    var search by remember { mutableStateOf("") }
    var sort by remember { mutableStateOf("az") }
    var preview by remember { mutableStateOf<MediaItem?>(null) }
    val scores = remember(playlist) { ViewerStore(context).itemScores() }
    val topicCounts = remember(playlist) {
        playlist.groupingBy { ProgramPlanner.normalizeTopic(it.genre) }.eachCount().toList().sortedByDescending { it.second }
    }
    val shown = playlist
        .filter { topicFilter == null || ProgramPlanner.sameTopic(it.genre, topicFilter.orEmpty()) }
        .filter { search.isBlank() || it.title.contains(search, true) || it.source.contains(search, true) }
        .let { list ->
            when (sort) {
                "flop" -> list.sortedBy { scores[it.id] ?: 0 }
                "top" -> list.sortedByDescending { scores[it.id] ?: 0 }
                "kurz" -> list.sortedBy { it.durationSeconds }
                "auto" -> list.sortedByDescending { ApprovalRules.isAutoApproved(it) }
                else -> list.sortedBy { it.title.lowercase() }
            }
        }

    Column(verticalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxSize()) {
        Row(verticalAlignment = Alignment.Bottom) {
            Text("${playlist.size}", fontFamily = NtDisplay, fontWeight = FontWeight.Bold, fontSize = 34.sp, color = NtAccent)
            Spacer(Modifier.width(8.dp))
            Text("Videos auf Sendung · ${topicCounts.size} Themen", fontSize = 13.sp, color = NtMuted, modifier = Modifier.padding(bottom = 7.dp))
        }
        if (playlist.isEmpty()) {
            Text("Noch nichts freigegeben. Videos kommen über „Prüfen“ (oder die Auto-Freigabe) hierher.", color = NtMuted, fontSize = 13.sp)
            return@Column
        }
        OutlinedTextField(
            value = search, onValueChange = { search = it },
            label = { Text("Suchen (Titel oder Quelle)") }, singleLine = true, modifier = Modifier.fillMaxWidth()
        )
        LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            item { FilterChip(selected = topicFilter == null, onClick = { topicFilter = null }, label = { Text("Alle (${playlist.size})", maxLines = 1) }) }
            items(topicCounts) { (topic, count) ->
                FilterChip(selected = topicFilter == topic, onClick = { topicFilter = if (topicFilter == topic) null else topic }, label = { Text("$topic ($count)", maxLines = 1) })
            }
        }
        LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            items(listOf("az" to "A–Z", "flop" to "Schlechteste zuerst", "top" to "Beste zuerst", "kurz" to "Kürzeste zuerst", "auto" to "Auto-Freigaben zuerst")) { (key, label) ->
                FilterChip(selected = sort == key, onClick = { sort = key }, label = { Text(label, maxLines = 1) })
            }
        }
        // Das gerade gesendete Video beim Öffnen und bei jedem Clipwechsel in die Mitte der Liste holen.
        val listState = androidx.compose.foundation.lazy.rememberLazyListState()
        val currentIndex = shown.indexOfFirst { it.id == currentId }
        LaunchedEffect(currentId, currentIndex) {
            if (currentIndex >= 0) {
                listState.scrollToItem(currentIndex)
                val info = listState.layoutInfo
                val itemSize = info.visibleItemsInfo.firstOrNull { it.index == currentIndex }?.size ?: 0
                val viewport = info.viewportEndOffset - info.viewportStartOffset
                val shift = (viewport - itemSize) / 2
                if (currentIndex > 0 && shift > 0) listState.scrollBy(-shift.toFloat())
            }
        }
        LazyColumn(state = listState, verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth().weight(1f)) {
            items(shown, key = { it.id }) { item ->
                val score = scores[item.id] ?: 0
                val isCurrent = item.id == currentId && currentId.isNotEmpty()
                Card(
                    colors = CardDefaults.cardColors(containerColor = NtSurface),
                    border = when {
                        isCurrent -> BorderStroke(3.dp, NtAccent)
                        score <= ViewerStore.FLOP_HINT_SCORE -> BorderStroke(1.dp, NtLive.copy(alpha = 0.5f))
                        else -> BorderStroke(1.dp, NtStroke)
                    },
                    modifier = Modifier.fillMaxWidth().clickable { preview = item }
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(10.dp)) {
                        VideoThumbnail(item, Modifier.width(120.dp))
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(item.title, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            Text("${ProgramPlanner.normalizeTopic(item.genre)} · ${item.source}", fontSize = 11.sp, color = NtMuted, maxLines = 1)
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                if (isCurrent) NtPill("LÄUFT GERADE", NtAccent, dot = true)
                                if (score != 0) NtPill(if (score > 0) "+$score" else "$score", if (score > 0) NtSuccess else NtDangerText, dot = false)
                                if (ApprovalRules.isAutoApproved(item)) NtPill("AUTO · KICK", NtWarn, dot = false)
                            }
                        }
                        TextButton(onClick = { onRemove(item) }) { Text("Raus", color = NtDangerText, fontWeight = FontWeight.Bold) }
                    }
                }
            }
        }
    }

    // Kurze Vorschau zum Ansehen – unabhängig von der Live-Sendung.
    preview?.let { item ->
        Dialog(onDismissRequest = { preview = null }, properties = DialogProperties(usePlatformDefaultWidth = false)) {
            Card(
                colors = CardDefaults.cardColors(containerColor = NtSurface),
                border = BorderStroke(1.dp, NtStrokeStrong),
                modifier = Modifier.fillMaxWidth().padding(14.dp)
            ) {
                Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(item.title, fontFamily = NtDisplay, fontWeight = FontWeight.Bold, fontSize = 18.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    VideoPlayerBox(streamUrl = RightsGate.resolvePlayableStreamUrl(item), streamTitle = item.title, autoPlay = true, modifier = Modifier.heightIn(max = 260.dp))
                    Text(
                        "${ProgramPlanner.normalizeTopic(item.genre)} · ${item.source} · ${item.durationSeconds / 60} Min. · ${item.licenseName.ifBlank { "Lizenz siehe Quelle" }}",
                        fontSize = 12.sp, color = NtMuted
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedButton(onClick = { preview = null }, modifier = Modifier.weight(1f)) { Text("Schließen") }
                        OutlinedButton(onClick = { onRemove(item); preview = null }, modifier = Modifier.weight(1f)) { Text("Raus", color = NtDangerText) }
                    }
                }
            }
        }
    }
}
