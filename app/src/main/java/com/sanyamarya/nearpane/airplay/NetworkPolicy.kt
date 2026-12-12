package com.sanyamarya.nearpane.airplay

/** Pure decisions about when the receiver must be re-announced after a network change. */
object NetworkPolicy {
    /** Network events within this window are folded into one check. */
    const val DEBOUNCE_MS = 1500L

    enum class Action { NONE, RESTART }

    /**
     * @param announcedIp the address the receiver was last announced on; null after the network was lost
     * @param currentIp the address now, or null when offline
     * @param running whether the receiver is up (a failed start is retried on the next network event)
     */
    fun decide(announcedIp: String?, currentIp: String?, running: Boolean): Action = when {
        currentIp == null -> Action.NONE // offline: nothing to announce on yet
        !running -> Action.RESTART
        currentIp != announcedIp -> Action.RESTART
        else -> Action.NONE // same address: leave a running (or mirroring) session alone
    }
}
