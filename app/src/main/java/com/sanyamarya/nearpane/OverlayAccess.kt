package com.sanyamarya.nearpane

import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings

/**
 * "Display over other apps" is what lets the service bring the video to the front when a Mac connects while
 * another app is showing. See docs/decisions/overlay-fallback.md for why, and what happens without it.
 */
object OverlayAccess {
    fun granted(context: Context) = Settings.canDrawOverlays(context)

    /** The settings screen for this app, or null when the device has none (some TVs do not). */
    fun settingsIntent(context: Context): Intent? {
        val forApp = Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${context.packageName}"))
        val generic = Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION)
        return listOf(forApp, generic).firstOrNull { it.resolveActivity(context.packageManager) != null }
    }

    /** Whether we can ask the user for it: off now, a screen exists, and the device is not low-RAM (where it is auto-denied). */
    fun canAsk(context: Context): Boolean =
        !granted(context) && !context.getSystemService(ActivityManager::class.java).isLowRamDevice && settingsIntent(context) != null
}
