/* Host test for the playout ring (app/src/main/cpp/ring.c). Drift behaviour: drift_test.c. */
#include <assert.h>
#include <stdio.h>
#include <string.h>

#include "ring.c"

#define N 3528 /* 80 ms: a typical fill; the target is set to it so no drift correction kicks in */

static ring_t r;

static void fill(int16_t *pcm, size_t frames, int16_t start)
{
    for (size_t f = 0; f < frames; f++) {
        pcm[f * RING_CHANNELS] = (int16_t) (start + f);
        pcm[f * RING_CHANNELS + 1] = (int16_t) -(start + f);
    }
}

static int16_t in[RING_FRAMES * RING_CHANNELS], out[RING_FRAMES * RING_CHANNELS];

/* reset, push n frames, target = n, mark primed (audio.c's placement does this) */
static void load(size_t n, int16_t start)
{
    ring_reset(&r);
    fill(in, n, start);
    assert(ring_push(&r, in, n) == n);
    ring_set_target(&r, n);
    r.primed = 1;
}

static void test_silence_until_primed(void)
{
    ring_reset(&r);
    fill(in, N, 1);
    ring_push(&r, in, N);
    memset(out, 0x7f, sizeof out);
    assert(ring_pop(&r, out, 64) == 0);
    for (int i = 0; i < 64 * RING_CHANNELS; i++) assert(out[i] == 0);
    assert(r.count == N); /* nothing consumed while not primed */
}

static void test_push_pop_order(void)
{
    load(N, 1);
    assert(ring_pop(&r, out, 100) == 100);
    for (int f = 0; f < 100; f++) {
        assert(out[f * 2] == f + 1);
        assert(out[f * 2 + 1] == -(f + 1));
    }
    assert(r.count == N - 100);
}

static void test_wraparound(void)
{
    ring_reset(&r);
    r.head = RING_FRAMES - 10; /* the write straddles the end of the buffer */
    fill(in, N, 1);
    ring_push(&r, in, N);
    ring_set_target(&r, N);
    r.primed = 1;
    assert(ring_pop(&r, out, N) == N);
    for (size_t f = 0; f < N; f++) assert(out[f * 2] == (int16_t) (f + 1));
}

static void test_overflow_drops_newest(void)
{
    ring_reset(&r);
    fill(in, RING_FRAMES, 1);
    assert(ring_push(&r, in, RING_FRAMES) == RING_FRAMES);
    assert(ring_push(&r, in, 50) == 0); /* full: the extra samples are dropped */
    assert(r.count == RING_FRAMES);
    r.primed = 1;
    assert(ring_pop(&r, out, 1) == 1 && out[0] == 1); /* the oldest audio is still first */
}

static void test_underrun_pads_and_unprimes(void)
{
    load(N, 1);
    memset(out, 0x7f, sizeof out);
    assert(ring_pop(&r, out, N + 20) == N); /* ran dry */
    for (int f = N; f < N + 20; f++) assert(out[f * 2] == 0 && out[f * 2 + 1] == 0);
    assert(!r.primed);
    ring_push(&r, in, 10); /* not primed again: silent until audio.c places it */
    assert(ring_pop(&r, out, 10) == 0);
}

static void test_reset(void)
{
    load(N, 1);
    ring_pop(&r, out, 10);
    ring_reset(&r);
    assert(r.count == 0 && r.head == 0 && !r.primed && r.target == AUDIO_MIN_FILL && r.fill_avg < 0);
    assert(ring_pop(&r, out, 10) == 0);
}

static void test_target_clamp(void)
{
    ring_set_target(&r, 1);
    assert(r.target == AUDIO_MIN_FILL);
    ring_set_target(&r, RING_FRAMES);
    assert(r.target == RING_TARGET_MAX);
    ring_set_target(&r, 5000);
    assert(r.target == 5000);
}

static void test_discard_and_place(void)
{
    load(1000, 1);
    assert(ring_discard(&r, 300) == 300 && r.count == 700);
    assert(ring_pop(&r, out, 1) == 1 && out[0] == 301);
    assert(ring_discard(&r, 5000) == 699 && r.count == 0);

    load(1000, 1);
    assert(ring_place(&r, 200) == 0 && r.count == 1200); /* silence appended after the audio */
    assert(r.fill_avg < 0 && !r.correcting);
    assert(ring_pop(&r, out, 1200) == 1200);
    assert(out[0] == 1 && out[999 * 2] == 1000 && out[1000 * 2] == 0 && out[1199 * 2 + 1] == 0);

    load(1000, 1);
    assert(ring_place(&r, -400) == 0 && r.count == 600); /* oldest audio discarded */
    assert(ring_pop(&r, out, 1) == 1 && out[0] == 401);
    load(100, 1);
    assert(ring_place(&r, -250) == 150 && r.count == 0); /* the rest comes off the next packet */

    ring_reset(&r);
    assert(ring_place(&r, RING_FRAMES + 500) == 0 && r.count == RING_FRAMES); /* limited by room */
}

static void test_drift_step_hysteresis(void)
{
    ring_reset(&r);
    ring_set_target(&r, 3000);
    r.fill_avg = (int64_t) 3000 * 32 + (DRIFT_BAND_OUT * 32); /* exactly at the band: idle */
    assert(ring_drift_step(&r) == 0 && !r.correcting);
    r.fill_avg += 1; /* just outside: start, first correction after DRIFT_EVERY frames */
    for (int i = 1; i < DRIFT_EVERY; i++) assert(ring_drift_step(&r) == 0 && r.correcting);
    assert(ring_drift_step(&r) == -1); /* too full: drop */
    r.fill_avg = (int64_t) 3000 * 32 + DRIFT_BAND_IN * 32 + 1; /* inside OUT but above IN: keep going */
    for (int i = 1; i < DRIFT_EVERY; i++) assert(ring_drift_step(&r) == 0 && r.correcting);
    assert(ring_drift_step(&r) == -1);
    r.fill_avg = (int64_t) 3000 * 32 + DRIFT_BAND_IN * 32; /* at IN: stop */
    assert(ring_drift_step(&r) == 0 && !r.correcting);
    r.fill_avg = (int64_t) 2000 * 32; /* too empty: repeat */
    for (int i = 1; i < DRIFT_EVERY; i++) assert(ring_drift_step(&r) == 0);
    assert(ring_drift_step(&r) == 1);
}

static void test_pop_corrects(void)
{
    /* far too full for the target: one frame is dropped per DRIFT_EVERY popped */
    load(3000, 1);
    ring_set_target(&r, 1000);
    size_t popped = 0;
    while (popped < 2000) popped += ring_pop(&r, out, 100);
    assert(r.dropped >= 4 && r.dropped <= 6 && r.repeated == 0);
    /* too empty: frames are repeated, never consumed */
    load(1000, 1);
    ring_set_target(&r, 3000);
    popped = 0;
    while (popped < 800) popped += ring_pop(&r, out, 100);
    assert(r.repeated >= 1 && r.dropped == 0 && r.count == 1000 - 800 + r.repeated);
}

int main(void)
{
    test_silence_until_primed();
    test_push_pop_order();
    test_wraparound();
    test_overflow_drops_newest();
    test_underrun_pads_and_unprimes();
    test_reset();
    test_target_clamp();
    test_discard_and_place();
    test_drift_step_hysteresis();
    test_pop_corrects();
    puts("ring ok");
    return 0;
}
