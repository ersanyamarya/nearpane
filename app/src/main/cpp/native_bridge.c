/*
 * JNI bridge: runs UxPlay's RAOP server and decodes the mirrored H.264 stream
 * with the hardware MediaCodec straight onto the app's Surface.
 */
#include <android/log.h>
#include <android/native_window_jni.h>
#include <jni.h>
#include <media/NdkMediaCodec.h>
#include <media/NdkMediaFormat.h>
#include <pthread.h>
#include <stdlib.h>
#include <stdatomic.h>
#include <string.h>
#include <time.h>

#include "audio.h"
#include "dnssd.h"
#include "logger.h"
#include "raop_ntp.h"
#include "raop.h"
#include "utils.h"

#define TAG "Nearpane"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, TAG, __VA_ARGS__)

static struct {
    raop_t *raop;
    dnssd_t *dnssd;
    JavaVM *vm;
    jobject listener;
    jmethodID on_mirroring;
    char service_name[256];

    pthread_mutex_t lock;
    ANativeWindow *window;
    AMediaCodec *codec;
    pthread_t drain_thread;
    volatile int draining;
    int width, height;
    int64_t pts_us;
} g = { .lock = PTHREAD_MUTEX_INITIALIZER };

/* ---- stats: one log line per second while video flows ---- */

static int64_t now_us(void)
{
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return (int64_t) t.tv_sec * 1000000 + t.tv_nsec / 1000;
}

static struct {
    atomic_int frames_in, frames_out, dropped;
    atomic_int net_ms_sum, net_ms_max, dec_ms_sum, dec_ms_max;
    atomic_long bytes;
    int64_t queued_at[64]; /* indexed by pts frame number, for decode latency */
} st;

static void stat_max(atomic_int *max, int v)
{
    int cur = atomic_load(max);
    while (v > cur && !atomic_compare_exchange_weak(max, &cur, v)) {}
}

static void stats_log(void)
{
    int in = atomic_exchange(&st.frames_out, 0), nin = atomic_exchange(&st.frames_in, 0);
    int dropped = atomic_exchange(&st.dropped, 0);
    int net_sum = atomic_exchange(&st.net_ms_sum, 0), net_max = atomic_exchange(&st.net_ms_max, 0);
    int dec_sum = atomic_exchange(&st.dec_ms_sum, 0), dec_max = atomic_exchange(&st.dec_ms_max, 0);
    long bytes = atomic_exchange(&st.bytes, 0);
    if (!nin) return;
    LOGI("stats: in %d fps, out %d fps, dropped %d, %ld kbit/s, network avg %d max %d ms, decode avg %d max %d ms",
         nin, in, dropped, bytes * 8 / 1000, net_sum / nin, net_max, in ? dec_sum / in : 0, dec_max);
}

static void notify_mirroring(int active, int width, int height)
{
    JNIEnv *env;
    int attached = 0;
    if ((*g.vm)->GetEnv(g.vm, (void **) &env, JNI_VERSION_1_6) != JNI_OK) {
        (*g.vm)->AttachCurrentThread(g.vm, &env, NULL);
        attached = 1;
    }
    (*env)->CallVoidMethod(env, g.listener, g.on_mirroring, (jboolean) active, (jint) width, (jint) height);
    if (attached) (*g.vm)->DetachCurrentThread(g.vm);
}

/* ---- decoder ---- */

static void *drain_loop(void *arg)
{
    AMediaCodec *codec = arg;
    AMediaCodecBufferInfo info;
    int64_t last_log = now_us();
    while (g.draining) {
        ssize_t i = AMediaCodec_dequeueOutputBuffer(codec, &info, 10000);
        if (i >= 0) {
            int ms = (int) ((now_us() - st.queued_at[(info.presentationTimeUs / 16666) % 64]) / 1000);
            atomic_fetch_add(&st.frames_out, 1);
            atomic_fetch_add(&st.dec_ms_sum, ms);
            stat_max(&st.dec_ms_max, ms);
            AMediaCodec_releaseOutputBuffer(codec, i, true); /* show immediately */
        }
        if (now_us() - last_log >= 1000000) { last_log = now_us(); stats_log(); }
    }
    return NULL;
}

/* caller holds g.lock */
static void decoder_stop(void)
{
    if (!g.codec) return;
    g.draining = 0;
    pthread_join(g.drain_thread, NULL);
    AMediaCodec_stop(g.codec);
    AMediaCodec_delete(g.codec);
    g.codec = NULL;
}

/* caller holds g.lock */
static void decoder_start(void)
{
    if (g.codec || !g.window || !g.width) return;
    AMediaCodec *codec = AMediaCodec_createDecoderByType("video/avc");
    if (!codec) { LOGE("no H.264 decoder"); return; }
    AMediaFormat *fmt = AMediaFormat_new();
    AMediaFormat_setString(fmt, AMEDIAFORMAT_KEY_MIME, "video/avc");
    AMediaFormat_setInt32(fmt, AMEDIAFORMAT_KEY_WIDTH, g.width);
    AMediaFormat_setInt32(fmt, AMEDIAFORMAT_KEY_HEIGHT, g.height);
    AMediaFormat_setInt32(fmt, "low-latency", 1);
    AMediaFormat_setInt32(fmt, AMEDIAFORMAT_KEY_PRIORITY, 0); /* realtime */
    media_status_t st = AMediaCodec_configure(codec, fmt, g.window, NULL, 0);
    AMediaFormat_delete(fmt);
    if (st != AMEDIA_OK || AMediaCodec_start(codec) != AMEDIA_OK) {
        LOGE("decoder configure/start failed (%d)", (int) st);
        AMediaCodec_delete(codec);
        return;
    }
    g.codec = codec;
    g.draining = 1;
    pthread_create(&g.drain_thread, NULL, drain_loop, codec);
    LOGI("decoder started %dx%d", g.width, g.height);
}

/* ---- RAOP callbacks ---- */

static void cb_video_process(void *cls, raop_ntp_t *ntp, video_decode_struct *d)
{
    (void) cls; (void) ntp;
    if (d->is_h265 || d->data_len <= 0 || d->data[0]) return; /* data[0] != 0: undecryptable */
    /* capture time on the Mac vs. TV clock: includes encode, Wi-Fi and any clock offset */
    uint64_t sent = d->ntp_time_remote, now = raop_ntp_get_local_time();
    if (sent && now > sent) {
        int net = (int) ((now - sent) / 1000000);
        atomic_fetch_add(&st.net_ms_sum, net);
        stat_max(&st.net_ms_max, net);
    }
    atomic_fetch_add(&st.frames_in, 1);
    atomic_fetch_add(&st.bytes, d->data_len);
    pthread_mutex_lock(&g.lock);
    if (g.codec) {
        ssize_t i = AMediaCodec_dequeueInputBuffer(g.codec, 30000);
        if (i < 0) atomic_fetch_add(&st.dropped, 1);
        if (i >= 0) {
            size_t cap;
            uint8_t *buf = AMediaCodec_getInputBuffer(g.codec, i, &cap);
            if (buf && (size_t) d->data_len <= cap) {
                memcpy(buf, d->data, d->data_len);
                st.queued_at[(g.pts_us / 16666 + 1) % 64] = now_us();
                AMediaCodec_queueInputBuffer(g.codec, i, 0, d->data_len, g.pts_us += 16666, 0);
            } else {
                AMediaCodec_queueInputBuffer(g.codec, i, 0, 0, 0, 0);
            }
        }
    }
    pthread_mutex_unlock(&g.lock);
}

static int cb_set_codec_and_size(void *cls, video_codec_t codec, unsigned short sw, unsigned short sh,
                                 unsigned short xo, unsigned short yo, unsigned short w, unsigned short h)
{
    (void) cls; (void) sw; (void) sh; (void) xo; (void) yo;
    if (codec != VIDEO_CODEC_H264) return -1;
    pthread_mutex_lock(&g.lock);
    decoder_stop();
    g.width = w;
    g.height = h;
    decoder_start();
    pthread_mutex_unlock(&g.lock);
    notify_mirroring(1, w, h);
    return 0;
}

static void end_mirroring(void)
{
    pthread_mutex_lock(&g.lock);
    decoder_stop();
    audio_stop();
    g.width = g.height = 0;
    pthread_mutex_unlock(&g.lock);
    notify_mirroring(0, 0, 0);
}

static void cb_video_reset(void *cls, reset_type_t type) { (void) cls; (void) type; end_mirroring(); }
static void cb_conn_reset(void *cls, int reason) { (void) cls; (void) reason; end_mirroring(); }

static void cb_audio_process(void *c, raop_ntp_t *n, audio_decode_struct *d)
{
    (void) c; (void) n;
    audio_decode(d->data, d->data_len);
}
static void cb_audio_get_format(void *c, unsigned char *ct, unsigned short *spf, bool *screen, bool *media,
                                uint64_t *fmt)
{
    (void) c; (void) spf; (void) screen; (void) media; (void) fmt;
    audio_start(*ct);
}
static void cb_audio_flush(void *c) { (void) c; audio_flush(); }
static void cb_volume(void *c, float v) { (void) c; audio_set_volume_db(v); }

/* Nothing to do for these: accept everything. */
static void cb_noop(void *c) { (void) c; }
static double cb_client_volume(void *c) { (void) c; return 0.0; }
static void cb_report_client(void *c, char *id, char *model, char *name, bool *admit)
{
    (void) c; (void) id; (void) model; (void) name;
    *admit = true;
}
static bool cb_check_register(void *c, const char *pk) { (void) c; (void) pk; return true; }

static void log_cb(void *cls, int level, const char *msg)
{
    (void) cls;
    int prio = level <= LOGGER_ERR ? ANDROID_LOG_ERROR : level <= LOGGER_INFO ? ANDROID_LOG_INFO : ANDROID_LOG_DEBUG;
    __android_log_print(prio, TAG, "%s", msg);
}

/* ---- JNI ---- */

static raop_callbacks_t callbacks;

/* Frees everything start created. Safe to call at any point and more than once. */
static void teardown(JNIEnv *env)
{
    if (g.raop) { raop_destroy(g.raop); g.raop = NULL; }
    if (g.dnssd) { dnssd_destroy(g.dnssd); g.dnssd = NULL; }
    pthread_mutex_lock(&g.lock);
    decoder_stop();
    pthread_mutex_unlock(&g.lock);
    if (g.listener) { (*env)->DeleteGlobalRef(env, g.listener); g.listener = NULL; }
}

JNIEXPORT jint JNICALL
Java_com_sanyamarya_nearpane_airplay_Native_start(JNIEnv *env, jclass cls, jstring jname, jbyteArray jhw,
                                                  jstring jkeyfile, jint width, jint height, jint fps,
                                                  jobject listener)
{
    teardown(env); /* a previous start that failed or was never stopped must not leak */
    (*env)->GetJavaVM(env, &g.vm);
    g.listener = (*env)->NewGlobalRef(env, listener);
    g.on_mirroring = (*env)->GetMethodID(env, (*env)->GetObjectClass(env, listener), "onMirroring", "(ZII)V");

    char hw[6], device_id[18];
    (*env)->GetByteArrayRegion(env, jhw, 0, 6, (jbyte *) hw);
    snprintf(device_id, sizeof(device_id), "%02X:%02X:%02X:%02X:%02X:%02X", (unsigned char) hw[0],
             (unsigned char) hw[1], (unsigned char) hw[2], (unsigned char) hw[3], (unsigned char) hw[4],
             (unsigned char) hw[5]);
    const char *name = (*env)->GetStringUTFChars(env, jname, NULL);
    const char *keyfile = (*env)->GetStringUTFChars(env, jkeyfile, NULL);

    memset(&callbacks, 0, sizeof(callbacks));
    callbacks.audio_process = cb_audio_process;
    callbacks.video_process = cb_video_process;
    callbacks.video_set_codec_and_size = cb_set_codec_and_size;
    callbacks.video_reset = cb_video_reset;
    callbacks.conn_reset = cb_conn_reset;
    callbacks.report_client_request = cb_report_client;
    callbacks.check_register = cb_check_register;
    callbacks.conn_init = cb_noop;
    callbacks.conn_destroy = cb_noop;
    callbacks.conn_feedback = cb_noop;
    callbacks.video_pause = cb_noop;
    callbacks.video_resume = cb_noop;
    callbacks.video_flush = cb_noop;
    callbacks.audio_flush = cb_audio_flush;
    callbacks.audio_get_format = cb_audio_get_format;
    callbacks.audio_set_client_volume = cb_client_volume;
    callbacks.audio_set_volume = cb_volume;

    jint result = -1;
    int dnssd_error = 0;
    unsigned short tcp[3] = {0, 0, 0}, udp[3] = {0, 0, 0}, port = 0;

    g.raop = raop_init(&callbacks);
    if (!g.raop) { LOGE("raop_init failed"); goto out; }
    raop_set_log_callback(g.raop, log_cb, NULL);
    raop_set_log_level(g.raop, LOGGER_INFO);
    if (raop_init2(g.raop, 1, device_id, keyfile)) { LOGE("raop_init2 failed"); goto out; }

    raop_set_plist(g.raop, "width", width);
    raop_set_plist(g.raop, "height", height);
    raop_set_plist(g.raop, "refreshRate", fps);
    raop_set_plist(g.raop, "maxFPS", fps);
    raop_set_tcp_ports(g.raop, tcp);
    raop_set_udp_ports(g.raop, udp);

    port = raop_get_port(g.raop);
    if (raop_start_httpd(g.raop, &port) < 0) { LOGE("raop_start_httpd failed"); goto out; }
    raop_set_port(g.raop, port);

    g.dnssd = dnssd_init(name, (int) strlen(name), hw, 6, 0, &dnssd_error);
    if (!g.dnssd) { LOGE("dnssd_init failed: %d", dnssd_error); goto out; }
    raop_set_dnssd(g.raop, g.dnssd); /* also sets the public key used in the TXT records */
    if (dnssd_register_raop(g.dnssd, port) || dnssd_register_airplay(g.dnssd, port)) {
        LOGE("building TXT records failed");
        goto out;
    }

    char prefix[18];
    utils_hwaddr_raop(prefix, sizeof(prefix), hw, 6);
    snprintf(g.service_name, sizeof(g.service_name), "%s@%s", prefix, name);
    result = port;
    LOGI("listening on port %d", port);

out:
    (*env)->ReleaseStringUTFChars(env, jname, name);
    (*env)->ReleaseStringUTFChars(env, jkeyfile, keyfile);
    if (result < 0) teardown(env); /* leaves nothing bound, so the caller can simply retry */
    return result;
}

JNIEXPORT void JNICALL
Java_com_sanyamarya_nearpane_airplay_Native_stop(JNIEnv *env, jclass cls)
{
    teardown(env);
}

JNIEXPORT void JNICALL
Java_com_sanyamarya_nearpane_airplay_Native_setSurface(JNIEnv *env, jclass cls, jobject surface)
{
    ANativeWindow *window = surface ? ANativeWindow_fromSurface(env, surface) : NULL;
    pthread_mutex_lock(&g.lock);
    /* Swap the output in place: the decoder keeps running (and keeps its reference
     * frames) while the UI comes and goes, so no keyframe is missed. */
    if (g.codec && (!window || AMediaCodec_setOutputSurface(g.codec, window) != AMEDIA_OK)) {
        decoder_stop();
    }
    if (g.window) ANativeWindow_release(g.window);
    g.window = window;
    decoder_start();
    pthread_mutex_unlock(&g.lock);
}

JNIEXPORT jbyteArray JNICALL
Java_com_sanyamarya_nearpane_airplay_Native_txt(JNIEnv *env, jclass cls, jboolean airplay)
{
    int len = 0;
    const char *txt = airplay ? dnssd_get_airplay_txt(g.dnssd, &len) : dnssd_get_raop_txt(g.dnssd, &len);
    jbyteArray out = (*env)->NewByteArray(env, len);
    (*env)->SetByteArrayRegion(env, out, 0, len, (const jbyte *) txt);
    return out;
}

JNIEXPORT jstring JNICALL
Java_com_sanyamarya_nearpane_airplay_Native_serviceName(JNIEnv *env, jclass cls)
{
    return (*env)->NewStringUTF(env, g.service_name);
}
