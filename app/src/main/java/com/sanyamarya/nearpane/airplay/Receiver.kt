package com.sanyamarya.nearpane.airplay

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.util.Log
import com.sanyamarya.nearpane.Prefs
import java.io.File
import java.net.Inet4Address
import java.net.InetAddress
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.random.Random

/** Runs the AirPlay receiver and announces it on the local network. */
class Receiver(private val context: Context) : Native.Listener {
    private val name = Prefs.deviceName(context)

    private val nsd = context.getSystemService(NsdManager::class.java)
    private val registrations = mutableListOf<Registration>()

    fun start(): Boolean {
        val mode = DisplayMode.current(context)
        Log.i(TAG, "advertising ${mode.width}x${mode.height}@${mode.fps}")
        val port = Native.start(
            name, hardwareAddress(), File(context.filesDir, "pairing.key").path,
            width = mode.width, height = mode.height, fps = mode.fps, listener = this,
        )
        if (port < 0) {
            Log.w(TAG, "native start failed ($port)")
            Native.stop() // frees whatever was half-created, so a retry starts clean
            return false
        }
        register("_raop._tcp", Native.serviceName(), port, Native.txt(airplay = false))
        register(AIRPLAY, name, port, Native.txt(airplay = true))
        return true
    }

    /**
     * Unregisters the services, waits (bounded) until NsdManager has really dropped them so the next
     * [start] reuses the exact same names, then stops the native receiver. Blocks: never call on the main thread.
     */
    fun stop() {
        val pending = registrations.toList()
        registrations.clear()
        pending.forEach { it.unregister(nsd) }
        val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(UNREGISTER_TIMEOUT_MS)
        for (r in pending) {
            if (!r.done.await(maxOf(0L, deadline - System.nanoTime()), TimeUnit.NANOSECONDS)) {
                Log.w(TAG, "unregistering ${r.type} timed out")
            }
        }
        Native.stop()
        Session.dispatch(Event.Client(null))
        Session.dispatch(Event.Mirroring(false, 0, 0))
    }

    override fun onMirroring(active: Boolean, width: Int, height: Int) {
        Session.dispatch(Event.Mirroring(active, width, height))
    }

    override fun onClient(name: String?) {
        Session.dispatch(Event.Client(name))
    }

    private fun register(type: String, serviceName: String, port: Int, txt: ByteArray) {
        val info = NsdServiceInfo().apply {
            this.serviceName = serviceName
            serviceType = type
            this.port = port
            parseTxt(txt).forEach { (k, v) -> setAttribute(k, v) }
        }
        val registration = Registration(type) { actual ->
            // Android renames a duplicate to "Name (2)"; show the name the Mac really lists.
            if (type == AIRPLAY && actual != serviceName) Session.dispatch(Event.Name(actual))
        }
        registrations += registration
        nsd.registerService(info, NsdManager.PROTOCOL_DNS_SD, registration)
    }

    /** One NSD registration; [done] opens once it is known to be gone (or never existed). */
    private class Registration(val type: String, val onRegistered: (String) -> Unit) : NsdManager.RegistrationListener {
        val done = CountDownLatch(1)
        @Volatile private var failed = false
        @Volatile private var cancelled = false

        fun unregister(nsd: NsdManager) {
            cancelled = true
            // Unregistering something that never registered throws, and its callback never comes.
            if (failed || runCatching { nsd.unregisterService(this) }.isFailure) done.countDown()
        }

        override fun onServiceRegistered(i: NsdServiceInfo) {
            if (!cancelled) i.serviceName?.let(onRegistered)
        }
        override fun onRegistrationFailed(i: NsdServiceInfo, code: Int) {
            failed = true
            done.countDown()
            Log.w(TAG, "registration failed ${i.serviceType} ${i.serviceName}: error $code")
            // Not announced means no Mac can find us: say so and offer Retry instead of looking ready.
            if (!cancelled) Session.dispatch(Event.StartError("announcing ${i.serviceType} failed ($code)"))
        }
        override fun onServiceUnregistered(i: NsdServiceInfo) = done.countDown()
        override fun onUnregistrationFailed(i: NsdServiceInfo, code: Int) = done.countDown()
    }

    /** Random but stable pseudo MAC; it identifies this receiver to the Mac. */
    private fun hardwareAddress(): ByteArray {
        val file = File(context.filesDir, "device_id")
        if (file.length() == 6L) return file.readBytes()
        val mac = Random.nextBytes(6).also { it[0] = ((it[0].toInt() and 0xFE) or 0x02).toByte() }
        file.writeBytes(mac)
        return mac
    }

    companion object {
        const val NAME = "Nearpane"
        private const val TAG = "Nearpane"
        private const val AIRPLAY = "_airplay._tcp"

        internal fun parseTxt(bytes: ByteArray): Map<String, String> {
            val out = LinkedHashMap<String, String>()
            var i = 0
            while (i < bytes.size) {
                val len = bytes[i].toInt() and 0xFF
                val entry = String(bytes, i + 1, len, Charsets.ISO_8859_1)
                out[entry.substringBefore('=')] = entry.substringAfter('=', "")
                i += 1 + len
            }
            return out
        }

        /** How long [stop] waits for NsdManager to confirm each unregistration. */
        private const val UNREGISTER_TIMEOUT_MS = 2000L

        /**
         * First IPv4 address of the first Wi-Fi or Ethernet network, for the idle screen and to detect
         * network changes. Null when offline. Never throws.
         */
        fun localIp(context: Context): String? = runCatching {
            val cm = context.getSystemService(ConnectivityManager::class.java)
            @Suppress("DEPRECATION") // allNetworks still lists Wi-Fi when the default network is cellular
            val networks = listOfNotNull(cm.activeNetwork) + cm.allNetworks
            networks.firstNotNullOfOrNull { network ->
                val caps = cm.getNetworkCapabilities(network) ?: return@firstNotNullOfOrNull null
                val transports = LAN_TRANSPORTS.filter { caps.hasTransport(it) }.toSet()
                pickLanAddress(cm.getLinkProperties(network)?.linkAddresses.orEmpty().map { it.address }, transports)
            }
        }.getOrNull()

        private val LAN_TRANSPORTS = listOf(NetworkCapabilities.TRANSPORT_WIFI, NetworkCapabilities.TRANSPORT_ETHERNET)

        /** The first IPv4 address, but only for a network that is Wi-Fi or Ethernet (never cellular, VPN-only or p2p). */
        internal fun pickLanAddress(addresses: List<InetAddress>, transports: Set<Int>): String? {
            if (transports.none { it in LAN_TRANSPORTS }) return null
            return addresses.firstOrNull { it is Inet4Address && !it.isLoopbackAddress && !it.isLinkLocalAddress }?.hostAddress
        }
    }
}
