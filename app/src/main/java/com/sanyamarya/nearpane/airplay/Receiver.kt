package com.sanyamarya.nearpane.airplay

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import java.io.File
import java.net.Inet4Address
import java.net.NetworkInterface
import kotlin.random.Random
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/** Runs the AirPlay receiver and announces it on the local network. */
class Receiver(private val context: Context) : Native.Listener {
    val mirroring: StateFlow<Boolean> get() = _mirroring
    private val _mirroring = MutableStateFlow(false)

    val name = "Nearpane"
    private val nsd = context.getSystemService(NsdManager::class.java)
    private val registrations = mutableListOf<NsdManager.RegistrationListener>()

    fun start(): Boolean {
        val port = Native.start(
            name, hardwareAddress(), File(context.filesDir, "pairing.key").path,
            width = 1920, height = 1080, fps = 60, listener = this,
        )
        if (port < 0) return false
        register("_raop._tcp", Native.serviceName(), port, Native.txt(airplay = false))
        register("_airplay._tcp", name, port, Native.txt(airplay = true))
        return true
    }

    fun stop() {
        registrations.forEach { runCatching { nsd.unregisterService(it) } }
        registrations.clear()
        Native.stop()
    }

    override fun onMirroring(active: Boolean) {
        _mirroring.value = active
    }

    private fun register(type: String, serviceName: String, port: Int, txt: ByteArray) {
        val info = NsdServiceInfo().apply {
            this.serviceName = serviceName
            serviceType = type
            this.port = port
            parseTxt(txt).forEach { (k, v) -> setAttribute(k, v) }
        }
        val listener = object : NsdManager.RegistrationListener {
            override fun onServiceRegistered(i: NsdServiceInfo) = Unit
            override fun onRegistrationFailed(i: NsdServiceInfo, code: Int) = Unit
            override fun onServiceUnregistered(i: NsdServiceInfo) = Unit
            override fun onUnregistrationFailed(i: NsdServiceInfo, code: Int) = Unit
        }
        registrations += listener
        nsd.registerService(info, NsdManager.PROTOCOL_DNS_SD, listener)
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
        private fun parseTxt(bytes: ByteArray): Map<String, String> {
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

        /** First non-loopback IPv4 address, for the idle screen. */
        fun localIp(): String? = NetworkInterface.getNetworkInterfaces().asSequence()
            .filter { it.isUp && !it.isLoopback }
            .flatMap { it.inetAddresses.asSequence() }
            .filterIsInstance<Inet4Address>()
            .firstOrNull()?.hostAddress
    }
}
