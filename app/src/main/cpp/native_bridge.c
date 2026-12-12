/*
 * JNI bridge: runs UxPlay's RAOP server and decodes the mirrored H.264 stream
 * with the hardware MediaCodec straight onto the app's Surface.
 * Threads, locks and ownership: docs/decisions/native-threading.md.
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

/* One running H.264 decoder. Freed by whoever drops the last reference (never the main thread
 * in practice): the drain thread holds one for its whole life, cb_video_process one per frame. */
typedef struct {
    AMediaCodec *codec;
    atomic_int running; /* cleared by decoder_stop: the drain thread exits and drops its reference */
    int refs;           /* under g.lock */
} decoder_t;

static struct {
    raop_t *raop;
    dnssd_t *dnssd;
    char service_name[256];

    pthread_mutex_t lock;  /* guards everything below; never held across a codec dequeue */
    pthread_cond_t idle;   /* signalled when live drops to 0 */
    ANativeWindow *window; /* our reference to the current output surface */
    decoder_t *dec;        /* current decoder, NULL when none */
    int live;              /* decoders not yet deleted (current, stopping, or being created) */
    int start_pending;     /* window/size allow a decoder but none runs: the next frame starts one */
    int width, height;
    int64_t pts_us;

    /* the Mac; the newest connection wins (docs/decisions/multi-mac.md) */
    int admitted;            /* a client passed SETUP since the last takeover: its video is accepted */
    int has_client;
    char client_id[64], client_name[128];
    char taken_id[64], taken_name[128]; /* client dropped by a takeover, until the next one arrives */
} g = { .lock = PTHREAD_MUTEX_INITIALIZER, .idle = PTHREAD_COND_INITIALIZER };

/* Java listener. Upcalls count themselves in busy so teardown never deletes the ref mid-call. */
static struct {
    pthread_mutex_t lock;
    pthread_cond_t idle; /* signalled when busy drops */
    JavaVM *vm;
    jobject ref;         /* global ref, NULL when stopped */
    jmethodID on_mirroring, on_client;
    int busy;            /* upcalls in flight */
} lst = { .lock = PTHREAD_MUTEX_INITIALIZER, .idle = PTHREAD_COND_INITIALIZER };

static _Thread_local int in_upcall; /* this thread is inside a listener method */

/* Logs and clears a pending Java exception. Returns 1 if there was one. */
static int jni_failed(JNIEnv *env, const char *what)
{
    if (!(*env)->ExceptionCheck(env)) return 0;
    LOGE("Java exception in %s", what);
    (*env)->ExceptionDescribe(env);
    (*env)->ExceptionClear(env);
    return 1;
}

/* ---- stats: one log line per second while video flows ---- */

static int64_t now_us(void)
{
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return (int64_t) t.tv_sec * 1000000 + t.tv_nsec / 1000;
}

/* Total frames shown since boot: the UI's heartbeat for "is video still flowing?". Always on. */
static atomic_long rendered_total;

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

/* ---- listener ---- */

/* An upcall in progress: holds a busy count so listener_clear cannot delete ref under it. */
typedef struct {
    JavaVM *vm;
    JNIEnv *env;
    jobject ref;
    int attached;
} upcall_t;

/* Returns 0 when there is no listener (stopped: e.g. raop_destroy's conn_reset or a late
 * end_mirroring) or no JNIEnv; then there is nothing to end. */
static int upcall_begin(upcall_t *u)
{
    pthread_mutex_lock(&lst.lock);
    u->ref = lst.ref;
    u->vm = lst.vm;
    if (u->ref) lst.busy++;
    pthread_mutex_unlock(&lst.lock);
    if (!u->ref) return 0;

    u->attached = 0;
    if ((*u->vm)->GetEnv(u->vm, (void **) &u->env, JNI_VERSION_1_6) != JNI_OK) {
        if ((*u->vm)->AttachCurrentThread(u->vm, &u->env, NULL) == JNI_OK) {
            u->attached = 1;
        } else {
            LOGE("AttachCurrentThread failed");
            pthread_mutex_lock(&lst.lock);
            lst.busy--;
            pthread_cond_broadcast(&lst.idle);
            pthread_mutex_unlock(&lst.lock);
            return 0;
        }
    }
    in_upcall++;
    return 1;
}

static void upcall_end(upcall_t *u)
{
    in_upcall--;
    if (u->attached) (*u->vm)->DetachCurrentThread(u->vm);
    pthread_mutex_lock(&lst.lock);
    lst.busy--;
    pthread_cond_broadcast(&lst.idle);
    pthread_mutex_unlock(&lst.lock);
}

static void notify_mirroring(int active, int width, int height)
{
    upcall_t u;
    if (!upcall_begin(&u)) return;
    (*u.env)->CallVoidMethod(u.env, u.ref, lst.on_mirroring, (jboolean) active, (jint) width, (jint) height);
    jni_failed(u.env, "onMirroring");
    upcall_end(&u);
}

/* Decodes UTF-8 from the network into UTF-16, replacing invalid input with U+FFFD, so
 * NewString never sees bytes that NewStringUTF (modified UTF-8, CheckJNI) would abort on. */
static int utf8_to_utf16(const char *s, jchar *out, int cap)
{
    const unsigned char *p = (const unsigned char *) s;
    int n = 0;
    while (*p && n < cap) {
        uint32_t c = *p++;
        int more = c < 0x80 ? 0 : c >= 0xc2 && c < 0xe0 ? 1 : c >= 0xe0 && c < 0xf0 ? 2 : c >= 0xf0 && c < 0xf5 ? 3 : -1;
        if (more < 0) { out[n++] = 0xfffd; continue; }
        c &= more == 0 ? 0x7f : more == 1 ? 0x1f : more == 2 ? 0x0f : 0x07;
        int i = 0;
        for (; i < more && (p[i] & 0xc0) == 0x80; i++) c = c << 6 | (p[i] & 0x3f); /* stops at NUL */
        p += i;
        if (i < more || (more == 2 && c < 0x800) || (more == 3 && (c < 0x10000 || c > 0x10ffff)) ||
            (c >= 0xd800 && c < 0xe000)) {
            out[n++] = 0xfffd;
        } else if (c >= 0x10000) {
            if (n + 2 > cap) break;
            c -= 0x10000;
            out[n++] = (jchar) (0xd800 | c >> 10);
            out[n++] = (jchar) (0xdc00 | (c & 0x3ff));
        } else {
            out[n++] = (jchar) c;
        }
    }
    return n;
}

/* name NULL: no client. */
static void notify_client(const char *name)
{
    upcall_t u;
    if (!upcall_begin(&u)) return;
    jstring s = NULL;
    if (name) {
        jchar buf[128];
        s = (*u.env)->NewString(u.env, buf, utf8_to_utf16(name, buf, 128));
        if (jni_failed(u.env, "NewString")) s = NULL;
    }
    if (!name || s) {
        (*u.env)->CallVoidMethod(u.env, u.ref, lst.on_client, s);
        jni_failed(u.env, "onClient");
    }
    if (s) (*u.env)->DeleteLocalRef(u.env, s);
    upcall_end(&u);
}

/* Returns 0 on success. Call only while no listener is set (after listener_clear). */
static int listener_set(JNIEnv *env, jobject listener)
{
    jclass cls = (*env)->GetObjectClass(env, listener);
    if (jni_failed(env, "GetObjectClass") || !cls) return -1;
    jmethodID method = (*env)->GetMethodID(env, cls, "onMirroring", "(ZII)V");
    if (jni_failed(env, "GetMethodID onMirroring") || !method) return -1;
    jmethodID on_client = (*env)->GetMethodID(env, cls, "onClient", "(Ljava/lang/String;)V");
    if (jni_failed(env, "GetMethodID onClient") || !on_client) return -1;
    (*env)->DeleteLocalRef(env, cls);
    jobject ref = (*env)->NewGlobalRef(env, listener);
    if (jni_failed(env, "NewGlobalRef") || !ref) return -1;
    JavaVM *vm;
    if ((*env)->GetJavaVM(env, &vm) != JNI_OK) { (*env)->DeleteGlobalRef(env, ref); return -1; }

    pthread_mutex_lock(&lst.lock);
    lst.vm = vm;
    lst.ref = ref;
    lst.on_mirroring = method;
    lst.on_client = on_client;
    pthread_mutex_unlock(&lst.lock);
    return 0;
}

/* Stops further upcalls, waits for the ones in flight on other threads, then frees the ref.
 * An upcall on this very thread (stop called from a listener method) is not waited for: its receiver
 * stays alive through the Java frame's own reference. Never hold lst.lock across raop_destroy. */
static void listener_clear(JNIEnv *env)
{
    pthread_mutex_lock(&lst.lock);
    jobject ref = lst.ref;
    lst.ref = NULL;
    while (lst.busy > in_upcall) pthread_cond_wait(&lst.idle, &lst.lock);
    pthread_mutex_unlock(&lst.lock);
    if (ref) (*env)->DeleteGlobalRef(env, ref);
}

/* ---- decoder ---- */

static void decoder_put(decoder_t *d)
{
    pthread_mutex_lock(&g.lock);
    int last = --d->refs == 0;
    pthread_mutex_unlock(&g.lock);
    if (!last) return;
    /* unreachable from g.dec now: nobody else can take a reference */
    AMediaCodec_stop(d->codec);
    AMediaCodec_delete(d->codec);
    free(d);
    pthread_mutex_lock(&g.lock);
    if (--g.live == 0) pthread_cond_broadcast(&g.idle);
    pthread_mutex_unlock(&g.lock);
}

static void *drain_loop(void *arg)
{
    decoder_t *d = arg;
    AMediaCodecBufferInfo info;
    int64_t last_log = now_us();
    while (atomic_load(&d->running)) {
        ssize_t i = AMediaCodec_dequeueOutputBuffer(d->codec, &info, 10000);
        if (i >= 0) {
            int ms = (int) ((now_us() - st.queued_at[(info.presentationTimeUs / 16666) % 64]) / 1000);
            atomic_fetch_add(&rendered_total, 1);
            atomic_fetch_add(&st.frames_out, 1);
            atomic_fetch_add(&st.dec_ms_sum, ms);
            stat_max(&st.dec_ms_max, ms);
            AMediaCodec_releaseOutputBuffer(d->codec, i, true); /* show immediately */
        }
        if (now_us() - last_log >= 1000000) { last_log = now_us(); stats_log(); }
    }
    decoder_put(d);
    return NULL;
}

/* Caller holds g.lock. Returns at once: the codec is stopped and deleted by its last user. */
static void decoder_stop(void)
{
    if (!g.dec) return;
    atomic_store(&g.dec->running, 0);
    g.dec = NULL;
}

static AMediaCodec *create_codec(ANativeWindow *window, int width, int height)
{
    AMediaCodec *codec = AMediaCodec_createDecoderByType("video/avc");
    if (!codec) { LOGE("no H.264 decoder"); return NULL; }
    AMediaFormat *fmt = AMediaFormat_new();
    AMediaFormat_setString(fmt, AMEDIAFORMAT_KEY_MIME, "video/avc");
    AMediaFormat_setInt32(fmt, AMEDIAFORMAT_KEY_WIDTH, width);
    AMediaFormat_setInt32(fmt, AMEDIAFORMAT_KEY_HEIGHT, height);
    AMediaFormat_setInt32(fmt, "low-latency", 1);
    AMediaFormat_setInt32(fmt, AMEDIAFORMAT_KEY_PRIORITY, 0); /* realtime */
    media_status_t err = AMediaCodec_configure(codec, fmt, window, NULL, 0);
    AMediaFormat_delete(fmt);
    if (err != AMEDIA_OK || AMediaCodec_start(codec) != AMEDIA_OK) {
        LOGE("decoder configure/start failed (%d)", (int) err);
        AMediaCodec_delete(codec);
        return NULL;
    }
    return codec;
}

/*
 * Caller holds g.lock; it is released while waiting and while the codec is created.
 * RAOP threads only, never the Android main thread. No-op without a window or size.
 */
static void decoder_start(void)
{
    g.start_pending = 0;
    /* a stopping decoder may still be connected to the window: configure would fail */
    while (g.live && !g.dec) pthread_cond_wait(&g.idle, &g.lock);
    if (g.dec || !g.window || !g.width) return;

    ANativeWindow *window = g.window;
    int width = g.width, height = g.height;
    ANativeWindow_acquire(window);
    g.live++; /* this one, from now until decoder_put deletes it */
    pthread_mutex_unlock(&g.lock);

    AMediaCodec *codec = create_codec(window, width, height);
    ANativeWindow_release(window);
    decoder_t *d = codec ? calloc(1, sizeof(*d)) : NULL;
    if (d) {
        d->codec = codec;
        d->refs = 1; /* the drain thread's */
        atomic_init(&d->running, 1);
        pthread_t thread;
        pthread_attr_t attr;
        pthread_attr_init(&attr);
        pthread_attr_setdetachstate(&attr, PTHREAD_CREATE_DETACHED);
        if (pthread_create(&thread, &attr, drain_loop, d)) { LOGE("drain thread failed"); free(d); d = NULL; }
        pthread_attr_destroy(&attr);
    }
    if (codec && !d) { AMediaCodec_stop(codec); AMediaCodec_delete(codec); }

    pthread_mutex_lock(&g.lock);
    if (!d) {
        if (--g.live == 0) pthread_cond_broadcast(&g.idle);
        return;
    }
    /* things may have moved on while the lock was released */
    if (g.dec || g.width != width || g.height != height ||
        (g.window != window && (!g.window || AMediaCodec_setOutputSurface(codec, g.window) != AMEDIA_OK))) {
        atomic_store(&d->running, 0); /* superseded; start_pending was set again if still wanted */
        return;
    }
    g.dec = d;
    g.start_pending = 0;
    LOGI("decoder started %dx%d", width, height);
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
    if (g.start_pending) decoder_start();
    decoder_t *dec = g.dec;
    int64_t pts = 0;
    if (dec) { dec->refs++; pts = g.pts_us += 16666; }
    pthread_mutex_unlock(&g.lock);
    if (!dec) return;

    /* outside g.lock: the main thread never waits for this timeout */
    ssize_t i = AMediaCodec_dequeueInputBuffer(dec->codec, 30000);
    if (i < 0) atomic_fetch_add(&st.dropped, 1);
    if (i >= 0) {
        size_t cap;
        uint8_t *buf = AMediaCodec_getInputBuffer(dec->codec, i, &cap);
        if (buf && (size_t) d->data_len <= cap) {
            memcpy(buf, d->data, d->data_len);
            st.queued_at[(pts / 16666) % 64] = now_us();
            AMediaCodec_queueInputBuffer(dec->codec, i, 0, d->data_len, pts, 0);
        } else {
            AMediaCodec_queueInputBuffer(dec->codec, i, 0, 0, 0, 0);
        }
    }
    decoder_put(dec);
}

static int cb_set_codec_and_size(void *cls, video_codec_t codec, unsigned short sw, unsigned short sh,
                                 unsigned short xo, unsigned short yo, unsigned short w, unsigned short h)
{
    (void) cls; (void) sw; (void) sh; (void) xo; (void) yo;
    if (codec != VIDEO_CODEC_H264) return -1;
    pthread_mutex_lock(&g.lock);
    if (!g.admitted) {
        /* a connection replaced by a newer one, still finishing: return 0 so it does not reset */
        pthread_mutex_unlock(&g.lock);
        LOGI("ignoring video from a replaced connection");
        return 0;
    }
    decoder_stop();
    g.width = w;
    g.height = h;
    decoder_start();
    pthread_mutex_unlock(&g.lock);
    notify_mirroring(1, w, h);
    return 0;
}

/* Ends the current session. takeover: UxPlay dropped it for a newer connection (nohold). */
static void end_mirroring(int takeover)
{
    char gone[sizeof(g.client_name)];
    pthread_mutex_lock(&g.lock);
    decoder_stop();
    g.width = g.height = 0;
    g.start_pending = 0;
    int had = g.has_client;
    snprintf(gone, sizeof(gone), "%s", g.client_name);
    if (takeover) {
        g.admitted = 0; /* until the new connection's SETUP: late video from the old one is ignored */
        if (had) {
            snprintf(g.taken_id, sizeof(g.taken_id), "%s", g.client_id);
            snprintf(g.taken_name, sizeof(g.taken_name), "%s", g.client_name);
        }
    }
    g.has_client = 0;
    g.client_id[0] = g.client_name[0] = '\0';
    pthread_mutex_unlock(&g.lock);
    audio_stop();
    if (had) LOGI("client gone: %s%s", gone, takeover ? " (newer connection)" : "");
    notify_mirroring(0, 0, 0);
    if (had) notify_client(NULL);
}

static void cb_video_reset(void *cls, reset_type_t type) { (void) cls; end_mirroring(type == RESET_TYPE_NOHOLD); }
static void cb_conn_reset(void *cls, int reason) { (void) cls; (void) reason; end_mirroring(0); }

/* UxPlay calls this on the httpd thread from the session SETUP (the one with ekey/eiv), before
 * any stream SETUP. By then nohold has already dropped an older connection (video_reset NOHOLD). */
static void cb_report_client(void *c, char *id, char *model, char *name, bool *admit)
{
    (void) c;
    const char *shown = name && *name ? name : model && *model ? model : "AirPlay device";
    pthread_mutex_lock(&g.lock);
    int other = g.has_client && strcmp(g.client_id, id ? id : "") != 0;
    pthread_mutex_unlock(&g.lock);
    if (other) end_mirroring(1); /* defensive: nohold normally ended it already */

    char old[sizeof(g.taken_name)] = "";
    pthread_mutex_lock(&g.lock);
    if (g.taken_name[0] && strcmp(g.taken_id, id ? id : "") != 0) snprintf(old, sizeof(old), "%s", g.taken_name);
    g.taken_id[0] = g.taken_name[0] = '\0';
    snprintf(g.client_id, sizeof(g.client_id), "%s", id ? id : "");
    snprintf(g.client_name, sizeof(g.client_name), "%s", shown);
    g.has_client = 1;
    g.admitted = 1;
    pthread_mutex_unlock(&g.lock);

    if (old[0]) LOGI("client replaced: %s -> %s", old, shown);
    else LOGI("client connected: %s", shown);
    notify_client(shown);
    *admit = true;
}

static void cb_audio_process(void *c, raop_ntp_t *n, audio_decode_struct *d)
{
    (void) c; (void) n;
    audio_decode(d->data, d->data_len);
}
static void cb_audio_get_format(void *c, unsigned char *ct, unsigned short *spf, bool *screen, bool *media,
                                uint64_t *fmt)
{
    (void) c; (void) spf; (void) screen; (void) media; (void) fmt;
    pthread_mutex_lock(&g.lock);
    int admitted = g.admitted;
    pthread_mutex_unlock(&g.lock);
    if (admitted) audio_start(*ct);
}
static void cb_audio_flush(void *c) { (void) c; audio_flush(); }
static void cb_volume(void *c, float v) { (void) c; audio_set_volume_db(v); }

/* Nothing to do for these: accept everything. */
static void cb_noop(void *c) { (void) c; }
static double cb_client_volume(void *c) { (void) c; return 0.0; }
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
    /* no lock held here: raop_destroy may run callbacks (end_mirroring, notify_mirroring) */
    if (g.raop) { raop_destroy(g.raop); g.raop = NULL; }
    if (g.dnssd) { dnssd_destroy(g.dnssd); g.dnssd = NULL; }
    pthread_mutex_lock(&g.lock);
    decoder_stop();
    g.start_pending = 0;
    g.admitted = g.has_client = 0; /* raop_destroy's conn_reset may already have reported "client gone" */
    g.client_id[0] = g.client_name[0] = g.taken_id[0] = g.taken_name[0] = '\0';
    while (g.live) pthread_cond_wait(&g.idle, &g.lock); /* drain threads exit within ~10 ms */
    pthread_mutex_unlock(&g.lock);
    listener_clear(env);
}

JNIEXPORT jint JNICALL
Java_com_sanyamarya_nearpane_airplay_Native_start(JNIEnv *env, jclass cls, jstring jname, jbyteArray jhw,
                                                  jstring jkeyfile, jint width, jint height, jint fps,
                                                  jobject listener)
{
    teardown(env); /* a previous start that failed or was never stopped must not leak */

    jint result = -1;
    int dnssd_error = 0;
    unsigned short tcp[3] = {0, 0, 0}, udp[3] = {0, 0, 0}, port = 0;
    char hw[6], device_id[18];
    const char *name = (*env)->GetStringUTFChars(env, jname, NULL); /* NULL on failure */
    jni_failed(env, "GetStringUTFChars");
    const char *keyfile = (*env)->GetStringUTFChars(env, jkeyfile, NULL);
    jni_failed(env, "GetStringUTFChars");
    (*env)->GetByteArrayRegion(env, jhw, 0, 6, (jbyte *) hw);
    if (jni_failed(env, "GetByteArrayRegion") || !name || !keyfile) goto out;
    if (listener_set(env, listener)) { LOGE("bad listener"); goto out; }

    snprintf(device_id, sizeof(device_id), "%02X:%02X:%02X:%02X:%02X:%02X", (unsigned char) hw[0],
             (unsigned char) hw[1], (unsigned char) hw[2], (unsigned char) hw[3], (unsigned char) hw[4],
             (unsigned char) hw[5]);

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
    if (name) (*env)->ReleaseStringUTFChars(env, jname, name);
    if (keyfile) (*env)->ReleaseStringUTFChars(env, jkeyfile, keyfile);
    if (result < 0) teardown(env); /* leaves nothing bound, so the caller can simply retry */
    return result;
}

JNIEXPORT void JNICALL
Java_com_sanyamarya_nearpane_airplay_Native_stop(JNIEnv *env, jclass cls)
{
    teardown(env);
}

/* Android main thread: only swaps pointers and flags, never creates, stops or waits for a codec. */
JNIEXPORT void JNICALL
Java_com_sanyamarya_nearpane_airplay_Native_setSurface(JNIEnv *env, jclass cls, jobject surface)
{
    ANativeWindow *window = surface ? ANativeWindow_fromSurface(env, surface) : NULL;
    pthread_mutex_lock(&g.lock);
    if (window != g.window) {
        /* Swap the output in place: the decoder keeps running (and keeps its reference
         * frames) while the UI comes and goes, so no keyframe is missed. */
        if (g.dec && (!window || AMediaCodec_setOutputSurface(g.dec->codec, window) != AMEDIA_OK)) {
            decoder_stop();
        }
        if (g.window) ANativeWindow_release(g.window);
        g.window = window;
    } else if (window) {
        ANativeWindow_release(window); /* already holding a reference to this one */
    }
    /* the RAOP thread starts the decoder on the next frame */
    g.start_pending = !g.dec && g.window && g.width;
    pthread_mutex_unlock(&g.lock);
}

JNIEXPORT jlong JNICALL
Java_com_sanyamarya_nearpane_airplay_Native_framesRendered(JNIEnv *env, jclass cls)
{
    (void) env; (void) cls;
    return (jlong) atomic_load(&rendered_total);
}

JNIEXPORT jbyteArray JNICALL
Java_com_sanyamarya_nearpane_airplay_Native_txt(JNIEnv *env, jclass cls, jboolean airplay)
{
    int len = 0;
    const char *txt = NULL;
    if (g.dnssd) txt = airplay ? dnssd_get_airplay_txt(g.dnssd, &len) : dnssd_get_raop_txt(g.dnssd, &len);
    if (!txt) len = 0;
    jbyteArray out = (*env)->NewByteArray(env, len);
    if (jni_failed(env, "NewByteArray") || !out) return NULL;
    if (len) (*env)->SetByteArrayRegion(env, out, 0, len, (const jbyte *) txt);
    if (jni_failed(env, "SetByteArrayRegion")) return (*env)->NewByteArray(env, 0);
    return out;
}

JNIEXPORT jstring JNICALL
Java_com_sanyamarya_nearpane_airplay_Native_serviceName(JNIEnv *env, jclass cls)
{
    jstring out = (*env)->NewStringUTF(env, g.dnssd ? g.service_name : "");
    if (jni_failed(env, "NewStringUTF")) return NULL;
    return out;
}
