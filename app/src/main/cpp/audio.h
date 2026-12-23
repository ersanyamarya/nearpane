#ifndef NEARPANE_AUDIO_H
#define NEARPANE_AUDIO_H

#include <stdint.h>
#include <string.h>

/* ct as sent by the Mac: 8 = AAC-ELD, 4 = AAC-LC */
void audio_start(int ct);
/* ts_us: sender time of the packet (ntp_time_remote / 1000), 0 = unknown */
void audio_decode(const uint8_t *data, int len, int64_t ts_us);
void audio_flush(void);
void audio_stop(void);
void audio_set_volume_db(float db);
/* Silences playback without stopping it (another app has audio focus). Any thread, never blocks. */
void audio_set_muted(int muted);
/* 1 while the Mac has an audio stream open. Any thread, never blocks. */
int audio_active(void);

#endif
