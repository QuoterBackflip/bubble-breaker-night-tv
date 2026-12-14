package com.quoterbackflip.nighttv.data

import com.quoterbackflip.nighttv.model.MediaItem
import com.quoterbackflip.nighttv.model.ProviderId
import com.quoterbackflip.nighttv.model.WorkflowArea
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class BackupPolicyTest {
    private fun item(id: String, key: String, title: String = id, area: WorkflowArea = WorkflowArea.LIBRARY) =
        MediaItem(id = id, externalKey = key, title = title, provider = ProviderId.INTERNET_ARCHIVE, source = "test", workflowArea = area)

    @Test
    fun importReplacesMatchingAndKeepsOthers() {
        val current = listOf(item("1", "a", "alt"), item("2", "b"))
        val backup = CatalogBackup(listOf(item("1", "a", "neu", WorkflowArea.SEND_LIST), item("3", "c")), setOf("x", "c"))
        val result = BackupPolicy.merge(current, setOf("y"), backup)
        assertEquals(listOf("1", "2", "3"), result.catalog.map { it.id })
        assertEquals("neu", result.catalog.first().title)
        assertEquals(WorkflowArea.SEND_LIST, result.catalog.first().workflowArea)
        assertEquals(1, result.added)
        assertEquals(1, result.replaced)
        // Importierte Einträge dürfen nicht gleichzeitig ausgeschlossen sein.
        assertEquals(setOf("x", "y"), result.rejectedKeys)
    }

    @Test
    fun importIntoEmptyLibraryRestoresEverything() {
        val backup = CatalogBackup(listOf(item("1", "a"), item("2", "b"), item("dup", "b"), item("", "z")), emptySet())
        val result = BackupPolicy.merge(emptyList(), emptySet(), backup)
        assertEquals(listOf("1", "2"), result.catalog.map { it.id })
        assertEquals(2, result.added)
        assertEquals(0, result.replaced)
    }

    @Test
    fun fileNameIsSafe() {
        assertEquals("night-tv-sicherung-202612141830.json", BackupPolicy.fileName("2026-12-14T18:30:12Z"))
        assertTrue(BackupPolicy.fileName("").endsWith(".json"))
    }
}
