/*
 * Playout ring for decoded PCM (interleaved 16-bit stereo). No platform dependencies, so it is
 * unit-tested on the host (scripts/host-tests). Locking is the caller's job: the RAOP thread
 * pushes and the audio callback pops, both under one mutex.
 */
#ifndef NEARPANE_RING_H
#define NEARPANE_RING_H

#include <stddef.h>
#include <stdint.h>

#define RING_RATE 44100
#define RING_CHANNELS 2
#define RING_FRAMES (RING_RATE * 3 / 10)   /* 300 ms: upper bound on latency */
#define PRIME_FRAMES (RING_RATE * 8 / 100) /* 80 ms: cushion built before playback (and again after an underrun) */

typedef struct {
    int16_t buf[RING_FRAMES * RING_CHANNELS];
    size_t head, count; /* in frames */
    int primed;
} ring_t;

/* Empties the ring and waits for the cushion to build again. */
void ring_reset(ring_t *r);

/* Appends up to `frames`; when full the newest samples are dropped. Returns frames stored. */
size_t ring_push(ring_t *r, const int16_t *pcm, size_t frames);

/*
 * Fills `out` with exactly `frames` frames. Plays silence until the cushion is built, and
 * pads with silence on an underrun (which also rebuilds the cushion). Returns frames of real audio.
 */
size_t ring_pop(ring_t *r, int16_t *out, size_t frames);

#endif
