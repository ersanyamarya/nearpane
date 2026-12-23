package com.sanyamarya.nearpane.airplay

import com.sanyamarya.nearpane.airplay.ReceiverState.AudioOnly
import com.sanyamarya.nearpane.airplay.ReceiverState.Connecting
import com.sanyamarya.nearpane.airplay.ReceiverState.Disconnected
import com.sanyamarya.nearpane.airplay.ReceiverState.Error
import com.sanyamarya.nearpane.airplay.ReceiverState.Mirroring
import com.sanyamarya.nearpane.airplay.ReceiverState.Offline
import com.sanyamarya.nearpane.airplay.ReceiverState.Ready
import com.sanyamarya.nearpane.airplay.ReceiverState.Stalled
import com.sanyamarya.nearpane.airplay.ReceiverState.Starting
import com.sanyamarya.nearpane.airplay.ReceiverState.Stopped
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ReceiverStateTest {
    private fun run(vararg events: Event, from: Facts = Facts(name = "Den")) = events.fold(from) { f, e -> reduce(f, e) }
    private fun up(vararg events: Event) = run(Event.Running(true), Event.Ip("10.0.0.2"), *events)

    @Test fun startsAsStarting() = assertEquals(Starting, Facts().state())

    @Test fun readyWhenUpWithAddress() = assertEquals(Ready("Den", "10.0.0.2"), up().state())

    @Test fun offlineWhenUpWithoutAddress() = assertEquals(Offline, run(Event.Running(true)).state())

    @Test fun losingTheAddressGoesOffline() = assertEquals(Offline, up(Event.Ip(null)).state())

    @Test fun errorWinsAndClears() {
        val failed = run(Event.StartError("start failed"))
        assertEquals(Error("start failed"), failed.state())
        assertEquals(Ready("Den", "10.0.0.2"), reduce(up(Event.StartError("x")), Event.StartError(null)).state())
    }

    @Test fun clientBeforeVideoIsConnecting() = assertEquals(Connecting("Mac A"), up(Event.Client("Mac A")).state())

    @Test fun videoIsMirroring() =
        assertEquals(Mirroring("Mac A", 1920, 1080), up(Event.Client("Mac A"), Event.Mirroring(true, 1920, 1080)).state())

    @Test fun stallThenRecover() {
        val mirroring = up(Event.Client("Mac A"), Event.Mirroring(true, 1920, 1080))
        assertEquals(Stalled("Mac A"), reduce(mirroring, Event.Stalled).state())
        assertEquals(Mirroring("Mac A", 1920, 1080), reduce(reduce(mirroring, Event.Stalled), Event.Flowing).state())
    }

    @Test fun stallEventsAreIgnoredWhenNotMirroring() {
        assertEquals(up().state(), reduce(up(), Event.Stalled).state())
    }

    @Test fun resolutionChangeKeepsMirroring() {
        val f = up(Event.Mirroring(true, 1920, 1080), Event.Mirroring(true, 1280, 720))
        assertEquals(Mirroring(null, 1280, 720), f.state())
    }

    @Test fun stoppingShowsDisconnectedThenReady() {
        val stopped = up(Event.Client("Mac A"), Event.Mirroring(true, 1920, 1080), Event.Client(null), Event.Mirroring(false, 0, 0))
        assertEquals(Disconnected("Mac A"), stopped.state())
        assertEquals(Ready("Den", "10.0.0.2"), reduce(stopped, Event.DisconnectedElapsed).state())
    }

    @Test fun clientClearedAfterVideoStoppedStillNamesTheMac() {
        val stopped = up(Event.Client("Mac A"), Event.Mirroring(true, 1, 1), Event.Mirroring(false, 0, 0), Event.Client(null))
        assertEquals(Disconnected("Mac A"), stopped.state())
    }

    @Test fun aNewMacDuringDisconnectedIsConnecting() {
        val stopped = up(Event.Client("Mac A"), Event.Mirroring(true, 1, 1), Event.Mirroring(false, 0, 0))
        assertEquals(Connecting("Mac B"), reduce(stopped, Event.Client("Mac B")).state())
    }

    @Test fun connectingThatNeverStreamsReturnsToReady() =
        assertEquals(Ready("Den", "10.0.0.2"), up(Event.Client("Mac A"), Event.Client(null)).state())

    @Test fun neverMirroredNeverShowsDisconnected() =
        assertEquals(Ready("Den", "10.0.0.2"), up(Event.Mirroring(false, 0, 0)).state())

    @Test fun takeoverKeepsMirroringTheNewMac() {
        val f = up(Event.Client("Mac A"), Event.Mirroring(true, 1, 1), Event.Client(null), Event.Mirroring(false, 0, 0),
            Event.Client("Mac B"), Event.Mirroring(true, 1280, 720))
        assertEquals(Mirroring("Mac B", 1280, 720), f.state())
    }

    @Test fun receiverGoingDownClearsTheSessionWithoutDisconnected() {
        val f = up(Event.Client("Mac A"), Event.Mirroring(true, 1, 1), Event.Running(false))
        assertEquals(Starting, f.state())
        assertNull(f.client)
        assertEquals(Ready("Den", "10.0.0.2"), reduce(f, Event.Running(true)).state())
    }

    @Test fun renameShowsInReady() = assertEquals(Ready("Study", "10.0.0.2"), up(Event.Name("Study")).state())

    @Test fun soundWithoutPictureIsAudioOnlyUntilVideoOrTheEnd() {
        val f = up(Event.Client("Mac A"), Event.AudioOnly)
        assertEquals(AudioOnly("Mac A"), f.state())
        assertEquals(Mirroring("Mac A", 1920, 1080), reduce(f, Event.Mirroring(true, 1920, 1080)).state())
        assertEquals(Ready("Den", "10.0.0.2"), reduce(f, Event.Client(null)).state())
        assertEquals(Connecting("Mac B"), reduce(f, Event.Client("Mac B")).state())
    }

    @Test fun audioOnlyNeedsAClient() = assertEquals(up().state(), up(Event.AudioOnly).state())

    @Test fun stoppedOnPurposeIsNotStarting() {
        val f = up(Event.Client("Mac A"), Event.Mirroring(true, 1, 1), Event.Stopped)
        assertEquals(Stopped, f.state())
        assertNull(f.client)
        assertEquals(Starting, reduce(f, Event.Starting).state())
    }

    @Test fun aStartThatFinishesAfterStopStaysStopped() =
        assertEquals(Stopped, up(Event.Stopped, Event.Running(true), Event.Stopped).state())

    @Test fun silenceStallsThenFlows() {
        val d = SilenceDetector(stallMs = 2000, lostMs = 6000)
        d.reset(0)
        assertNull(d.poll(5, 0)) // first sample
        assertNull(d.poll(6, 500))
        assertNull(d.poll(6, 1500))
        assertEquals(Event.Stalled, d.poll(6, 2500))
        assertNull(d.poll(6, 3000)) // reported once
        assertEquals(Event.Flowing, d.poll(9, 3500))
        assertNull(d.poll(10, 4000))
    }

    @Test fun aStaticScreenWithKeepAlivesNeverStalls() {
        val d = SilenceDetector()
        d.reset(0)
        for (t in 0L..60_000L step 500) {
            assertNull(d.poll(t / 2000, t)) // no frames, one keep-alive every 2 s
            assertFalse(d.lost(t))
        }
    }

    @Test fun aSilentMacIsLost() {
        val d = SilenceDetector()
        d.reset(0)
        d.poll(1, 0)
        d.poll(1, 14_500)
        assertFalse(d.lost(14_500))
        assertTrue(d.lost(15_000))
    }
}
