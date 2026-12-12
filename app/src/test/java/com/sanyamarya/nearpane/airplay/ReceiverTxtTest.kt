package com.sanyamarya.nearpane.airplay

import org.junit.Assert.assertEquals
import org.junit.Test

class ReceiverTxtTest {
    private fun txt(vararg entries: String): ByteArray =
        entries.fold(ByteArray(0)) { acc, e ->
            val bytes = e.toByteArray(Charsets.ISO_8859_1)
            acc + byteArrayOf(bytes.size.toByte()) + bytes
        }

    @Test fun empty() = assertEquals(emptyMap<String, String>(), Receiver.parseTxt(ByteArray(0)))

    @Test fun keyValue() =
        assertEquals(mapOf("ch" to "2", "cn" to "2,3"), Receiver.parseTxt(txt("ch=2", "cn=2,3")))

    @Test fun keyWithoutEquals() = assertEquals(mapOf("flag" to ""), Receiver.parseTxt(txt("flag")))

    @Test fun emptyValue() = assertEquals(mapOf("pk" to ""), Receiver.parseTxt(txt("pk=")))

    @Test fun valueContainingEquals() = assertEquals(mapOf("pk" to "a=b=="), Receiver.parseTxt(txt("pk=a=b==")))

    @Test fun lengthAbove127IsUnsigned() {
        val value = "x".repeat(200)
        assertEquals(mapOf("k" to value), Receiver.parseTxt(txt("k=$value")))
    }
}
