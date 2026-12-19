package com.quoterbackflip.nighttv.live

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AutoRemoveTest {
    @Test fun newVideosGetAFairChance() = assertFalse(ViewerStore.shouldRemove(0, 0, 4))
    @Test fun clearFlopIsRemoved() = assertTrue(ViewerStore.shouldRemove(1, 0, 4))
    @Test fun mixedVotesStay() = assertFalse(ViewerStore.shouldRemove(3, 1, 3))
    @Test fun mostlyNeutralStays() = assertFalse(ViewerStore.shouldRemove(0, 5, 2))
}
