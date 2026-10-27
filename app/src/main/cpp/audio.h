#ifndef NEARPANE_AUDIO_H
#define NEARPANE_AUDIO_H

#include <stdint.h>
#include <string.h>

/* ct as sent by the Mac: 8 = AAC-ELD, 4 = AAC-LC */
void audio_start(int ct);
void audio_decode(const uint8_t *data, int len);
void audio_flush(void);
void audio_stop(void);
void audio_set_volume_db(float db);

#endif
