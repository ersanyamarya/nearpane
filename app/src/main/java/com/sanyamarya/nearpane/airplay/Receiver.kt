package com.sanyamarya.nearpane.airplay

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import android.util.Log
import com.sanyamarya.nearpane.Prefs
import java.io.File
import java.net.Inet4Address
import java.net.NetworkInterface
import kotlin.random.Random

/** Runs the AirPlay receiver and announces it on the local network. */
class Receiver(private val context: Context) : Native.Listener {
    private val name = Prefs.deviceName(context)

    private val nsd = context.getSystemService(NsdManager::class.java)
    private val registrations = mutableListOf<NsdManager.RegistrationListener>()

    fun start(): Boolean {
        val port = Native.start(
            name, hardwareAddress(), File(context.filesDir, "pairing.key").path,
            width = 1920, height = 1080, fps = 60, listener = this,
        )
        if (port < 0) {
            Log.w(TAG, "native start failed ($port)")
            Native.stop() // frees whatever was half-created, so a retry starts clean
            return false
        }
        register("_raop._tcp", Native.serviceName(), port, Native.txt(airplay = false))
        register("_airplay._tcp", name, port, Native.txt(airplay = true))
        return true
    }

    fun stop() {
        registrations.forEach { runCatching { nsd.unregisterService(it) } }
        registrations.clear()
        Native.stop()
        Session.mirroring.value = false
    }

    override fun onMirroring(active: Boolean, width: Int, height: Int) {
        Session.videoSize.value = width to height
        Session.mirroring.value = active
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
            override fun onRegistrationFailed(i: NsdServiceInfo, code: Int) {
                Log.w(TAG, "registration failed ${i.serviceType} ${i.serviceName}: error $code")
            }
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
        const val NAME = "Nearpane"
        private const val TAG = "Nearpane"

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

        /** First non-loopback IPv4 address, for the idle screen. */
        fun localIp(): String? = NetworkInterface.getNetworkInterfaces().asSequence()
            .filter { it.isUp && !it.isLoopback }
            .flatMap { it.inetAddresses.asSequence() }
            .filterIsInstance<Inet4Address>()
            .firstOrNull()?.hostAddress
    }
}
