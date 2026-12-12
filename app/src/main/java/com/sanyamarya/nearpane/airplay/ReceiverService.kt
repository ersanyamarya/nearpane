package com.sanyamarya.nearpane.airplay

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import com.sanyamarya.nearpane.MainActivity
import com.sanyamarya.nearpane.Prefs
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/** Keeps the receiver listening while the app is in the background. */
class ReceiverService : Service() {
    private val main = Handler(Looper.getMainLooper())
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private lateinit var receiver: Receiver
    private lateinit var connectivity: ConnectivityManager
    private var lastIp: String? = null

    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            main.post { onNetworkChanged() }
        }
    }

    override fun onCreate() {
        val channel = NotificationChannel(CHANNEL, "Receiver", NotificationManager.IMPORTANCE_LOW)
        getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        startForeground(1, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)

        Native.discardUntilShown()
        receiver = Receiver(this)
        lastIp = Receiver.localIp()
        Session.ip.value = lastIp
        startReceiver()

        // Bring the video to the front when the Mac connects while the UI is hidden.
        scope.launch {
            Session.mirroring.collect { active ->
                if (active && !Session.visible) {
                    startActivity(Intent(this@ReceiverService, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                }
            }
        }

        connectivity = getSystemService(ConnectivityManager::class.java)
        connectivity.registerDefaultNetworkCallback(networkCallback)
    }

    private fun startReceiver() {
        val ok = receiver.start()
        Session.running.value = ok
        Session.startError.value = if (ok) null else "start failed"
    }

    /** Re-announce on the new address after Wi-Fi drops and returns. */
    private fun onNetworkChanged() {
        val ip = Receiver.localIp()
        Session.ip.value = ip
        if (ip == null || ip == lastIp && Session.running.value) return
        lastIp = ip
        receiver.stop()
        startReceiver()
    }

    /** Re-announce under the current device name, e.g. after the user renames it. */
    private fun restartReceiver() {
        receiver.stop()
        receiver = Receiver(this)
        startReceiver()
        getSystemService(NotificationManager::class.java).notify(1, notification())
    }

    private fun notification() = Notification.Builder(this, CHANNEL)
        .setSmallIcon(applicationInfo.icon)
        .setContentTitle("${Prefs.deviceName(this)} is listening")
        .setOngoing(true)
        .build()

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_RESTART) restartReceiver()
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        scope.cancel()
        connectivity.unregisterNetworkCallback(networkCallback)
        receiver.stop()
        Session.running.value = false
        Session.startError.value = null
    }

    companion object {
        private const val CHANNEL = "receiver"
        private const val ACTION_RESTART = "com.sanyamarya.nearpane.RESTART"

        fun start(context: Context) {
            context.startForegroundService(Intent(context, ReceiverService::class.java))
        }

        fun restart(context: Context) {
            context.startForegroundService(Intent(context, ReceiverService::class.java).setAction(ACTION_RESTART))
        }
    }
}
