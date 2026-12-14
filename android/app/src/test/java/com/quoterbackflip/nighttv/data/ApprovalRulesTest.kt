package com.quoterbackflip.nighttv.data

import com.quoterbackflip.nighttv.model.MediaItem
import com.quoterbackflip.nighttv.model.ProviderId
import com.quoterbackflip.nighttv.model.WorkflowArea
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ApprovalRulesTest {
    private val now = "2026-12-14T23:00:00Z"
    private fun nasa(title: String = "Apollo 11 Mission Film", minutes: Long = 30) = MediaItem(
        id = "n1", externalKey = "nasa:1", title = title, provider = ProviderId.NASA, source = "NASA",
        durationSeconds = minutes * 60, directMediaUrl = "https://images-assets.nasa.gov/video/a/a~mobile.mp4",
        licenseName = "NASA-Material"
    )

    @Test
    fun nasaDocIsAutoApprovedForKickOnly() {
        val item = ApprovalRules.autoApprove(nasa(), now)
        assertNotNull(item)
        item!!
        assertTrue(RightsGate.canPlay(item))
        assertTrue(item.rightsReview.kick)
        assertFalse(item.rightsReview.twitch)
        assertEquals(WorkflowArea.SEND_LIST, item.workflowArea)
        assertTrue(ApprovalRules.isAutoApproved(item))
        assertTrue(ApprovalRules.allowedOn(item, twitch = false, kick = true))
        assertFalse(ApprovalRules.allowedOn(item, twitch = true, kick = true))
    }

    @Test
    fun musicShortOrNcIsNotAutoApproved() {
        assertNull(ApprovalRules.autoApprove(nasa(title = "Space Music Concert"), now))
        assertNull(ApprovalRules.autoApprove(nasa(minutes = 5), now))
        val commonsNc = nasa().copy(provider = ProviderId.COMMONS, directMediaUrl = "https://upload.wikimedia.org/a/b.webm", licenseName = "CC BY-NC 4.0")
        assertNull(ApprovalRules.autoApprove(commonsNc, now))
        val commonsBy = commonsNc.copy(licenseName = "CC BY 4.0")
        assertNotNull(ApprovalRules.autoApprove(commonsBy, now))
    }

    @Test
    fun quickApproveMakesShortClipPlayable() {
        val item = ApprovalRules.quickApprove(nasa(minutes = 5), kick = true, twitch = true, now = now)
        assertTrue(RightsGate.canPlay(item))
    }
}
