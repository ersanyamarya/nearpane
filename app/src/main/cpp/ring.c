#include "ring.h"

#include <string.h>

#define FILL_SCALE ((int64_t) 1 << FILL_AVG_SHIFT)

void ring_reset(ring_t *r)
{
    r->head = r->count = 0;
    r->primed = 0;
    r->target = AUDIO_MIN_FILL;
    r->fill_avg = -1;
    r->since_corr = 0;
    r->correcting = 0;
    r->dropped = r->repeated = 0;
}

void ring_set_target(ring_t *r, size_t target_frames)
{
    if (target_frames < AUDIO_MIN_FILL) target_frames = AUDIO_MIN_FILL;
    if (target_frames > RING_TARGET_MAX) target_frames = RING_TARGET_MAX;
    r->target = target_frames;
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

size_t ring_discard(ring_t *r, size_t frames)
{
    if (frames > r->count) frames = r->count;
    r->head = (r->head + frames) % RING_FRAMES;
    r->count -= frames;
    return frames;
}

size_t ring_place(ring_t *r, long e_frames)
{
    size_t left = 0;
    if (e_frames > 0) {
        size_t room = RING_FRAMES - r->count;
        size_t n = (size_t) e_frames < room ? (size_t) e_frames : room;
        for (size_t f = 0; f < n; f++) {
            size_t w = (r->head + r->count + f) % RING_FRAMES;
            r->buf[w * RING_CHANNELS] = r->buf[w * RING_CHANNELS + 1] = 0;
        }
        r->count += n;
    } else if (e_frames < 0) {
        size_t want = (size_t) -e_frames;
        left = want - ring_discard(r, want);
    }
    r->fill_avg = -1;
    r->since_corr = 0;
    r->correcting = 0;
    return left;
}

int ring_drift_step(ring_t *r)
{
    int64_t err = r->fill_avg - (int64_t) r->target * FILL_SCALE;
    int64_t mag = err < 0 ? -err : err;
    if (!r->correcting) {
        if (mag > DRIFT_BAND_OUT * FILL_SCALE) { r->correcting = 1; r->since_corr = 0; }
    } else if (mag <= DRIFT_BAND_IN * FILL_SCALE) {
        r->correcting = 0;
    }
    if (!r->correcting || ++r->since_corr < DRIFT_EVERY) return 0;
    r->since_corr = 0;
    return err > 0 ? -1 : 1;
}

size_t ring_pop(ring_t *r, int16_t *out, size_t frames)
{
    size_t n = 0;
    if (r->primed) {
        int64_t now = (int64_t) r->count * FILL_SCALE;
        if (r->fill_avg < 0) r->fill_avg = now;
        else r->fill_avg += (now - r->fill_avg) >> FILL_AVG_SHIFT;
        while (n < frames && r->count > 0) {
            int d = ring_drift_step(r);
            if (d < 0 && r->count > 1) { /* fill too high: skip one frame */
                r->head = (r->head + 1) % RING_FRAMES;
                r->count--;
                r->dropped++;
            }
            out[n * RING_CHANNELS] = r->buf[r->head * RING_CHANNELS];
            out[n * RING_CHANNELS + 1] = r->buf[r->head * RING_CHANNELS + 1];
            if (d > 0) { /* fill too low: play this frame twice */
                r->repeated++;
            } else {
                r->head = (r->head + 1) % RING_FRAMES;
                r->count--;
            }
            n++;
        }
        if (r->count == 0) r->primed = 0; /* ran dry: placement restarts it */
    }
    memset(out + n * RING_CHANNELS, 0, (frames - n) * RING_CHANNELS * sizeof(int16_t));
    return n;
}
