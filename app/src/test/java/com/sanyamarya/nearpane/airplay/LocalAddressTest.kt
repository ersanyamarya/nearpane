package com.sanyamarya.nearpane.airplay

import android.net.NetworkCapabilities
import java.net.InetAddress
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class LocalAddressTest {
    private val wifi = setOf(NetworkCapabilities.TRANSPORT_WIFI)
    private val ethernet = setOf(NetworkCapabilities.TRANSPORT_ETHERNET)
    private val cellular = setOf(NetworkCapabilities.TRANSPORT_CELLULAR)
    private fun ip(s: String) = InetAddress.getByName(s)

    @Test fun wifiIpv4() = assertEquals("192.168.1.20", Receiver.pickLanAddress(listOf(ip("192.168.1.20")), wifi))

    @Test fun ethernetIpv4() = assertEquals("10.0.0.5", Receiver.pickLanAddress(listOf(ip("10.0.0.5")), ethernet))

    @Test fun skipsIpv6AndPicksIpv4() =
        assertEquals("192.168.1.20", Receiver.pickLanAddress(listOf(ip("2001:db8::1"), ip("192.168.1.20")), wifi))

    @Test fun cellularIsRejected() = assertNull(Receiver.pickLanAddress(listOf(ip("100.64.0.9")), cellular))

    @Test fun noTransportIsRejected() = assertNull(Receiver.pickLanAddress(listOf(ip("192.168.1.20")), emptySet()))

    @Test fun ignoresLoopbackAndLinkLocal() =
        assertNull(Receiver.pickLanAddress(listOf(ip("127.0.0.1"), ip("169.254.1.1")), wifi))

    @Test fun noAddresses() = assertNull(Receiver.pickLanAddress(emptyList(), wifi))
}
