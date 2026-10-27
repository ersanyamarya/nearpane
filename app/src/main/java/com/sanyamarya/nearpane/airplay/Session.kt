package com.sanyamarya.nearpane.airplay

import kotlinx.coroutines.flow.MutableStateFlow

/** Process-wide state shared by the service (writer) and the UI (reader). */
object Session {
    val running = MutableStateFlow(false)
    val mirroring = MutableStateFlow(false)
    val ip = MutableStateFlow<String?>(null)

    /** True while MainActivity is on screen. */
    @Volatile var visible = false
}
