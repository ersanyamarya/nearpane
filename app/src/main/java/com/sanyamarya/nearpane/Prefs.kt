package com.sanyamarya.nearpane

import android.content.Context
import android.os.Build
import android.provider.Settings
import com.sanyamarya.nearpane.airplay.Receiver

object Prefs {
    private const val BOOT = "start_on_boot"
    private const val NAME = "device_name"
    private const val FILL = "video_fill"
    private const val LOW_LATENCY = "low_latency"
    private const val OVERLAY_SEEN = "overlay_prompt_seen"
    private const val NOTIFICATIONS_ASKED = "notifications_asked"
    const val MAX_NAME_LENGTH = 32

    private fun prefs(context: Context) = context.getSharedPreferences("nearpane", Context.MODE_PRIVATE)

    fun startOnBoot(context: Context) = prefs(context).getBoolean(BOOT, true)

    fun setStartOnBoot(context: Context, value: Boolean) = prefs(context).edit().putBoolean(BOOT, value).apply()

    /** Fill crops the picture to cover the screen; Fit (default) letterboxes it and shows all of it. */
    fun videoFill(context: Context) = prefs(context).getBoolean(FILL, false)

    fun setVideoFill(context: Context, value: Boolean) = prefs(context).edit().putBoolean(FILL, value).apply()

    /** Trade a little smoothness for the least lag (games, typing). Off by default: smooth video. */
    fun lowLatency(context: Context) = prefs(context).getBoolean(LOW_LATENCY, false)

    fun setLowLatency(context: Context, value: Boolean) = prefs(context).edit().putBoolean(LOW_LATENCY, value).apply()

    /** Whether the one-time "come to the front" card has been answered (either way). */
    fun overlayPromptSeen(context: Context) = prefs(context).getBoolean(OVERLAY_SEEN, false)

    fun setOverlayPromptSeen(context: Context) = prefs(context).edit().putBoolean(OVERLAY_SEEN, true).apply()

    fun notificationsAsked(context: Context) = prefs(context).getBoolean(NOTIFICATIONS_ASKED, false)

    fun setNotificationsAsked(context: Context) = prefs(context).edit().putBoolean(NOTIFICATIONS_ASKED, true).apply()

    /** Trimmed and length-limited name, or null when nothing usable is left. */
    internal fun cleanName(raw: String?): String? = raw?.trim()?.take(MAX_NAME_LENGTH)?.trimEnd()?.takeIf { it.isNotBlank() }

    /** Saved name, else the system device name (set in system settings), else the model, else the app name. */
    fun deviceName(context: Context): String =
        cleanName(prefs(context).getString(NAME, null))
            ?: Settings.Global.getString(context.contentResolver, Settings.Global.DEVICE_NAME)?.takeIf { it.isNotBlank() }
            ?: Build.MODEL.takeIf { it.isNotBlank() }
            ?: Receiver.NAME

    fun setDeviceName(context: Context, value: String) =
        prefs(context).edit().putString(NAME, cleanName(value) ?: "").apply()
}
