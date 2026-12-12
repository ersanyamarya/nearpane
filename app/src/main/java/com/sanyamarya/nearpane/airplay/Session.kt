package com.sanyamarya.nearpane.airplay

import kotlinx.coroutines.flow.MutableStateFlow

/** Process-wide state shared by the service (writer) and the UI (reader). */
object Session {
    val running = MutableStateFlow(false)
    val mirroring = MutableStateFlow(false)

    /** Size of the mirrored video in pixels; (0, 0) when not mirroring. */
    val videoSize = MutableStateFlow(0 to 0)

    /** Name of the connected Mac (the newest connection takes over), or null when none. */
    val clientName = MutableStateFlow<String?>(null)
    val ip = MutableStateFlow<String?>(null)

    /** Why the receiver could not start, or null when it is fine. */
    val startError = MutableStateFlow<String?>(null)

    /** True while MainActivity is on screen. */
    @Volatile var visible = false
}
