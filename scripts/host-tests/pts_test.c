/* Host test for the PTS mapping (app/src/main/cpp/avclock.h). */
#include <assert.h>
#include <stdio.h>

#include "avclock.h"

static void fixed_rate(int64_t period_us)
{
    pts_map_t m = {0};
    int64_t t = 5000000000LL, prev = -1;
    for (int i = 0; i < 300; i++, t += period_us) {
        int64_t p = pts_map_next(&m, t);
        if (i == 0) assert(p == 0);
        else assert(p - prev == period_us);
        prev = p;
    }
}

static void variable_fps_and_gaps(void)
{
    pts_map_t m = {0};
    int64_t t = 123456789, prev = pts_map_next(&m, t);
    assert(prev == 0);
    int64_t steps[] = {16667, 33333, 41667, 16667, 2500000 /* static screen */, 16667};
    for (unsigned i = 0; i < sizeof steps / sizeof *steps; i++) {
        t += steps[i];
        int64_t p = pts_map_next(&m, t);
        assert(p - prev == steps[i]);
        prev = p;
    }
}

static void never_decreases(void)
{
    pts_map_t m = {0};
    int64_t in[] = {1000000, 1016667, 1016667 /* repeat */, 1010000 /* backwards */, 900000 /* reset */,
                    916667, 0 /* unknown */, 950000};
    int64_t prev = -1;
    for (unsigned i = 0; i < sizeof in / sizeof *in; i++) {
        int64_t p = pts_map_next(&m, in[i]);
        assert(p > prev);
        prev = p;
    }
}

int main(void)
{
    fixed_rate(41667); /* 24 fps */
    fixed_rate(33333); /* 30 fps */
    fixed_rate(16667); /* 60 fps */
    variable_fps_and_gaps();
    never_decreases();
    puts("pts ok");
    return 0;
}
