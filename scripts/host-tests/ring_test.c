/* Host test for the playout ring (app/src/main/cpp/ring.c). */
#include <assert.h>
#include <stdio.h>
#include <string.h>

#include "ring.c"

static ring_t r;

static void fill(int16_t *pcm, size_t frames, int16_t start)
{
    for (size_t f = 0; f < frames; f++) {
        pcm[f * RING_CHANNELS] = (int16_t) (start + f);
        pcm[f * RING_CHANNELS + 1] = (int16_t) -(start + f);
    }
}

static int16_t in[RING_FRAMES * RING_CHANNELS], out[RING_FRAMES * RING_CHANNELS];

static void test_silence_until_primed(void)
{
    ring_reset(&r);
    fill(in, PRIME_FRAMES - 1, 1);
    assert(ring_push(&r, in, PRIME_FRAMES - 1) == PRIME_FRAMES - 1);
    memset(out, 0x7f, sizeof out);
    assert(ring_pop(&r, out, 64) == 0);
    for (int i = 0; i < 64 * RING_CHANNELS; i++) assert(out[i] == 0);
    assert(r.count == PRIME_FRAMES - 1); /* nothing consumed while priming */
}

static void test_push_pop_order(void)
{
    ring_reset(&r);
    fill(in, PRIME_FRAMES, 1);
    ring_push(&r, in, PRIME_FRAMES);
    assert(ring_pop(&r, out, 100) == 100);
    for (int f = 0; f < 100; f++) {
        assert(out[f * 2] == f + 1);
        assert(out[f * 2 + 1] == -(f + 1));
    }
    assert(r.count == PRIME_FRAMES - 100);
}

static void test_wraparound(void)
{
    ring_reset(&r);
    r.head = RING_FRAMES - 10; /* the write straddles the end of the buffer */
    fill(in, PRIME_FRAMES, 1);
    ring_push(&r, in, PRIME_FRAMES);
    assert(ring_pop(&r, out, PRIME_FRAMES) == PRIME_FRAMES);
    for (size_t f = 0; f < PRIME_FRAMES; f++) assert(out[f * 2] == (int16_t) (f + 1));
}

static void test_overflow_drops_newest(void)
{
    ring_reset(&r);
    fill(in, RING_FRAMES, 1);
    assert(ring_push(&r, in, RING_FRAMES) == RING_FRAMES);
    assert(ring_push(&r, in, 50) == 0); /* full: the extra samples are dropped */
    assert(r.count == RING_FRAMES);
    assert(ring_pop(&r, out, 1) == 1 && out[0] == 1); /* the oldest audio is still first */
}

static void test_underrun_pads_and_reprimes(void)
{
    ring_reset(&r);
    fill(in, PRIME_FRAMES, 1);
    ring_push(&r, in, PRIME_FRAMES);
    memset(out, 0x7f, sizeof out);
    assert(ring_pop(&r, out, PRIME_FRAMES + 20) == PRIME_FRAMES); /* ran dry */
    for (int f = PRIME_FRAMES; f < PRIME_FRAMES + 20; f++) assert(out[f * 2] == 0 && out[f * 2 + 1] == 0);
    assert(!r.primed);
    ring_push(&r, in, 10); /* below the cushion: still silent */
    assert(ring_pop(&r, out, 10) == 0);
}

static void test_reset(void)
{
    fill(in, PRIME_FRAMES, 1);
    ring_push(&r, in, PRIME_FRAMES);
    ring_pop(&r, out, 10);
    ring_reset(&r);
    assert(r.count == 0 && r.head == 0 && !r.primed);
    assert(ring_pop(&r, out, 10) == 0);
}

int main(void)
{
    test_silence_until_primed();
    test_push_pop_order();
    test_wraparound();
    test_overflow_drops_newest();
    test_underrun_pads_and_reprimes();
    test_reset();
    puts("ring ok");
    return 0;
}
