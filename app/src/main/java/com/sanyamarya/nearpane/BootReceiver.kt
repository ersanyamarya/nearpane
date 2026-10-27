package com.sanyamarya.nearpane

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.sanyamarya.nearpane.airplay.ReceiverService

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (Prefs.startOnBoot(context)) ReceiverService.start(context)
    }
}
