package com.sanyamarya.nearpane

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PrefsNameTest {
    @Test fun trims() = assertEquals("Living Room", Prefs.cleanName("  Living Room \n"))

    @Test fun blankIsNull() {
        assertNull(Prefs.cleanName(""))
        assertNull(Prefs.cleanName("   "))
        assertNull(Prefs.cleanName(null))
    }

    @Test fun limitsLength() {
        val name = Prefs.cleanName("a".repeat(100))!!
        assertEquals(Prefs.MAX_NAME_LENGTH, name.length)
    }

    @Test fun noTrailingSpaceAfterTruncation() {
        val raw = "a".repeat(Prefs.MAX_NAME_LENGTH - 1) + " b"
        assertEquals("a".repeat(Prefs.MAX_NAME_LENGTH - 1), Prefs.cleanName(raw))
    }
}
