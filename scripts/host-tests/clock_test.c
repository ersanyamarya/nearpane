/* Host test for the offset estimator, target and release decision (app/src/main/cpp/avclock.h). */
#include <assert.h>
#include <stdio.h>

#include "avclock.h"

static void offset_follows_min_and_rises_slowly(void)
{
    offset_est_t e = {0};
    int64_t ts = 0, now = 1000000;
    assert(offset_update(&e, now, ts) == 1000000);           /* first sample */
    now += 16667; ts += 16667;
    assert(offset_update(&e, now + 30000, ts) <= 1000000 + 100); /* jittery frame: rise <= 2000 ppm of dt (93 us) */
    int64_t o = offset_update(&e, now + 100000, ts);
    assert(o - 1000000 < 300);
    assert(offset_update(&e, now - 5000, ts) == 1000000 - 5000); /* falls at once */
}

static void offset_tracks_skew(void)
{
    /* receiver clock runs 1000 ppm fast for 60 s: the estimate follows within the rise limit */
    offset_est_t e = {0};
    int64_t ts = 0, now = 5000000, last = 0;
    for (int i = 0; i < 3600; i++) {
        ts += 16667;
        now += 16667 + 17; /* +1000 ppm */
        last = offset_update(&e, now, ts);
    }
    assert(last == now - ts);
}

static void target_clamps(void)
{
    assert(av_target_us(0, 1000000, 100000, 1000000) == 1100000);
    assert(av_target_us(0, 5000000, 100000, 1000000) == 1000000 + MAX_AHEAD_US);
    assert(av_target_us(0, 0, 100000, 1000000) == 1000000);
}

static void actions(void)
{
    int64_t at = -1, period = 16667;
    assert(av_video_action(1000000, 1000000 + RELEASE_LEAD_US + 1, period, 0, RELEASE_LEAD_US, &at) == AV_HOLD);
    assert(av_video_action(1000000, 1000000 + RELEASE_LEAD_US, period, 0, RELEASE_LEAD_US, &at) == AV_RENDER);
    assert(at == 1000000 + RELEASE_LEAD_US);
    assert(av_video_action(1000000, 1000000 - period, period, 0, RELEASE_LEAD_US, &at) == AV_RENDER); /* on the edge */
    assert(at == 1000000);
    assert(av_video_action(1000000, 1000000 - period - 1, period, 0, RELEASE_LEAD_US, &at) == AV_DROP);
    assert(av_video_action(1000000, 1000000 - period - 1, period, LATE_STREAK_MAX - 1, RELEASE_LEAD_US, &at) == AV_DROP);
    assert(av_video_action(1000000, 1000000 - period - 1, period, LATE_STREAK_MAX, RELEASE_LEAD_US, &at) == AV_RENDER);
    assert(at == 1000000);
}

static void period_ewma(void)
{
    int64_t p = PERIOD_START_US;
    for (int i = 0; i < 100; i++) p = av_period_update(p, 33333);
    assert(p > 33000 && p <= 33333);
    for (int i = 0; i < 100; i++) p = av_period_update(p, 1000); /* clamped */
    assert(p == PERIOD_MIN_US);
    assert(av_period_update(p, 2500000) == p && av_period_update(p, 0) == p); /* gaps ignored */
}

int main(void)
{
    offset_follows_min_and_rises_slowly();
    offset_tracks_skew();
    target_clamps();
    actions();
    period_ewma();
    puts("clock ok");
    return 0;
}
