package com.sanyamarya.nearpane.airplay

import org.junit.Assert.assertEquals
import org.junit.Test

class DisplayModeTest {
    private val all: (AdvertisedMode) -> Boolean = { true }

    @Test fun fullHdTv() = assertEquals(AdvertisedMode(1920, 1080, 60), DisplayMode.pick(1920, 1080, 60f, supported = all))

    @Test fun fourKTvIsCappedAt1080pWithoutHevc() =
        assertEquals(AdvertisedMode(1920, 1080, 60), DisplayMode.pick(3840, 2160, 60f, supported = all))

    @Test fun fourKTvGetsFourKWhenTheCapAllowsIt() =
        assertEquals(AdvertisedMode(3840, 2160, 60), DisplayMode.pick(3840, 2160, 60f, DisplayMode.CAP_4K, all))

    @Test fun portraitPhoneIsAdvertisedLandscapeAndFitsTheCap() =
        assertEquals(AdvertisedMode(1920, 886, 60), DisplayMode.pick(1080, 2340, 60f, supported = all))

    @Test fun portraitPhoneUncapped() =
        assertEquals(AdvertisedMode(2340, 1080, 60), DisplayMode.pick(1080, 2340, 60f, DisplayMode.CAP_4K, all))

    @Test fun capsAboveFourK() =
        assertEquals(AdvertisedMode(3840, 2160, 60), DisplayMode.pick(7680, 4320, 60f, DisplayMode.CAP_4K, all))

    @Test fun refreshRateIsClampedToTheSupportedRange() {
        assertEquals(60, DisplayMode.pick(1920, 1080, 120f, supported = all).fps)
        assertEquals(30, DisplayMode.pick(1920, 1080, 24f, supported = all).fps)
        assertEquals(60, DisplayMode.pick(1920, 1080, 59.94f, supported = all).fps)
    }

    @Test fun unknownSizeFallsBack() = assertEquals(DisplayMode.FALLBACK, DisplayMode.pick(0, 0, 60f, supported = all))

    @Test fun stepsDownWhenTheDecoderCannotDoIt() {
        val upTo1080: (AdvertisedMode) -> Boolean = { it.width <= 1920 }
        assertEquals(AdvertisedMode(1920, 1080, 60), DisplayMode.pick(3840, 2160, 60f, DisplayMode.CAP_4K, upTo1080))
    }

    @Test fun nothingSupportedFallsBack() =
        assertEquals(DisplayMode.FALLBACK, DisplayMode.pick(3840, 2160, 60f, DisplayMode.CAP_4K) { false })

    @Test fun oddSizesAreRoundedToEven() = assertEquals(AdvertisedMode(1366, 768, 60), DisplayMode.pick(1367, 769, 60f, supported = all))
}
