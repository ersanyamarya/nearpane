package com.sanyamarya.nearpane.airplay

import com.sanyamarya.nearpane.airplay.NetworkPolicy.Action
import org.junit.Assert.assertEquals
import org.junit.Test

class NetworkDebounceTest {
    @Test fun offlineDoesNothing() = assertEquals(Action.NONE, NetworkPolicy.decide("10.0.0.2", null, true))

    @Test fun sameAddressWhileRunningDoesNotRestart() =
        assertEquals(Action.NONE, NetworkPolicy.decide("10.0.0.2", "10.0.0.2", true))

    @Test fun newAddressRestarts() = assertEquals(Action.RESTART, NetworkPolicy.decide("10.0.0.2", "10.0.0.9", true))

    @Test fun returningAfterLossReAnnouncesEvenOnTheSameAddress() =
        assertEquals(Action.RESTART, NetworkPolicy.decide(null, "10.0.0.2", true))

    @Test fun failedStartIsRetried() = assertEquals(Action.RESTART, NetworkPolicy.decide("10.0.0.2", "10.0.0.2", false))

    @Test fun failedStartWhileOfflineWaits() = assertEquals(Action.NONE, NetworkPolicy.decide(null, null, false))
}
