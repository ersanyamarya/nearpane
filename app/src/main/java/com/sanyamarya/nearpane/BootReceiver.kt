package com.sanyamarya.nearpane

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.sanyamarya.nearpane.airplay.ReceiverService

/** Brings the receiver back after a reboot, and after an app update (which kills the running service). */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        if (Prefs.startOnBoot(context)) ReceiverService.start(context)
    }
}
