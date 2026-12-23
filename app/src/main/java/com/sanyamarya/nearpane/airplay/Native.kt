package com.sanyamarya.nearpane.airplay

import android.graphics.SurfaceTexture
import android.view.Surface

/** JNI surface of libnearpane.so (see cpp/native_bridge.c). */
object Native {
    interface Listener {
        /** Called from a native thread when the Mac starts or stops sending video; (width, height) is 0 when stopped. */
        fun onMirroring(active: Boolean, width: Int, height: Int)

        /** Called from a native thread when a Mac connects ([name]) or its session ends (null). The newest connection wins. */
        fun onClient(name: String?)
    }

    init {
        System.loadLibrary("nearpane")
    }

    /** Starts the receiver and returns its TCP port, or a negative value on failure. */
    @JvmStatic external fun start(
        name: String, hwAddr: ByteArray, keyFile: String,
        width: Int, height: Int, fps: Int, listener: Listener,
    ): Int

    @JvmStatic external fun stop()

    /** Lowest latency (fewer buffered frames, more late drops) instead of smooth playback; takes effect per frame. */
    @JvmStatic external fun setLowLatency(enabled: Boolean)

    /** Signs of life from the Mac since boot (frames shown and its keep-alives); compare samples to notice silence. */
    @JvmStatic external fun heartbeats(): Long

    /** Whether the Mac has an audio stream open. */
    @JvmStatic external fun audioActive(): Boolean

    /** Silences the Mac's sound while another app has audio focus. */
    @JvmStatic external fun setMuted(muted: Boolean)
    @JvmStatic external fun setSurface(surface: Surface?)

    /** Throwaway output used while the UI is hidden, so decoding never stops. */
    private val sinkTexture by lazy { SurfaceTexture(false) } // must stay referenced or the surface is released
    private val sink by lazy { Surface(sinkTexture) }

    @Volatile private var target: Surface? = null

    /** Shows video on [surface], or discards it when null. */
    @JvmStatic @Synchronized fun display(surface: Surface?) {
        target = surface
        setSurface(surface ?: sink)
    }

    /** Discards video only if nothing has been set to show it, so it never overrides the UI's surface. */
    @JvmStatic @Synchronized fun discardUntilShown() {
        if (target == null) display(null)
    }

    /** Length-prefixed DNS-SD TXT bytes for the `_airplay._tcp` or `_raop._tcp` service. */
    @JvmStatic external fun txt(airplay: Boolean): ByteArray
    @JvmStatic external fun serviceName(): String
}
