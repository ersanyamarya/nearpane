package com.sanyamarya.nearpane.airplay

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.graphics.drawable.Icon
import android.net.wifi.WifiManager
import android.os.BatteryManager
import android.os.IBinder
import android.os.SystemClock
import android.util.Log
import com.sanyamarya.nearpane.MainActivity
import com.sanyamarya.nearpane.Prefs
import com.sanyamarya.nearpane.R
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

/**
 * Keeps the receiver listening while the app is in the background.
 *
 * Starting and stopping the receiver blocks (thread joins, NSD round trips), so all of it runs on
 * [worker], one thread, one job at a time. The main thread only posts to it. The worker is shared by all instances:
 * after Quit and a quick relaunch, the old receiver has fully stopped before the new one starts.
 */
class ReceiverService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    @Volatile private var destroyed = false
    private var pendingCheck: ScheduledFuture<*>? = null
    private lateinit var receiver: Receiver
    private lateinit var connectivity: ConnectivityManager
    private var charging = false
    private var hasFocus = false
    private var wifiLocks: List<WifiManager.WifiLock> = emptyList()

    /** Address the receiver was last announced on; null while offline. Touched only on [worker]. */
    private var announcedIp: String? = null

    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) = scheduleNetworkCheck()
        override fun onLinkPropertiesChanged(network: Network, linkProperties: android.net.LinkProperties) = scheduleNetworkCheck()
        override fun onLost(network: Network) {
            Session.dispatch(Event.Ip(null)) // never show an address that is gone
            scheduleNetworkCheck()
        }
    }

    private val powerReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            charging = intent.action == Intent.ACTION_POWER_CONNECTED
            updateWifiLock()
        }
    }

    /** Another app took over the sound (or a call came in): stay silent until we get it back. Ducking is automatic. */
    private val focusRequest by lazy {
        AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
            .setAudioAttributes(
                AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MOVIE).build(),
            )
            .setAcceptsDelayedFocusGain(true)
            .setOnAudioFocusChangeListener { change ->
                when (change) {
                    AudioManager.AUDIOFOCUS_GAIN -> { hasFocus = true; Native.setMuted(false) }
                    AudioManager.AUDIOFOCUS_LOSS, AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> { hasFocus = false; Native.setMuted(true) }
                }
            }
            .build()
    }

    override fun onCreate() {
        val channel = NotificationChannel(CHANNEL, getString(R.string.channel_name), NotificationManager.IMPORTANCE_LOW)
        getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        startForeground(1, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)

        Native.discardUntilShown()
        receiver = Receiver(this)
        onWorker { announceAndStart() }

        val battery = registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        charging = (battery?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0) != 0
        registerReceiver(
            powerReceiver,
            IntentFilter(Intent.ACTION_POWER_CONNECTED).apply { addAction(Intent.ACTION_POWER_DISCONNECTED) },
        )

        // While mirroring: keep Wi-Fi awake and bring the video to the front if the UI is hidden (see
        // docs/decisions/overlay-fallback.md).
        scope.launch {
            Session.facts.map { it.mirroring }.distinctUntilChanged().collectLatest { active ->
                updateWifiLock()
                if (!active) {
                    cancelMirroringNotification()
                    return@collectLatest
                }
                try {
                    if (!Session.visible) bringToFront()
                    awaitCancellation()
                } finally {
                    cancelMirroringNotification()
                }
            }
        }
        // While a Mac is connected, with or without video: notice when it goes silent, and hold audio focus.
        scope.launch {
            Session.facts.map { it.client != null || it.mirroring }.distinctUntilChanged().collectLatest { connected ->
                if (connected) try { watchSession() } finally { dropAudioFocus() }
            }
        }
        // "Disconnected" is a short message, then back to Ready.
        scope.launch {
            Session.facts.map { it.disconnected }.distinctUntilChanged().collectLatest { disconnected ->
                if (disconnected) {
                    delay(DISCONNECTED_MS)
                    Session.dispatch(Event.DisconnectedElapsed)
                }
            }
        }

        // Wi-Fi and Ethernet only: a phone's default network may be cellular while Wi-Fi is what matters.
        connectivity = getSystemService(ConnectivityManager::class.java)
        val request = NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            .addTransportType(NetworkCapabilities.TRANSPORT_ETHERNET)
            .build()
        connectivity.registerNetworkCallback(request, networkCallback)
    }

    /** Runs until the session ends (cancelled) or the Mac is given up on. */
    private suspend fun watchSession() {
        val detector = SilenceDetector()
        val start = SystemClock.elapsedRealtime()
        detector.reset(start)
        var hadAudio = false
        while (true) {
            delay(HEARTBEAT_MS)
            val now = SystemClock.elapsedRealtime()
            detector.poll(Native.heartbeats(), now)?.let(Session::dispatch)
            if (detector.lost(now)) {
                Log.i(TAG, "no sign of the Mac for ${SilenceDetector.LOST_MS / 1000} s, ending the session")
                onWorker { restartReceiver() } // UxPlay cannot drop one connection
                return
            }
            val audio = Native.audioActive()
            if (audio && !hadAudio) takeAudioFocus()
            hadAudio = audio
            // The sound often starts just before the picture, so wait before calling it audio only.
            val facts = Session.facts.value
            if (audio && !facts.mirroring && !facts.audioOnly && now - start >= AUDIO_ONLY_MS) Session.dispatch(Event.AudioOnly)
        }
    }

    private fun takeAudioFocus() {
        if (hasFocus) return
        val result = getSystemService(AudioManager::class.java).requestAudioFocus(focusRequest)
        hasFocus = result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
        Native.setMuted(result == AudioManager.AUDIOFOCUS_REQUEST_DELAYED) // a call is on: silent until it ends
    }

    private fun dropAudioFocus() {
        getSystemService(AudioManager::class.java).abandonAudioFocusRequest(focusRequest)
        hasFocus = false
        Native.setMuted(false)
    }

    /** Queues [job] unless this service is gone by the time it runs. */
    private fun onWorker(job: () -> Unit) = worker.execute { if (!destroyed) job() }

    /**
     * Tries to show the video. With "Display over other apps" granted this works; without it Android may block
     * the start silently, so after a moment check and, on phones and tablets, post a tap-to-open notification.
     * Android TV drops such notifications, so nothing is posted there (the idle screen explains instead).
     */
    private suspend fun bringToFront() {
        startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        delay(FRONT_CHECK_MS)
        if (Session.visible || packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK)) return
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_MIRRORING, getString(R.string.channel_mirroring), NotificationManager.IMPORTANCE_HIGH),
        )
        val open = PendingIntent.getActivity(this, 2, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val mac = Session.facts.value.client ?: getString(R.string.client_unknown)
        manager.notify(
            MIRRORING_NOTIFICATION,
            Notification.Builder(this, CHANNEL_MIRRORING)
                .setSmallIcon(applicationInfo.icon)
                .setContentTitle(getString(R.string.mirroring_title, mac))
                .setContentText(getString(R.string.mirroring_text))
                .setContentIntent(open)
                .setAutoCancel(true)
                .build(),
        )
    }

    private fun cancelMirroringNotification() =
        getSystemService(NotificationManager::class.java).cancel(MIRRORING_NOTIFICATION)

    /** Folds a burst of network events into one check, a moment after the last one. Safe from any thread. */
    private fun scheduleNetworkCheck() {
        synchronized(this) {
            pendingCheck?.cancel(false)
            pendingCheck = worker.schedule({ if (!destroyed) onNetworkChanged() }, NetworkPolicy.DEBOUNCE_MS, TimeUnit.MILLISECONDS)
        }
    }

    /** On [worker]. */
    private fun announceAndStart() {
        Session.dispatch(Event.Starting)
        Session.dispatch(Event.StartError(null)) // before start: announcing can fail while it runs
        announcedIp = Receiver.localIp(this)
        Session.dispatch(Event.Name(Prefs.deviceName(this)))
        Session.dispatch(Event.Ip(announcedIp))
        Native.setLowLatency(Prefs.lowLatency(this))
        val ok = receiver.start()
        if (!ok) Session.dispatch(Event.StartError("start failed"))
        Session.dispatch(Event.Running(ok))
    }

    /** Re-announce on the new address after Wi-Fi drops and returns. On [worker]. */
    private fun onNetworkChanged() {
        val ip = Receiver.localIp(this)
        Session.dispatch(Event.Ip(ip))
        if (ip == null) announcedIp = null
        if (NetworkPolicy.decide(announcedIp, ip, Session.facts.value.running) == NetworkPolicy.Action.RESTART) {
            receiver.stop()
            announceAndStart()
        }
    }

    /** Re-announce under the current device name (after a rename) or retry a failed start. On [worker]. */
    private fun restartReceiver() {
        receiver.stop()
        receiver = Receiver(this)
        announceAndStart()
        getSystemService(NotificationManager::class.java).notify(1, notification())
    }

    /**
     * Keeps Wi-Fi out of power save while we must stay reachable: always on a TV, which is plugged in and
     * idles for hours; on a phone or tablet only while mirroring or charging, to spare the battery.
     * HIGH_PERF works while the screen is off; LOW_LATENCY only in the foreground with the screen on.
     * No partial wake lock: incoming packets wake the CPU.
     */
    private fun updateWifiLock() {
        if (wifiLocks.isEmpty()) {
            val wifi = applicationContext.getSystemService(WifiManager::class.java) ?: return
            @Suppress("DEPRECATION") // replaced by LOW_LATENCY on API 34+, still the right request before that
            wifiLocks = listOf(
                wifi.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "nearpane:idle"),
                wifi.createWifiLock(WifiManager.WIFI_MODE_FULL_LOW_LATENCY, "nearpane:mirror"),
            ).onEach { it.setReferenceCounted(false) }
        }
        val isTv = packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK)
        val want = isTv || Session.facts.value.mirroring || charging
        wifiLocks.forEach { if (want && !it.isHeld) it.acquire() else if (!want && it.isHeld) it.release() }
    }

    private fun notification(): Notification {
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val stop = PendingIntent.getService(
            this, 1, Intent(this, ReceiverService::class.java).setAction(ACTION_STOP), PendingIntent.FLAG_IMMUTABLE,
        )
        return Notification.Builder(this, CHANNEL)
            .setSmallIcon(applicationInfo.icon)
            .setContentTitle(getString(R.string.notification_title, Prefs.deviceName(this)))
            .setContentIntent(open)
            .addAction(Notification.Action.Builder(Icon.createWithResource(this, applicationInfo.icon), getString(R.string.notification_stop), stop).build())
            .setOngoing(true)
            .build()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_RESTART -> onWorker { restartReceiver() }
            // Stop and Quit end the service for good; it comes back on the next app launch or boot.
            ACTION_STOP -> {
                stopSelf()
                return START_NOT_STICKY
            }
            // The app came to the front: take the sound back if another app had it.
            else -> if (Native.audioActive()) takeAudioFocus()
        }
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        destroyed = true
        scope.cancel()
        unregisterReceiver(powerReceiver)
        connectivity.unregisterNetworkCallback(networkCallback)
        synchronized(this) { pendingCheck?.cancel(false) }
        wifiLocks.forEach { if (it.isHeld) it.release() }
        Session.dispatch(Event.Stopped)
        // Stopping blocks, so finish it on the worker. Said again afterwards: a start that was still running
        // reports itself as up. A new service instance starts after this job and clears it.
        worker.execute {
            receiver.stop()
            Session.dispatch(Event.Stopped)
        }
    }

    companion object {
        private val worker = ScheduledThreadPoolExecutor(1)
        private const val TAG = "Nearpane"
        private const val AUDIO_ONLY_MS = 3000L
        private const val CHANNEL = "receiver"
        private const val CHANNEL_MIRRORING = "mirroring"
        private const val MIRRORING_NOTIFICATION = 2
        private const val HEARTBEAT_MS = 500L
        private const val FRONT_CHECK_MS = 1500L
        private const val ACTION_RESTART = "com.sanyamarya.nearpane.RESTART"
        private const val ACTION_STOP = "com.sanyamarya.nearpane.STOP"

        fun start(context: Context) {
            context.startForegroundService(Intent(context, ReceiverService::class.java))
        }

        /** Stops the receiver until the app is opened again or the device reboots. */
        fun quit(context: Context) {
            context.stopService(Intent(context, ReceiverService::class.java))
        }

        fun restart(context: Context) {
            context.startForegroundService(Intent(context, ReceiverService::class.java).setAction(ACTION_RESTART))
        }
    }
}
