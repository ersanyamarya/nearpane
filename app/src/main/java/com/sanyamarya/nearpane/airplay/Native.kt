package com.sanyamarya.nearpane.airplay

import android.graphics.SurfaceTexture
import android.view.Surface

/** JNI surface of libnearpane.so (see cpp/native_bridge.c). */
object Native {
    interface Listener {
        /** Called from a native thread when the Mac starts or stops sending video. */
        fun onMirroring(active: Boolean)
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
    @JvmStatic external fun setSurface(surface: Surface?)

    /** Throwaway output used while the UI is hidden, so decoding never stops. */
    private val sinkTexture by lazy { SurfaceTexture(false) } // must stay referenced or the surface is released
    private val sink by lazy { Surface(sinkTexture) }

    /** Shows video on [surface], or discards it when null. */
    @JvmStatic fun display(surface: Surface?) = setSurface(surface ?: sink)

    /** Length-prefixed DNS-SD TXT bytes for the `_airplay._tcp` or `_raop._tcp` service. */
    @JvmStatic external fun txt(airplay: Boolean): ByteArray
    @JvmStatic external fun serviceName(): String
}
