/*
 * Pure A/V timing helpers (no Android includes, host-tested by scripts/host-tests/{pts,clock,idr}_test.c).
 * Values and rationale: docs/decisions/av-sync.md. All times are microseconds; the receiver clock is
 * CLOCK_MONOTONIC, the sender clock T_s is ntp_time_remote / 1000.
 */
#ifndef AVCLOCK_H
#define AVCLOCK_H

#include <stddef.h>
#include <stdint.h>

#define TARGET_LATENCY_SMOOTH_US 100000
#define TARGET_LATENCY_LOWEST_US 40000
#define AV_TRIM_US 0               /* audio-only shift, set from the clapper test */
#define RELEASE_LEAD_US 33000
#define MAX_AHEAD_US 250000
#define JITTER_FRAMES_SMOOTH 3
#define JITTER_FRAMES_LOWEST 1
#define DRAIN_WAIT_MAX_US 10000
#define LATE_STREAK_MAX 3
#define OFFSET_RISE_PPM 2000
#define PERIOD_MIN_US 8333
#define PERIOD_MAX_US 50000
#define PERIOD_START_US 16667
#define IDR_WAIT_MAX_US 2000000

/* Video offset published by native_bridge.c for the audio path: arrival_mono - T_s (decaying minimum).
 * Returns 1 and sets *off_us once the first video frame has arrived (since the last reset), else 0.
 * Any thread. Audio target = T_s(audio) + off + avclock_target_latency_us() + AV_TRIM_US. */
int avclock_video_offset(int64_t *off_us);
int64_t avclock_target_latency_us(void); /* by mode (Native.setLowLatency) */

/* ---- offset estimator ---- */

typedef struct { int64_t off, last_arrival_us; int have; } offset_est_t;

/* Decaying minimum of arrival_us - ts_us: falls at once, rises at most OFFSET_RISE_PPM. Returns the estimate. */
static inline int64_t offset_update(offset_est_t *e, int64_t arrival_us, int64_t ts_us)
{
    int64_t s = arrival_us - ts_us;
    if (!e->have || s < e->off) {
        e->off = s;
        e->have = 1;
    } else {
        int64_t dt = arrival_us - e->last_arrival_us;
        int64_t max_rise = dt > 0 ? dt * OFFSET_RISE_PPM / 1000000 : 0;
        int64_t rise = s - e->off;
        e->off += rise < max_rise ? rise : max_rise;
    }
    e->last_arrival_us = arrival_us;
    return e->off;
}

/* T_s + off + latency, at most MAX_AHEAD_US from now and not before now. */
static inline int64_t av_target_us(int64_t ts_us, int64_t off_us, int64_t latency_us, int64_t now_us)
{
    int64_t t = ts_us + off_us + latency_us;
    if (t > now_us + MAX_AHEAD_US) t = now_us + MAX_AHEAD_US;
    if (t < now_us) t = now_us;
    return t;
}

/* ---- frame period ---- */

/* EWMA (1/8) of sender timestamp deltas; ignores gaps (static screen sends nothing) and clamps the result. */
static inline int64_t av_period_update(int64_t period_us, int64_t delta_us)
{
    if (delta_us <= 0 || delta_us > 100000) return period_us;
    period_us += (delta_us - period_us) / 8;
    if (period_us < PERIOD_MIN_US) period_us = PERIOD_MIN_US;
    if (period_us > PERIOD_MAX_US) period_us = PERIOD_MAX_US;
    return period_us;
}

/* ---- release decision ---- */

typedef enum { AV_HOLD, AV_DROP, AV_RENDER } av_action_t;

/* HOLD while the target is more than lead_us away; DROP if later than one period (unless late_streak already
 * reached LATE_STREAK_MAX: then render it); else RENDER at max(target, now) in *release_at_us. */
static inline av_action_t av_video_action(int64_t now_us, int64_t target_us, int64_t period_us, int late_streak,
                                          int64_t lead_us, int64_t *release_at_us)
{
    if (target_us - now_us > lead_us) return AV_HOLD;
    if (now_us > target_us + period_us && late_streak < LATE_STREAK_MAX) return AV_DROP;
    *release_at_us = target_us > now_us ? target_us : now_us;
    return AV_RENDER;
}

/* ---- PTS ---- */

typedef struct { int64_t last_in_us, last_pts_us; int started; } pts_map_t;

/* ts_us = ntp_time_remote / 1000. Strictly increasing; first call 0; gaps pass through; duplicates, reorders and
 * resets advance by 1 us; ts_us == 0 (unknown) advances by one default period. */
static inline int64_t pts_map_next(pts_map_t *m, int64_t ts_us)
{
    int64_t pts;
    if (!m->started) {
        pts = 0;
        m->started = 1;
    } else if (ts_us == 0) {
        pts = m->last_pts_us + PERIOD_START_US;
    } else {
        int64_t d = ts_us - m->last_in_us;
        pts = m->last_pts_us + (d > 0 ? d : 1);
    }
    if (ts_us) m->last_in_us = ts_us;
    m->last_pts_us = pts;
    return pts;
}

/* ---- audio placement ---- */

/* target - t_play, µs. A packet whose first frame lands at ring index `count` plays at
 * ts_time_us + (written + count - ts_pos) / rate, where (ts_pos, ts_time_us) is an AAudio timestamp
 * (frame ts_pos plays at ts_time_us) and `written` the frames handed to AAudio so far. > 0: plays early. */
static inline int64_t av_audio_error_us(int64_t target_us, int64_t ts_time_us, int64_t ts_pos, int64_t written,
                                        size_t count, int rate)
{
    return target_us - (ts_time_us + (written + (int64_t) count - ts_pos) * 1000000 / rate);
}

/* ---- H.264 Annex B (UxPlay replaces each length prefix with 00 00 00 01) ---- */

/* Offset of the next start code (00 00 01) at or after i, or len. *nal_at is the offset of the NAL header byte. */
static inline int nal_next(const uint8_t *p, int len, int i, int *nal_at)
{
    for (; i + 2 < len; i++) {
        if (p[i] == 0 && p[i + 1] == 0 && p[i + 2] == 1) {
            *nal_at = i + 3;
            return i;
        }
    }
    *nal_at = len;
    return len;
}

/* 1 if the access unit contains an IDR slice (NAL type 5). */
static inline int nal_has_idr(const uint8_t *p, int len)
{
    int at, i = nal_next(p, len, 0, &at);
    while (i < len) {
        if (at < len && (p[at] & 0x1f) == 5) return 1;
        i = nal_next(p, len, at, &at);
    }
    return 0;
}

/* Length of the leading run of SPS (7) / PPS (8) NALs (including their start codes), 0 if the unit does not
 * begin with one. The result, fed to a new decoder as csd-0, lets a later IDR without parameter sets decode. */
static inline int nal_param_sets_len(const uint8_t *p, int len)
{
    int at, i = nal_next(p, len, 0, &at);
    int end = 0;
    while (i < len && at < len && ((p[at] & 0x1f) == 7 || (p[at] & 0x1f) == 8)) {
        int next_at, next = nal_next(p, len, at, &next_at);
        /* the 4-byte start code's leading zero belongs to the next NAL, not to this one */
        end = next < len && next > at && p[next - 1] == 0 ? next - 1 : next;
        i = next;
        at = next_at;
    }
    return end;
}

#endif
