package com.sanyamarya.nearpane

import android.content.Context

object Prefs {
    private const val BOOT = "start_on_boot"

    private fun prefs(context: Context) = context.getSharedPreferences("nearpane", Context.MODE_PRIVATE)

    fun startOnBoot(context: Context) = prefs(context).getBoolean(BOOT, true)

    fun setStartOnBoot(context: Context, value: Boolean) = prefs(context).edit().putBoolean(BOOT, value).apply()
}
