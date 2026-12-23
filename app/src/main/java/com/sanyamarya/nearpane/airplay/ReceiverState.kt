package com.sanyamarya.nearpane.airplay

/** What the receiver is doing, as the screen should describe it. Pure data; see [Facts.state] and [reduce]. */
sealed interface ReceiverState {
    /** The receiver is coming up. */
    data object Starting : ReceiverState

    /** Stopped on purpose (the notification's Stop); it runs again on request or on the next app launch. */
    data object Stopped : ReceiverState

    /** Up and announced; waiting for a Mac. */
    data class Ready(val name: String, val ip: String) : ReceiverState

    /** Up, but there is no Wi-Fi or Ethernet address to be found on. */
    data object Offline : ReceiverState

    /** A Mac picked us and no video has arrived yet. */
    data class Connecting(val client: String?) : ReceiverState

    /** A Mac is connected and sends sound but no picture. */
    data class AudioOnly(val client: String) : ReceiverState

    data class Mirroring(val client: String?, val width: Int, val height: Int) : ReceiverState

    /** Mirroring, but the Mac has gone quiet: no frame and no keep-alive for a moment. */
    data class Stalled(val client: String?) : ReceiverState

    /** The Mac just stopped; shown briefly before [Ready]. */
    data class Disconnected(val client: String?) : ReceiverState

    /** The receiver could not start or could not be announced. [message] is a short reason for logs. */
    data class Error(val message: String) : ReceiverState
}

/** Everything the state is derived from. Plain values, so [reduce] and [state] are testable without Android. */
data class Facts(
    val name: String = "",
    val running: Boolean = false,
    val startError: String? = null,
    val ip: String? = null,
    val client: String? = null,
    /** The last Mac we knew, kept so "Disconnected" can still name it after the client is cleared. */
    val lastClient: String? = null,
    val mirroring: Boolean = false,
    val width: Int = 0,
    val height: Int = 0,
    val stalled: Boolean = false,
    val audioOnly: Boolean = false,
    val stopped: Boolean = false,
    val disconnected: Boolean = false,
) {
    fun state(): ReceiverState = when {
        startError != null -> ReceiverState.Error(startError)
        stopped -> ReceiverState.Stopped
        !running -> ReceiverState.Starting
        mirroring -> if (stalled) ReceiverState.Stalled(client) else ReceiverState.Mirroring(client, width, height)
        client != null -> if (audioOnly) ReceiverState.AudioOnly(client) else ReceiverState.Connecting(client)
        disconnected -> ReceiverState.Disconnected(lastClient)
        ip == null -> ReceiverState.Offline
        else -> ReceiverState.Ready(name, ip)
    }
}

sealed interface Event {
    data class Name(val name: String) : Event
    data class Running(val running: Boolean) : Event

    /** The service is coming up / was shut down on purpose. */
    data object Starting : Event
    data object Stopped : Event

    /** A failed start (message) or a recovered one (null). */
    data class StartError(val message: String?) : Event
    data class Ip(val ip: String?) : Event
    data class Client(val name: String?) : Event
    data class Mirroring(val active: Boolean, val width: Int, val height: Int) : Event

    /** Sound without a picture has been playing long enough to say so. */
    data object AudioOnly : Event

    /** The Mac has been silent for a while, or is back. */
    data object Stalled : Event
    data object Flowing : Event

    /** The brief "Disconnected" screen has been shown long enough. */
    data object DisconnectedElapsed : Event
}

/** How long "Disconnected" stays on screen. */
const val DISCONNECTED_MS = 3000L

fun reduce(f: Facts, e: Event): Facts = when (e) {
    is Event.Name -> f.copy(name = e.name)
    is Event.Running -> f.copy(running = e.running).let { if (e.running) it else it.ended() }
    Event.Starting -> f.copy(stopped = false)
    Event.Stopped -> f.copy(running = false, startError = null, stopped = true).ended()
    is Event.StartError -> f.copy(startError = e.message)
    is Event.Ip -> f.copy(ip = e.ip)
    is Event.Client ->
        if (e.name != null) f.copy(client = e.name, lastClient = e.name, audioOnly = false, disconnected = false)
        else f.copy(client = null, audioOnly = false)
    is Event.Mirroring ->
        if (e.active) f.copy(mirroring = true, width = e.width, height = e.height, stalled = false, audioOnly = false, disconnected = false)
        else if (f.mirroring) f.copy(mirroring = false, width = 0, height = 0, stalled = false, client = null, disconnected = true)
        else f.copy(width = 0, height = 0)
    Event.AudioOnly -> if (f.client != null && !f.mirroring) f.copy(audioOnly = true) else f
    Event.Stalled -> if (f.mirroring) f.copy(stalled = true) else f
    Event.Flowing -> if (f.mirroring) f.copy(stalled = false) else f
    Event.DisconnectedElapsed -> f.copy(disconnected = false)
}

/** The receiver went down: nothing is connected any more, and no "Disconnected" screen is owed. */
private fun Facts.ended() =
    copy(mirroring = false, width = 0, height = 0, stalled = false, audioOnly = false, client = null, disconnected = false)

/**
 * Turns the periodic heartbeat count ([Native.heartbeats]) into [Event.Stalled] / [Event.Flowing], and says when the
 * Mac is [lost]. The Mac sends a keep-alive every 1-2 s even when its screen is static, so silence means trouble.
 * Call [reset] when a session starts.
 */
class SilenceDetector(private val stallMs: Long = STALL_MS, private val lostMs: Long = LOST_MS) {
    private var lastBeats = -1L
    private var lastChangeMs = 0L
    private var stalled = false

    fun reset(nowMs: Long) {
        lastBeats = -1L
        lastChangeMs = nowMs
        stalled = false
    }

    fun poll(beats: Long, nowMs: Long): Event? {
        if (beats != lastBeats) {
            lastBeats = beats
            lastChangeMs = nowMs
            if (stalled) { stalled = false; return Event.Flowing }
        } else if (!stalled && nowMs - lastChangeMs >= stallMs) {
            stalled = true
            return Event.Stalled
        }
        return null
    }

    fun lost(nowMs: Long) = nowMs - lastChangeMs >= lostMs

    companion object {
        /** More than two missed keep-alives. */
        const val STALL_MS = 5000L

        /** UxPlay's own default for giving up on a client (MISSED_FEEDBACK_LIMIT). */
        const val LOST_MS = 15_000L
    }
}
