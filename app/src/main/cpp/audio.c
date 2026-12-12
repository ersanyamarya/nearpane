/*
 * Audio path: AAC-ELD / AAC-LC access units -> MediaCodec -> playout ring -> AAudio.
 * Timestamps are ignored. Decoded PCM waits in a small ring buffer that must fill
 * to PRIME_FRAMES before playback starts, so Wi-Fi jitter is absorbed instead of
 * becoming gaps. If the ring overflows, the newest samples are dropped to keep
 * latency bounded.
 */
#include <aaudio/AAudio.h>
#include <android/log.h>
#include <math.h>
#include <media/NdkMediaCodec.h>
#include <media/NdkMediaFormat.h>
#include <pthread.h>
#include <stdatomic.h>
#include <string.h>

#include "audio.h"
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
    /* playout ring, shared between the RAOP thread and the AAudio callback */
    pthread_mutex_t ring_lock;
    ring_t ring;
} a = { .lock = PTHREAD_MUTEX_INITIALIZER, .ring_lock = PTHREAD_MUTEX_INITIALIZER, .gain = 1.0f };

static void close_locked(void)
{
    if (a.codec) { AMediaCodec_stop(a.codec); AMediaCodec_delete(a.codec); a.codec = NULL; }
    if (a.stream) { AAudioStream_close(a.stream); a.stream = NULL; }
}

/* Runs on the AAudio thread: never blocks, plays silence until the cushion is built. */
static aaudio_data_callback_result_t on_audio(AAudioStream *s, void *user, void *audio, int32_t numFrames)
{
    (void) s; (void) user;
    pthread_mutex_lock(&a.ring_lock);
    ring_pop(&a.ring, audio, (size_t) numFrames);
    pthread_mutex_unlock(&a.ring_lock);
    return AAUDIO_CALLBACK_RESULT_CONTINUE;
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
    aaudio_result_t r = AAudioStreamBuilder_openStream(b, &a.stream);
    AAudioStreamBuilder_delete(b);
    if (r != AAUDIO_OK) { LOGE("AAudio open failed: %d", r); a.stream = NULL; return -1; }
    AAudioStream_setBufferSizeInFrames(a.stream, 4 * AAudioStream_getFramesPerBurst(a.stream));

    pthread_mutex_lock(&a.ring_lock);
    ring_reset(&a.ring);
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
    LOGI("audio started (type %d)", ct);
out:
    pthread_mutex_unlock(&a.lock);
}

void audio_decode(const uint8_t *data, int len)
{
    pthread_mutex_lock(&a.lock);
    if (!a.codec) goto out;

    /* wait up to 10 ms for a free decoder input so a busy moment does not drop the packet */
    ssize_t i = AMediaCodec_dequeueInputBuffer(a.codec, 10000);
    if (i >= 0) {
        size_t cap;
        uint8_t *in = AMediaCodec_getInputBuffer(a.codec, i, &cap);
        int n = (size_t) len <= cap ? len : 0;
        if (n) memcpy(in, data, n);
        AMediaCodec_queueInputBuffer(a.codec, i, 0, n, 0, 0);
    }

    AMediaCodecBufferInfo info;
    ssize_t o;
    float gain = atomic_load(&a.gain);
    while ((o = AMediaCodec_dequeueOutputBuffer(a.codec, &info, 0)) >= 0) {
        size_t cap;
        int16_t *pcm = (int16_t *) (AMediaCodec_getOutputBuffer(a.codec, o, &cap) + info.offset);
        int samples = info.size / 2;
        if (gain != 1.0f) {
            for (int s = 0; s < samples; s++) pcm[s] = (int16_t) (pcm[s] * gain);
        }
        pthread_mutex_lock(&a.ring_lock);
        ring_push(&a.ring, pcm, samples / CHANNELS);
        pthread_mutex_unlock(&a.ring_lock);
        AMediaCodec_releaseOutputBuffer(a.codec, o, false);
    }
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
