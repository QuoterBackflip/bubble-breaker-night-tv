package com.quoterbackflip.nighttv.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Text
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.quoterbackflip.nighttv.R

/*
 * Night-TV Design-System „Midnight Broadcast“:
 * tiefe Tinte als Grund, leicht abgehobene Flächen, ein elektrisches Lime als Marke,
 * Rot nur für LIVE. Überschriften in Space Grotesk, Fließtext in Inter.
 */

// ---- Farben (Tokens) ------------------------------------------------------------
val NtInk = Color(0xFF06070D)          // Grund, auch dunkle Schrift auf Lime
val NtBgElevated = Color(0xFF0B0D16)   // Leisten oben/unten
val NtSurface = Color(0xFF111522)      // Karten
val NtSurfaceHi = Color(0xFF181D2D)    // hervorgehobene Karte / aktiver Eintrag
val NtStroke = Color(0x16FFFFFF)       // feine Kanten
val NtStrokeStrong = Color(0x2EFFFFFF)
val NtText = Color(0xFFF2F4F8)
val NtText2 = Color(0xFFC9CEDA)
val NtMuted = Color(0xFF8A92A6)
val NtFaint = Color(0xFF5C6478)
val NtAccent = Color(0xFFC8FA72)       // Marke: elektrisches Lime
val NtAccentSoft = Color(0x26C8FA72)
val NtLive = Color(0xFFFF4D5E)
val NtLiveText = Color(0xFFFF8C96)
val NtLiveSurface = Color(0xFF2A0D14)
val NtSuccess = Color(0xFF3DDC97)
val NtWarn = Color(0xFFFFB547)
val NtWarnSoft = Color(0xFFFFD99A)
val NtWarnSurface = Color(0xFF2A1F0E)
val NtDangerText = Color(0xFFFF9AA2)
val NtInfo = Color(0xFF6CC9FF)

// ---- Schrift ------------------------------------------------------------------
val NtDisplay = FontFamily(
    Font(R.font.nt_display_medium, FontWeight.Medium),
    Font(R.font.nt_display_bold, FontWeight.Bold),
    Font(R.font.nt_display_bold, FontWeight.SemiBold)
)
val NtBody = FontFamily(
    Font(R.font.nt_body_regular, FontWeight.Normal),
    Font(R.font.nt_body_medium, FontWeight.Medium),
    Font(R.font.nt_body_semibold, FontWeight.SemiBold),
    Font(R.font.nt_body_bold, FontWeight.Bold)
)

private val NtColorScheme = darkColorScheme(
    primary = NtAccent,
    onPrimary = NtInk,
    primaryContainer = NtAccentSoft,
    onPrimaryContainer = NtAccent,
    secondary = NtWarn,
    onSecondary = NtInk,
    // Ausgewählte Chips: Lime-Schimmer mit Lime-Schrift
    secondaryContainer = NtAccentSoft,
    onSecondaryContainer = NtAccent,
    tertiary = NtInfo,
    onTertiary = NtInk,
    background = NtInk,
    onBackground = NtText,
    surface = NtSurface,
    onSurface = NtText,
    surfaceVariant = NtSurfaceHi,
    onSurfaceVariant = NtText2,
    surfaceContainer = NtBgElevated,
    surfaceContainerHigh = NtSurfaceHi,
    surfaceContainerHighest = Color(0xFF1F2536),
    surfaceContainerLow = NtSurface,
    surfaceContainerLowest = NtInk,
    outline = NtStrokeStrong,
    outlineVariant = NtStroke,
    error = NtLive,
    onError = NtInk
)

private fun body(size: Int, weight: FontWeight = FontWeight.Normal, line: Int = (size * 1.45f).toInt()) =
    TextStyle(fontFamily = NtBody, fontSize = size.sp, fontWeight = weight, lineHeight = line.sp)

private fun display(size: Int, weight: FontWeight = FontWeight.Bold) =
    TextStyle(fontFamily = NtDisplay, fontSize = size.sp, fontWeight = weight, lineHeight = (size * 1.2f).sp, letterSpacing = (-0.2).sp)

private val NtTypography = Typography(
    displaySmall = display(30),
    headlineMedium = display(26),
    headlineSmall = display(22),
    titleLarge = display(20),
    titleMedium = display(16, FontWeight.Medium),
    titleSmall = body(14, FontWeight.SemiBold),
    bodyLarge = body(16),
    bodyMedium = body(14),
    bodySmall = body(12),
    labelLarge = body(14, FontWeight.SemiBold),
    labelMedium = body(12, FontWeight.Medium),
    labelSmall = body(11, FontWeight.Medium)
)

private val NtShapes = Shapes(
    extraSmall = RoundedCornerShape(12.dp),
    small = RoundedCornerShape(14.dp),
    medium = RoundedCornerShape(20.dp),
    large = RoundedCornerShape(26.dp),
    extraLarge = RoundedCornerShape(32.dp)
)

@Composable
fun NightTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = NtColorScheme, typography = NtTypography, shapes = NtShapes) {
        // Alle Texte ohne eigene Schrift bekommen Inter.
        androidx.compose.runtime.CompositionLocalProvider(
            androidx.compose.material3.LocalTextStyle provides NtTypography.bodyMedium,
            content = content
        )
    }
}

// ---- Bausteine ----------------------------------------------------------------

/** Abschnittsüberschrift mit kleinem Lime-Strich. */
@Composable
fun NtSectionTitle(text: String, modifier: Modifier = Modifier, trailing: (@Composable () -> Unit)? = null) {
    Row(modifier = modifier.fillMaxWidth().padding(top = 6.dp, bottom = 2.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(width = 4.dp, height = 16.dp).clip(RoundedCornerShape(2.dp)).background(NtAccent))
        Spacer(Modifier.width(8.dp))
        Text(text.uppercase(), fontFamily = NtDisplay, fontWeight = FontWeight.Bold, fontSize = 13.sp, letterSpacing = 1.2.sp, color = NtText2, modifier = Modifier.weight(1f))
        trailing?.invoke()
    }
}

/**
 * Aufklappbarer Bereich als Karte: Kopfzeile mit Symbol, Titel und Kurzinfo.
 * Inhalt bleibt unverändert – nur ein- und ausklappbar. Zustand überlebt Drehen/Tabwechsel.
 */
@Composable
fun NtCollapsible(
    key: String,
    title: String,
    icon: ImageVector,
    summary: String = "",
    initiallyOpen: Boolean = false,
    accent: Color = NtAccent,
    content: @Composable ColumnScope.() -> Unit
) {
    var open by rememberSaveable(key) { mutableStateOf(initiallyOpen) }
    val rotation by animateFloatAsState(if (open) 180f else 0f, label = "chevron")
    Card(
        colors = CardDefaults.cardColors(containerColor = NtSurface),
        border = BorderStroke(1.dp, if (open) NtStrokeStrong else NtStroke),
        shape = MaterialTheme.shapes.medium,
        modifier = Modifier.fillMaxWidth()
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.fillMaxWidth().clickable { open = !open }.padding(horizontal = 16.dp, vertical = 14.dp)
        ) {
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier.size(36.dp).clip(RoundedCornerShape(12.dp)).background(accent.copy(alpha = 0.14f))
            ) { Icon(icon, contentDescription = null, tint = accent, modifier = Modifier.size(20.dp)) }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(title, fontFamily = NtDisplay, fontWeight = FontWeight.Bold, fontSize = 16.sp, color = NtText)
                if (summary.isNotBlank()) Text(summary, fontSize = 12.sp, color = NtMuted, maxLines = 1)
            }
            Icon(Icons.Default.KeyboardArrowDown, contentDescription = if (open) "Zuklappen" else "Aufklappen", tint = NtMuted, modifier = Modifier.rotate(rotation))
        }
        AnimatedVisibility(visible = open, enter = expandVertically() + fadeIn(), exit = shrinkVertically() + fadeOut()) {
            Column(
                modifier = Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, bottom = 12.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
                content = content
            )
        }
    }
}

/** Kleine Statusmarke („LIVE“, „Online“ …). */
@Composable
fun NtPill(text: String, color: Color, dot: Boolean = true, modifier: Modifier = Modifier) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = modifier.clip(CircleShape).background(color.copy(alpha = 0.14f)).padding(horizontal = 10.dp, vertical = 4.dp)
    ) {
        if (dot) {
            Box(Modifier.size(7.dp).clip(CircleShape).background(color))
            Spacer(Modifier.width(6.dp))
        }
        Text(text, color = color, fontSize = 11.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.6.sp)
    }
}

/** Verlauf für Kopfbereiche. */
val NtHeroBrush: Brush = Brush.linearGradient(listOf(Color(0xFF1A2140), Color(0xFF111522), Color(0xFF0E1A16)))
val NtLiveBrush: Brush = Brush.linearGradient(listOf(Color(0xFF3A0F1A), Color(0xFF1C0D16), Color(0xFF111522)))

/**
 * Hilfe hinter einem kleinen runden „i“: eingeklappt nur eine Zeile, beim Antippen klappt der Text auf.
 * Gleiche Parameter wie Text(text, fontSize, color), damit Hilfetexte 1:1 umgestellt werden können.
 */
@Composable
fun NtHelp(
    text: String,
    modifier: Modifier = Modifier,
    fontSize: androidx.compose.ui.unit.TextUnit = 12.sp,
    color: Color = NtMuted,
    label: String = "Info"
) {
    var open by androidx.compose.runtime.remember { mutableStateOf(false) }
    Column(modifier.fillMaxWidth()) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.clip(CircleShape).clickable { open = !open }.padding(vertical = 4.dp, horizontal = 2.dp)
        ) {
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier.size(20.dp).clip(CircleShape).background(if (open) NtAccent else NtAccentSoft)
                    .then(Modifier.padding(0.dp))
            ) {
                Text("i", fontFamily = NtDisplay, fontWeight = FontWeight.Bold, fontSize = 12.sp, color = if (open) NtInk else NtAccent)
            }
            Spacer(Modifier.width(8.dp))
            Text(if (open) "Ausblenden" else label, fontSize = 12.sp, fontWeight = FontWeight.Medium, color = NtMuted)
        }
        AnimatedVisibility(visible = open, enter = expandVertically() + fadeIn(), exit = shrinkVertically() + fadeOut()) {
            Text(
                text,
                fontSize = fontSize,
                color = color,
                modifier = Modifier.fillMaxWidth().padding(top = 4.dp)
                    .clip(RoundedCornerShape(12.dp)).background(NtInk.copy(alpha = 0.5f)).padding(10.dp)
            )
        }
    }
}
