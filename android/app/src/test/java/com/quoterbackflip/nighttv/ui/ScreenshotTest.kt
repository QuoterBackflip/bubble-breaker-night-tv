package com.quoterbackflip.nighttv.ui

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import com.github.takahirom.roborazzi.captureRoboImage
import com.quoterbackflip.nighttv.data.AppDataStore
import com.quoterbackflip.nighttv.data.ApprovalRules
import com.quoterbackflip.nighttv.model.MediaItem
import com.quoterbackflip.nighttv.model.ProviderId
import com.quoterbackflip.nighttv.model.WorkflowArea
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Fotos der App-Oberfläche für die Design-Prüfung (nur mit -Pscreenshots). */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w393dp-h852dp-night-xxhdpi")
class ScreenshotTest {
    @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

    private fun seed() {
        val now = "2026-12-16T20:00:00Z"
        fun item(id: String, title: String, topic: String, min: Long, provider: ProviderId = ProviderId.NASA) = MediaItem(
            id = id, externalKey = "x:$id", title = title, provider = provider, source = provider.name,
            durationSeconds = min * 60, directMediaUrl = "https://images-assets.nasa.gov/video/$id/$id~mobile.mp4",
            licenseName = "NASA-Material", genre = topic
        )
        val send = listOf(
            item("a1", "Apollo 11: Die Mondlandung in Farbe", "Weltraum", 42),
            item("a2", "Leben im Korallenriff", "Meer & Ozean", 31),
            item("a3", "Sintel – Third Open Movie", "Animation & Cartoon", 24),
            item("a4", "Dampflokomotiven der 50er", "Verkehr & Reisen", 55)
        ).map { ApprovalRules.quickApprove(it, kick = true, twitch = false, now = now) }
        val review = listOf(
            item("r1", "Wie Computer rechnen lernten", "Computer & Internet", 48),
            item("r2", "Vulkane – Feuer aus der Tiefe", "Wetter & Erde", 37)
        ).map { it.copy(workflowArea = WorkflowArea.REVIEW) }
        AppDataStore(ApplicationProvider.getApplicationContext()).saveCatalog(send + review)
    }

    private fun shot(name: String) {
        compose.waitForIdle()
        compose.onRoot().captureRoboImage("build/screenshots/$name.png")
    }

    private fun tab(label: String) {
        compose.onAllNodesWithText(label, substring = true)[0].performClick()
        compose.waitForIdle()
    }

    @Test
    fun allTabs() {
        seed()
        compose.setContent { NightTvApp() }
        shot("1_suche")
        tab("Prüfen"); shot("2_pruefen")
        tab("Sendeliste"); compose.waitForIdle(); shot("3_sendeliste")
        tab("Manager"); shot("4_manager")
        tab("Live"); shot("5_live")
        compose.onNodeWithContentDescription("Einstellungen").performClick()
        compose.waitForIdle(); shot("6_einstellungen")
        compose.onAllNodesWithText("Chat & Zuschauer")[0].performClick()
        compose.waitForIdle(); shot("7_einstellungen_chat")
    }
}
