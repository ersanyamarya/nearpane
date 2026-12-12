/* Host test for ring drift compensation and placement (ring.c, avclock.h). Simulated time, not real time. */
#include <assert.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>

#include "avclock.h"
#include "ring.c"

#define PACKET 480 /* AAC-ELD packet */
#define BURST 192  /* AAudio callback size */
#define SECONDS (30 * 60)

static ring_t r;
static int16_t pkt[PACKET * RING_CHANNELS], out[BURST * RING_CHANNELS];

/* The producer's clock runs (1 + skew) times the consumer's. Returns the max |avg - target| seen after settling. */
static double run(double skew, int64_t seconds, size_t target, int hard_replace_at)
{
    ring_reset(&r);
    ring_set_target(&r, target);
    for (size_t f = 0; f < target; f++) ring_push(&r, pkt, 1);
    r.primed = 1;

    double push_dt = PACKET / (RING_RATE * (1.0 + skew)), pop_dt = (double) BURST / RING_RATE;
    double t_push = push_dt, t_pop = pop_dt, end = (double) seconds, worst = 0, t = 0;
    int placed = 0;
    while (t < end) {
        if (t_push <= t_pop) {
            t = t_push;
            t_push += push_dt;
            assert(ring_push(&r, pkt, PACKET) == PACKET); /* never overflows */
        } else {
            t = t_pop;
            t_pop += pop_dt;
            assert(ring_pop(&r, out, BURST) == BURST);    /* never underruns */
            assert(r.primed);
            if (hard_replace_at && !placed && t > hard_replace_at) { /* audio.c: |e| > AUDIO_RESYNC_US */
                placed = 1;
                assert(ring_place(&r, 2500) == 0);        /* ~57 ms late: pad silence */
                ring_set_target(&r, target + 2500);
                target += 2500;
            }
            if (t > 20 && r.fill_avg >= 0) {              /* after the first settling */
                double err = fabs((double) r.fill_avg / 32.0 - (double) target);
                if (err > worst) worst = err;
            }
        }
        assert(r.count < RING_FRAMES);
    }
    return worst;
}

int main(void)
{
    const double skews[] = { 0.0, 0.001, -0.001, 0.0005, -0.0005 };
    for (size_t i = 0; i < sizeof skews / sizeof *skews; i++) {
        double worst = run(skews[i], SECONDS, 3000 + PACKET / 2, 0);
        printf("skew %+.4f: worst |avg-target| %.0f frames, dropped %u repeated %u\n", skews[i], worst, r.dropped,
               r.repeated);
        assert(worst <= DRIFT_BAND_OUT + PACKET);
        if (skews[i] > 0) assert(r.dropped > 1000 && r.repeated == 0);
        if (skews[i] < 0) assert(r.repeated > 1000 && r.dropped == 0);
    }

    /* hard re-placement mid-stream with skew: back inside the band afterwards */
    double worst = run(0.001, 120, 3000 + PACKET / 2, 60);
    assert(worst <= 2500 + DRIFT_BAND_OUT + PACKET); /* fill_avg is re-seeded, so this only bounds the jump */
    assert(r.fill_avg >= 0 && llabs((long long) (r.fill_avg / 32) - (long long) r.target) <= DRIFT_BAND_OUT + PACKET);

    /* ring_place restarts the average; AUDIO_RESYNC_US in frames is far below the ring */
    assert((long) AUDIO_RESYNC_US * RING_RATE / 1000000 < RING_TARGET_MAX);

    /* placement error: packet lands behind 1000 queued frames, 4410 frames written, 410 played at t=1 s */
    int64_t e = av_audio_error_us(2000000 + 100000, 1000000, 410, 4410, 1000, RING_RATE);
    /* t_play = 1 s + (4410 + 1000 - 410) / 44100 s = 1 s + 113378 us */
    assert(e == 2100000 - (1000000 + 5000LL * 1000000 / RING_RATE));
    assert(av_audio_error_us(1113378, 1000000, 410, 4410, 1000, RING_RATE) == 1113378 - 1113378 + 0);

    puts("drift ok");
    return 0;
}
