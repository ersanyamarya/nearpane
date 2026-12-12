package com.sanyamarya.nearpane.airplay

import android.content.Context
import android.hardware.display.DisplayManager
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.view.Display
import kotlin.math.roundToInt

/** The picture size and refresh rate the receiver tells the Mac it can show. */
data class AdvertisedMode(val width: Int, val height: Int, val fps: Int)

object DisplayMode {
    val FALLBACK = AdvertisedMode(1920, 1080, 60)

    /**
     * Without HEVC the Mac may refuse to stream above 1080p (docs/decisions/hevc.md: UxPlay ends the mirror when it
     * asks for more than H.264 allows and feature bit 42 is off). So H.264-only receivers stay at 1080p until that
     * is tested on a real TV; pass [CAP_4K] when it is.
     */
    val CAP_1080P = AdvertisedMode(1920, 1080, 60)
    val CAP_4K = AdvertisedMode(3840, 2160, 60)
    private val STEPS = listOf(
        AdvertisedMode(3840, 2160, 60), AdvertisedMode(2560, 1440, 60), AdvertisedMode(1920, 1080, 60),
        AdvertisedMode(1280, 720, 60),
    )

    /**
     * The screen's own mode in landscape, capped at [cap], stepped down until [supported] (can the H.264 decoder
     * do it?) says yes. An unknown size gives [FALLBACK]. Pure, so it is unit-tested.
     */
    fun pick(
        physicalWidth: Int,
        physicalHeight: Int,
        refreshRate: Float,
        cap: AdvertisedMode = CAP_1080P,
        supported: (AdvertisedMode) -> Boolean,
    ): AdvertisedMode {
        if (physicalWidth <= 0 || physicalHeight <= 0) return FALLBACK
        val w = maxOf(physicalWidth, physicalHeight)
        val h = minOf(physicalWidth, physicalHeight)
        val scale = minOf(1.0, cap.width.toDouble() / w, cap.height.toDouble() / h)
        val fps = if (refreshRate > 0f) refreshRate.roundToInt().coerceIn(30, 60) else 60
        val native = AdvertisedMode(even((w * scale).roundToInt()), even((h * scale).roundToInt()), fps)
        val smaller = STEPS.filter { it.width < native.width && it.height <= native.height }.map { it.copy(fps = fps) }
        return (listOf(native) + smaller).firstOrNull(supported) ?: FALLBACK
    }

    private fun even(v: Int) = v and 1.inv()

    /** The default display's mode, checked against the device's H.264 decoders. */
    fun current(context: Context): AdvertisedMode = runCatching {
        val display = context.getSystemService(DisplayManager::class.java).getDisplay(Display.DEFAULT_DISPLAY)
        val mode = display.mode
        pick(mode.physicalWidth, mode.physicalHeight, mode.refreshRate, supported = ::decoderSupports)
    }.getOrDefault(FALLBACK)

    private fun decoderSupports(mode: AdvertisedMode): Boolean =
        MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.any { info ->
            !info.isEncoder && "video/avc" in info.supportedTypes &&
                runCatching {
                    info.getCapabilitiesForType("video/avc").videoCapabilities
                        ?.areSizeAndRateSupported(mode.width, mode.height, mode.fps.toDouble()) == true
                }.getOrDefault(false)
        }
}
