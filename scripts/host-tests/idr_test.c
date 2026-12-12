/* Host test for the Annex B helpers (app/src/main/cpp/avclock.h). */
#include <assert.h>
#include <stdio.h>
#include <string.h>

#include "avclock.h"

#define SC 0, 0, 0, 1
static const uint8_t sps_pps_idr[] = {SC, 0x67, 1, 2, 3, SC, 0x68, 4, 5, SC, 0x06, 9, SC, 0x65, 7, 7, 7, 7};
static const uint8_t p_frame[] = {SC, 0x41, 1, 2, 3, 4};
static const uint8_t sei_idr[] = {SC, 0x06, 9, 9, SC, 0x65, 0x88, 0x80};
static const uint8_t short_sc[] = {0, 0, 1, 0x65, 1};
static const uint8_t param_only[] = {SC, 0x67, 1, 2, SC, 0x68, 3};

static void idr_detection(void)
{
    assert(nal_has_idr(sps_pps_idr, sizeof sps_pps_idr));
    assert(nal_has_idr(sei_idr, sizeof sei_idr));
    assert(nal_has_idr(short_sc, sizeof short_sc));
    assert(!nal_has_idr(p_frame, sizeof p_frame));
    assert(!nal_has_idr(param_only, sizeof param_only));
    assert(!nal_has_idr(p_frame, 0));
    assert(!nal_has_idr(p_frame, 3)); /* truncated start code */
    /* 0x65 in payload bytes is not a NAL header */
    static const uint8_t payload65[] = {SC, 0x41, 0x65, 0x65, 0x65};
    assert(!nal_has_idr(payload65, sizeof payload65));
}

static void param_sets(void)
{
    assert(nal_param_sets_len(sps_pps_idr, sizeof sps_pps_idr) == 4 + 4 + 4 + 3); /* SPS + PPS, not SEI/IDR */
    assert(nal_param_sets_len(param_only, sizeof param_only) == sizeof param_only);
    assert(nal_param_sets_len(p_frame, sizeof p_frame) == 0);
    assert(nal_param_sets_len(sei_idr, sizeof sei_idr) == 0);
}

int main(void)
{
    idr_detection();
    param_sets();
    puts("idr ok");
    return 0;
}
