/*
 * Audio path: AAC-ELD / AAC-LC access units -> MediaCodec -> playout ring -> AAudio.
 * Decoded PCM waits in a ring buffer. Each packet is placed so it plays at the same target time as video
 * (sender time + clock offset + target latency, docs/decisions/av-sync.md section 3): silence is padded or
 * audio discarded at start, after an underrun and on a large error; otherwise the ring fill target follows
 * the error and ring_pop trims clock drift. If the ring overflows, the newest samples are dropped.
 */
#include <aaudio/AAudio.h>
#include <android/log.h>
#include <math.h>
#include <media/NdkMediaCodec.h>
#include <media/NdkMediaFormat.h>
#include <pthread.h>
#include <stdatomic.h>
#include <string.h>
#include <time.h>

#include "audio.h"
#include "avclock.h"
#include "ring.h"

#define TAG "Nearpane"
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, TAG, __VA_ARGS__)
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, TAG, __VA_ARGS__)

#define RATE RING_RATE
#define CHANNELS RING_CHANNELS

/* MPEG-4 AudioSpecificConfig, 44.1 kHz stereo */
static const uint8_t ELD_CONFIG[] = { 0xf8, 0xe8, 0x50, 0x00 };
static const uint8_t LC_CONFIG[] = { 0x12, 0x10 };

static struct {
    pthread_mutex_t lock;
    AMediaCodec *codec;
    AAudioStream *stream;
    _Atomic float gain; /* written by the volume callback, read by the decode path */
    atomic_int muted, active; /* audio focus lost / a stream is open */
    atomic_int broken;   /* the output went away (HDMI or Bluetooth change): audio_decode reopens it */
    int64_t reopen_us;   /* earliest next try (a.lock) */
    /* playout ring, shared between the RAOP thread and the AAudio callback */
    pthread_mutex_t ring_lock;
    ring_t ring;
    int64_t written; /* frames handed to AAudio, silence included (ring_lock) */
    /* placement state, only touched under a.lock */
    offset_est_t off_a;          /* audio-only offset, used until the video offset exists */
    int ts_ok, ts_warned;        /* cached AAudio timestamp valid / failure logged */
    int64_t ts_pos, ts_us;       /* frame ts_pos plays at ts_us (CLOCK_MONOTONIC) */
    int64_t ts_next_us, open_us; /* next timestamp refresh, stream start */
    int32_t buf_frames;          /* AAudio buffer size: playout latency estimate without a timestamp */
    double tgt_f;                /* smoothed ring target, frames */
    int64_t lat_us, clamp_log_us, stat_us; /* last playout latency, rate limiters */
    int clamped;
} a = { .lock = PTHREAD_MUTEX_INITIALIZER, .ring_lock = PTHREAD_MUTEX_INITIALIZER, .gain = 1.0f };

static void close_locked(void)
{
    if (a.codec) { AMediaCodec_stop(a.codec); AMediaCodec_delete(a.codec); a.codec = NULL; }
    if (a.stream) { AAudioStream_close(a.stream); a.stream = NULL; }
    atomic_store(&a.active, 0);
}

static int64_t now_us(void)
{
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return (int64_t) t.tv_sec * 1000000 + t.tv_nsec / 1000;
}

/* Runs on the AAudio thread: never blocks (ring_lock is held for a copy), plays silence until placed. */
static aaudio_data_callback_result_t on_audio(AAudioStream *s, void *user, void *audio, int32_t numFrames)
{
    (void) s; (void) user;
    pthread_mutex_lock(&a.ring_lock);
    ring_pop(&a.ring, audio, (size_t) numFrames);
    a.written += numFrames;
    pthread_mutex_unlock(&a.ring_lock);
    return AAUDIO_CALLBACK_RESULT_CONTINUE;
}

/* AAudio error thread. The stream may not be closed from here, so only leave a note. */
static void on_error(AAudioStream *s, void *user, aaudio_result_t error)
{
    (void) s; (void) user;
    LOGI("audio output lost (%s), reopening", AAudio_convertResultToText(error));
    atomic_store(&a.broken, 1);
}

static int open_stream(void)
{
    AAudioStreamBuilder *b;
    if (AAudio_createStreamBuilder(&b) != AAUDIO_OK) return -1;
    AAudioStreamBuilder_setDirection(b, AAUDIO_DIRECTION_OUTPUT);
    AAudioStreamBuilder_setPerformanceMode(b, AAUDIO_PERFORMANCE_MODE_LOW_LATENCY);
    AAudioStreamBuilder_setFormat(b, AAUDIO_FORMAT_PCM_I16);
    AAudioStreamBuilder_setChannelCount(b, CHANNELS);
    AAudioStreamBuilder_setSampleRate(b, RATE);
    AAudioStreamBuilder_setDataCallback(b, on_audio, NULL);
    AAudioStreamBuilder_setErrorCallback(b, on_error, NULL);
    aaudio_result_t r = AAudioStreamBuilder_openStream(b, &a.stream);
    AAudioStreamBuilder_delete(b);
    if (r != AAUDIO_OK) { LOGE("AAudio open failed: %d", r); a.stream = NULL; return -1; }
    AAudioStream_setBufferSizeInFrames(a.stream, 4 * AAudioStream_getFramesPerBurst(a.stream));
    a.buf_frames = AAudioStream_getBufferSizeInFrames(a.stream);

    a.off_a = (offset_est_t) { 0 };
    a.ts_ok = a.ts_warned = 0;
    a.ts_next_us = 0;
    a.open_us = now_us();
    a.tgt_f = AUDIO_MIN_FILL;
    pthread_mutex_lock(&a.ring_lock);
    ring_reset(&a.ring);
    a.written = 0;
    pthread_mutex_unlock(&a.ring_lock);
    return AAudioStream_requestStart(a.stream) == AAUDIO_OK ? 0 : -1;
}

void audio_start(int ct)
{
    const uint8_t *config = ct == 8 ? ELD_CONFIG : LC_CONFIG;
    size_t config_len = ct == 8 ? sizeof(ELD_CONFIG) : sizeof(LC_CONFIG);

    pthread_mutex_lock(&a.lock);
    close_locked();
    if (ct != 8 && ct != 4) { LOGE("unsupported audio type %d", ct); goto out; }

    a.codec = AMediaCodec_createDecoderByType("audio/mp4a-latm");
    if (!a.codec) { LOGE("no AAC decoder"); goto out; }
    AMediaFormat *fmt = AMediaFormat_new();
    AMediaFormat_setString(fmt, AMEDIAFORMAT_KEY_MIME, "audio/mp4a-latm");
    AMediaFormat_setInt32(fmt, AMEDIAFORMAT_KEY_SAMPLE_RATE, RATE);
    AMediaFormat_setInt32(fmt, AMEDIAFORMAT_KEY_CHANNEL_COUNT, CHANNELS);
    AMediaFormat_setInt32(fmt, AMEDIAFORMAT_KEY_AAC_PROFILE, ct == 8 ? 39 : 2); /* ELD : LC */
    AMediaFormat_setBuffer(fmt, "csd-0", (void *) config, config_len);
    media_status_t st = AMediaCodec_configure(a.codec, fmt, NULL, NULL, 0);
    AMediaFormat_delete(fmt);
    if (st != AMEDIA_OK || AMediaCodec_start(a.codec) != AMEDIA_OK || open_stream()) {
        LOGE("audio start failed");
        close_locked();
        goto out;
    }
    atomic_store(&a.broken, 0);
    atomic_store(&a.active, 1);
    LOGI("audio started (type %d)", ct);
out:
    pthread_mutex_unlock(&a.lock);
}

/* Moves playback to the current output after on_error, at most one try per second (a.lock held). */
static void reopen_if_broken(int64_t now)
{
    if (!atomic_load(&a.broken) || now < a.reopen_us) return;
    a.reopen_us = now + 1000000;
    if (a.stream) { AAudioStream_close(a.stream); a.stream = NULL; }
    atomic_store(&a.broken, 0);
    if (open_stream()) {
        if (a.stream) { AAudioStream_close(a.stream); a.stream = NULL; }
        atomic_store(&a.broken, 1);
    } else {
        LOGI("audio output reopened");
    }
}

/* AAudio timestamp, refreshed at most every 200 ms (a.lock held; the call does not block). */
static void refresh_ts(int64_t now)
{
    if (now < a.ts_next_us) return;
    a.ts_next_us = now + 200000;
    int64_t pos, ns;
    if (AAudioStream_getTimestamp(a.stream, CLOCK_MONOTONIC, &pos, &ns) == AAUDIO_OK) {
        a.ts_pos = pos;
        a.ts_us = ns / 1000;
        a.ts_ok = 1;
    } else if (!a.ts_ok && !a.ts_warned && now - a.open_us > 2000000) {
        a.ts_warned = 1; /* INVALID_STATE right after start is normal; 2 s later it is not */
        LOGI("AAudio timestamps unavailable: assuming playout latency = buffer (%d frames)", a.buf_frames);
    }
}

/* Places one decoded packet on the shared clock and pushes it (a.lock held). */
static void place_and_push(const int16_t *pcm, int frames, int64_t ts, int64_t now)
{
    int64_t off = 0, lat = avclock_target_latency_us();
    int have = avclock_video_offset(&off);
    if (!have && a.off_a.have) { off = a.off_a.off; have = 1; }
    int synced = ts != 0 && have;
    int64_t target = ts + off + lat + AV_TRIM_US;
    long skip = 0;

    pthread_mutex_lock(&a.ring_lock);
    ring_t *r = &a.ring;
    int64_t t_ref = a.ts_ok ? a.ts_us : now;
    int64_t pos_ref = a.ts_ok ? a.ts_pos : a.written - a.buf_frames;
    int64_t e = synced ? av_audio_error_us(target, t_ref, pos_ref, a.written, r->count, RATE) : 0;
    a.lat_us = synced ? target - e - now : 0;
    /* frames of fill wanted: the packet's first frame at index count + e, its mean fill half a packet later */
    long want = (long) r->count + (long) (e * RATE / 1000000) + frames / 2;
    if (!synced) { /* no sync yet (AAC-LC): fixed cushion */
        want = AUDIO_MIN_FILL + (long) (lat * RATE / 1000000) - a.buf_frames;
        if (want < AUDIO_MIN_FILL) want = AUDIO_MIN_FILL;
    }
    if (!r->primed || (synced && (e > AUDIO_RESYNC_US || e < -AUDIO_RESYNC_US))) {
        skip = ring_place(r, want - frames / 2 - (long) r->count);
        r->primed = 1;
        a.tgt_f = (double) want;
    } else if (synced) {
        a.tgt_f += ((double) want - a.tgt_f) / 8;
    }
    a.clamped = a.tgt_f < AUDIO_MIN_FILL || a.tgt_f > RING_TARGET_MAX;
    ring_set_target(r, (size_t) (a.tgt_f > 0 ? a.tgt_f : 0));
    if (skip < frames) ring_push(r, pcm + skip * CHANNELS, (size_t) (frames - skip));
    pthread_mutex_unlock(&a.ring_lock);

    if (a.clamped && now - a.clamp_log_us > 5000000) {
        a.clamp_log_us = now;
        LOGI("audio target clamped (%.0f frames): playing %s", a.tgt_f, a.tgt_f < AUDIO_MIN_FILL ? "early" : "late");
    }
}

void audio_decode(const uint8_t *data, int len, int64_t ts_us)
{
    pthread_mutex_lock(&a.lock);
    if (!a.codec) goto out;
    int64_t now = now_us();
    reopen_if_broken(now);
    if (ts_us) offset_update(&a.off_a, now, ts_us);

    /* wait up to 10 ms for a free decoder input so a busy moment does not drop the packet */
    ssize_t i = AMediaCodec_dequeueInputBuffer(a.codec, 10000);
    if (i >= 0) {
        size_t cap;
        uint8_t *in = AMediaCodec_getInputBuffer(a.codec, i, &cap);
        int n = (size_t) len <= cap ? len : 0;
        if (n) memcpy(in, data, n);
        AMediaCodec_queueInputBuffer(a.codec, i, 0, n, ts_us, 0);
    }
    if (a.stream) refresh_ts(now);

    AMediaCodecBufferInfo info;
    ssize_t o;
    float gain = atomic_load(&a.muted) ? 0.0f : atomic_load(&a.gain);
    while ((o = AMediaCodec_dequeueOutputBuffer(a.codec, &info, 0)) >= 0) {
        size_t cap;
        int16_t *pcm = (int16_t *) (AMediaCodec_getOutputBuffer(a.codec, o, &cap) + info.offset);
        int samples = info.size / 2;
        if (gain != 1.0f) {
            for (int s = 0; s < samples; s++) pcm[s] = (int16_t) (pcm[s] * gain);
        }
        if (a.stream) place_and_push(pcm, samples / CHANNELS, info.presentationTimeUs, now);
        AMediaCodec_releaseOutputBuffer(a.codec, o, false);
    }
#ifdef NEARPANE_STATS
    if (now - a.stat_us >= 1000000) {
        a.stat_us = now;
        pthread_mutex_lock(&a.ring_lock);
        LOGI("audio: fill avg %.1f ms target %.1f ms (ring %zu) playout latency %.1f ms drift corr %u (drop %u rep %u)%s",
             (double) a.ring.fill_avg * 1000 / (32.0 * RATE), a.ring.target * 1000.0 / RATE, a.ring.count,
             a.lat_us / 1000.0, a.ring.dropped + a.ring.repeated, a.ring.dropped, a.ring.repeated,
             a.clamped ? " CLAMPED" : "");
        pthread_mutex_unlock(&a.ring_lock);
    }
#endif
out:
    pthread_mutex_unlock(&a.lock);
}

void audio_flush(void)
{
    pthread_mutex_lock(&a.lock);
    if (a.codec) AMediaCodec_flush(a.codec);
    pthread_mutex_unlock(&a.lock);
    /* drop audio queued before the flush (seek, pause) so it never plays late */
    pthread_mutex_lock(&a.ring_lock);
    ring_reset(&a.ring);
    pthread_mutex_unlock(&a.ring_lock);
}

void audio_stop(void)
{
    pthread_mutex_lock(&a.lock);
    close_locked();
    pthread_mutex_unlock(&a.lock);
}

void audio_set_volume_db(float db)
{
    atomic_store(&a.gain, db <= -144.0f ? 0.0f : powf(10.0f, db / 20.0f));
}

void audio_set_muted(int muted) { atomic_store(&a.muted, muted ? 1 : 0); }

int audio_active(void) { return atomic_load(&a.active); }
