package com.sanyamarya.nearpane.airplay

/** What the receiver is doing, as the screen should describe it. Pure data; see [Facts.state] and [reduce]. */
sealed interface ReceiverState {
    /** The receiver is coming up. */
    data object Starting : ReceiverState

    /** Up and announced; waiting for a Mac. */
    data class Ready(val name: String, val ip: String) : ReceiverState

    /** Up, but there is no Wi-Fi or Ethernet address to be found on. */
    data object Offline : ReceiverState

    /** A Mac picked us and no video has arrived yet. */
    data class Connecting(val client: String?) : ReceiverState

    data class Mirroring(val client: String?, val width: Int, val height: Int) : ReceiverState

    /** Mirroring, but no frame has been shown for a moment. */
    data class Stalled(val client: String?) : ReceiverState

    /** The Mac just stopped; shown briefly before [Ready]. */
    data class Disconnected(val client: String?) : ReceiverState

    /** The receiver could not start. [message] is a short reason for logs. */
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
    val disconnected: Boolean = false,
) {
    fun state(): ReceiverState = when {
        startError != null -> ReceiverState.Error(startError)
        !running -> ReceiverState.Starting
        mirroring -> if (stalled) ReceiverState.Stalled(client) else ReceiverState.Mirroring(client, width, height)
        client != null -> ReceiverState.Connecting(client)
        disconnected -> ReceiverState.Disconnected(lastClient)
        ip == null -> ReceiverState.Offline
        else -> ReceiverState.Ready(name, ip)
    }
}

sealed interface Event {
    data class Name(val name: String) : Event
    data class Running(val running: Boolean) : Event

    /** A failed start (message) or a recovered one (null). */
    data class StartError(val message: String?) : Event
    data class Ip(val ip: String?) : Event
    data class Client(val name: String?) : Event
    data class Mirroring(val active: Boolean, val width: Int, val height: Int) : Event

    /** The heartbeat saw no new frame for a while, or saw frames again. */
    data object FramesStalled : Event
    data object FramesFlowing : Event

    /** The brief "Disconnected" screen has been shown long enough. */
    data object DisconnectedElapsed : Event
}

/** How long "Disconnected" stays on screen. */
const val DISCONNECTED_MS = 3000L

fun reduce(f: Facts, e: Event): Facts = when (e) {
    is Event.Name -> f.copy(name = e.name)
    is Event.Running -> f.copy(running = e.running).let { if (e.running) it else it.ended() }
    is Event.StartError -> f.copy(startError = e.message)
    is Event.Ip -> f.copy(ip = e.ip)
    is Event.Client ->
        if (e.name != null) f.copy(client = e.name, lastClient = e.name, disconnected = false)
        else f.copy(client = null)
    is Event.Mirroring ->
        if (e.active) f.copy(mirroring = true, width = e.width, height = e.height, stalled = false, disconnected = false)
        else if (f.mirroring) f.copy(mirroring = false, width = 0, height = 0, stalled = false, client = null, disconnected = true)
        else f.copy(width = 0, height = 0)
    Event.FramesStalled -> if (f.mirroring) f.copy(stalled = true) else f
    Event.FramesFlowing -> if (f.mirroring) f.copy(stalled = false) else f
    Event.DisconnectedElapsed -> f.copy(disconnected = false)
}

/** The receiver went down: nothing is connected any more, and no "Disconnected" screen is owed. */
private fun Facts.ended() = copy(mirroring = false, width = 0, height = 0, stalled = false, client = null, disconnected = false)

/**
 * Turns the periodic count of rendered frames into [Event.FramesStalled] / [Event.FramesFlowing].
 * Call [reset] when mirroring starts or stops.
 */
class StallDetector(private val thresholdMs: Long = STALL_MS) {
    private var lastFrames = -1L
    private var lastChangeMs = 0L
    private var stalled = false

    fun reset(nowMs: Long) {
        lastFrames = -1L
        lastChangeMs = nowMs
        stalled = false
    }

    fun poll(frames: Long, nowMs: Long): Event? {
        if (frames != lastFrames) {
            lastFrames = frames
            lastChangeMs = nowMs
            if (stalled) { stalled = false; return Event.FramesFlowing }
        } else if (!stalled && nowMs - lastChangeMs >= thresholdMs) {
            stalled = true
            return Event.FramesStalled
        }
        return null
    }

    companion object {
        const val STALL_MS = 2000L
    }
}
