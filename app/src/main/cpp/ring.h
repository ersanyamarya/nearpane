/*
 * Playout ring for decoded PCM (interleaved 16-bit stereo). No platform dependencies, so it is
 * unit-tested on the host (scripts/host-tests). Locking is the caller's job: the RAOP thread
 * pushes and the audio callback pops, both under one mutex.
 * Placement and drift values: docs/decisions/av-sync.md (sections 3, 4).
 */
#ifndef NEARPANE_RING_H
#define NEARPANE_RING_H

#include <stddef.h>
#include <stdint.h>

#define RING_RATE 44100
#define RING_CHANNELS 2
#define RING_FRAMES (RING_RATE * 3 / 10)           /* 300 ms: upper bound on latency */
#define AUDIO_MIN_FILL (RING_RATE * 20 / 1000)     /* 882 frames: floor for the target */
#define RING_TARGET_MAX (RING_RATE * 200 / 1000)   /* 8820 frames: ceiling for the target */
#define AUDIO_RESYNC_US 40000                      /* larger timing error: hard re-place, no drift correction */
#define DRIFT_BAND_OUT 441                         /* frames (10 ms): start correcting */
#define DRIFT_BAND_IN 88                           /* frames (2 ms): stop correcting */
#define DRIFT_EVERY 400                            /* while correcting: 1 frame per 400 popped = 2500 ppm */
#define FILL_AVG_SHIFT 5                           /* fill_avg is frames * 2^5, EWMA 1/32 per ring_pop */

typedef struct {
    int16_t buf[RING_FRAMES * RING_CHANNELS];
    size_t head, count; /* in frames */
    int primed;         /* set by the caller (audio.c) once the first frame is placed; cleared on underrun */
    size_t target;      /* wanted average fill, frames */
    int64_t fill_avg;   /* smoothed fill * 2^FILL_AVG_SHIFT; < 0 = not yet seeded */
    size_t since_corr;  /* frames popped since the last correction */
    int correcting;
    uint32_t dropped, repeated;
} ring_t;

/* Empties the ring, not primed, target AUDIO_MIN_FILL. */
void ring_reset(ring_t *r);

/* Clamps to [AUDIO_MIN_FILL, RING_TARGET_MAX]. */
void ring_set_target(ring_t *r, size_t target_frames);

/* Appends up to `frames`; when full the newest samples are dropped. Returns frames stored. */
size_t ring_push(ring_t *r, const int16_t *pcm, size_t frames);

/* Drops from the head, returns frames dropped. */
size_t ring_discard(ring_t *r, size_t frames);

/*
 * Hard re-placement: e_frames > 0 appends that much silence (up to the room left), e_frames < 0 discards
 * from the head. Returns the frames still to be discarded (from the next packet) when the ring ran out.
 * Restarts the fill average and drift state.
 */
size_t ring_place(ring_t *r, long e_frames);

/* Drift decision for one popped frame (uses fill_avg, target, hysteresis): -1 drop one, +1 repeat one, 0 none. */
int ring_drift_step(ring_t *r);

/*
 * Fills `out` with exactly `frames` frames. Plays silence until `primed` and pads with silence on an
 * underrun (which clears `primed`). Applies ring_drift_step per frame. Returns frames of real audio.
 */
size_t ring_pop(ring_t *r, int16_t *out, size_t frames);

#endif
