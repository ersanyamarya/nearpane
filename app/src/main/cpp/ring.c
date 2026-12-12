#include "ring.h"

#include <string.h>

void ring_reset(ring_t *r)
{
    r->head = r->count = 0;
    r->primed = 0;
}

size_t ring_push(ring_t *r, const int16_t *pcm, size_t frames)
{
    size_t room = RING_FRAMES - r->count;
    if (frames > room) frames = room;
    for (size_t f = 0; f < frames; f++) {
        size_t w = (r->head + r->count + f) % RING_FRAMES;
        r->buf[w * RING_CHANNELS] = pcm[f * RING_CHANNELS];
        r->buf[w * RING_CHANNELS + 1] = pcm[f * RING_CHANNELS + 1];
    }
    r->count += frames;
    return frames;
}

size_t ring_pop(ring_t *r, int16_t *out, size_t frames)
{
    size_t n = 0;
    if (!r->primed && r->count >= PRIME_FRAMES) r->primed = 1;
    if (r->primed) {
        n = r->count < frames ? r->count : frames;
        for (size_t f = 0; f < n; f++) {
            size_t i = (r->head + f) % RING_FRAMES;
            out[f * RING_CHANNELS] = r->buf[i * RING_CHANNELS];
            out[f * RING_CHANNELS + 1] = r->buf[i * RING_CHANNELS + 1];
        }
        r->head = (r->head + n) % RING_FRAMES;
        r->count -= n;
        if (r->count == 0) r->primed = 0; /* ran dry: rebuild the cushion before resuming */
    }
    memset(out + n * RING_CHANNELS, 0, (frames - n) * RING_CHANNELS * sizeof(int16_t));
    return n;
}
