# A/V sync, pacing, drift and keyframe recovery (P1-P4, P6)

Spec for the Phase 5 tasks. Facts were checked against the pinned UxPlay (`third_party/UxPlay`, commit `28ed70a`)
and the NDK/SDK docs. Items marked **unverified** need the on-device checklist (section 7).

## Decisions

| Name | Value | Meaning |
|---|---|---|
| Receiver clock | `CLOCK_MONOTONIC` µs (`now_us()`) | the only clock used for scheduling. Never use `raop_ntp_get_local_time()` (CLOCK_REALTIME) for it |
| `ntp_time_local` | **always 0**, do not use | UxPlay never sets `client_time_received`, so `raop_ntp_convert_remote_time` returns 0 |
| Sender time `T_s` | `ntp_time_remote / 1000` (µs, int64) | Mac clock, shared by audio and video, constant UxPlay offset (`fixed_offset`) |
| Offset estimator | decaying minimum of `arrival_us - T_s` | `OFFSET_RISE_PPM 2000`; one for video (`off_v`), one for audio (`off_a`, used only until `off_v` exists) |
| `TARGET_LATENCY_US` smooth (default) | `100000` | above the fastest frame's arrival: absorbs Wi-Fi jitter (~60 ms) + decode (~20 ms) + 1 vsync |
| `TARGET_LATENCY_US` lowest | `40000` | decode + 1 vsync + small jitter; more late frames |
| Target playout | `T_s + off_v + TARGET_LATENCY_US` (+ `AV_TRIM_US` for audio) | monotonic µs |
| `AV_TRIM_US` | `0` | audio-only shift, calibrated with the clapper test |
| `RELEASE_LEAD_US` | `33000` | call `AMediaCodec_releaseOutputBufferAtTime` ≤ 2 vsyncs before target |
| `MAX_AHEAD_US` | `250000` | clamp a target to `now + 250 ms` (the API ignores times > 1 s away) |
| `JITTER_FRAMES` | smooth `3`, lowest `1` | decoded frames the drain thread may hold |
| `DRAIN_WAIT_MAX_US` | `10000` | longest single wait in `drain_loop` (unchanged) |
| Late drop | `now > target + period` | `period` = EWMA of `T_s` deltas, clamp 8333..50000 µs, start 16667 |
| `LATE_STREAK_MAX` | `3` | after 3 drops in a row render the 4th and raise `off_v` by its lateness |
| Video input wait | up to `3 × 30 ms` | retry `dequeueInputBuffer` while `running`; drop only after that |
| `IDR_WAIT_MAX_US` | `2000000` | after a drop skip non-IDR AUs, but give up after 2 s (smear beats freeze) |
| Keyframe request API | **none** in UxPlay | `/feedback` is the Mac's heartbeat, `video_flush` fires only at connection teardown |
| `AUDIO_MIN_FILL` | `RING_RATE * 20 / 1000` = 882 frames | floor for the ring target |
| `RING_TARGET_MAX` | `RING_RATE * 200 / 1000` = 8820 frames | ceiling; ring stays 300 ms (13230) |
| `AUDIO_RESYNC_US` | `40000` | larger timing error: hard re-place (pad silence or discard) instead of drift correction |
| `DRIFT_BAND_OUT` / `DRIFT_BAND_IN` | 441 / 88 frames (10 / 2 ms) | start / stop correcting (hysteresis) on the smoothed fill |
| `DRIFT_EVERY` | `400` frames | while correcting, drop or duplicate 1 frame per 400 popped = 2500 ppm capacity |
| `FILL_AVG_SHIFT` | `5` | fill EWMA, `avg += (count - avg) >> 5` per pop |
| PTS | `T_s - first T_s`, strictly increasing | replaces `pts_us += 16666` |
| Frame slots | `seq % 64` | `queued_at`, `target_us`, `pts_us` per slot; drain finds a slot by `pts_us` |

## 1. What the timestamps are (verified)

- `raop_ntp_get_local_time()` (`raop_ntp.c` ~973) is `clock_gettime(CLOCK_REALTIME)` in **ns since 1970**. Not
  monotonic, not the same clock as `now_us()`, and it can jump when the TV sets its time.
- **Video** (`raop_rtp_mirror.c` ~330): header bytes 8..15 are the Mac's Q32.32 time since its boot (no 1900 offset).
  `raop_ntp_adjust_remote_timestamp_offset(.., true)` adds 1900→1970 and `fixed_offset`, which is set once per
  connection by the first call (from the NTP thread or the first packet) as `local REALTIME (NTP format) - remote`.
  `raop_ntp_timestamp_to_nano_seconds` then gives ns. So `ntp_time_remote` = **Mac clock, ns, shifted by a constant
  so that it starts near the TV's REALTIME**. Each `video_process` call is one access unit stamped with its capture
  time. It never wraps (uint64 ns).
- **Audio** (`raop_rtp.c` ~378, ~527, ~611): `ntp_time_remote = client_ntp_sync + (rtp_time - rtp_sync) * 1e9 / 44100`
  (signed 32-bit RTP difference, so RTP wrap is handled). `client_ntp_sync` comes from sync packets (type 0x54) put
  through the same `fixed_offset`, so audio and video share one sender timeline. Before the first sync packet, AAC-ELD
  with video gets a fake anchor `REALTIME now - video_arrival_offset + 200 ms` (`DELAY_AAC`); otherwise it is 0.
  It **steps** when a sync packet re-anchors it. `rtp_time` is 44.1 kHz ticks, `seqnum` the RTP sequence. AAC-ELD
  packets are 480 frames (10.9 ms).
- `ntp_time_local = raop_ntp_convert_remote_time(remote)` should be `remote - sync_offset` (local REALTIME), but it
  is **always 0**: `client_time_received` is initialised false (`raop_ntp.c` ~449) and never set. `sync_offset`
  itself (EWMA α 0.05 of NTP offsets, 8 polls at 0.25 s then every 3 s) is readable with
  `raop_ntp_get_sync_params(ntp, &offset_ns, &delay_s)`. UxPlay's own app ignores it too and anchors
  `remote_clock_offset = REALTIME now - remote` at the first packet (`uxplay.cpp` ~2796).
- **Decision:** do not convert through REALTIME at all. Estimate `off = arrival_mono_us - T_s` directly (a
  decaying minimum, section 2). It absorbs `fixed_offset`, the Mac/TV clock offset, encode time and the fastest
  network delay, follows clock skew, and is immune to REALTIME jumps. Log `sync_offset` only as a diagnostic.
- **Unverified:** whether the Mac stamps audio as presentation time and video as capture time (UxPlay's `DELAY_AAC`
  comment suggests audio stamps run ~0.2-0.25 s apart from video). Hence `AV_TRIM_US` and the `a-v` stat line.

## 2. One receiver timeline

- Per sample: `s = now_us() - T_s` at callback entry. `off = (!have || s < off) ? s : off + min(s - off, dt * 2000e-6)`
  (`dt` = µs since the previous sample). Downward steps are taken at once, upward drift at ≤ 2000 ppm (twice the
  1000 ppm worst case), so jitter cannot pull it up quickly. Reset at `cb_set_codec_and_size` and `audio_start`.
- Video target `target_us = T_s + off_v + TARGET_LATENCY_US`, clamped to `[now, now + MAX_AHEAD_US]`; stored in the
  frame slot (`seq % 64`) with `pts_us` and `queued_at`.
- Audio target `T_s(audio) + (off_v if have else off_a) + TARGET_LATENCY_US + AV_TRIM_US`. Passed through the audio
  codec as `presentationTimeUs` and read back from `info.presentationTimeUs` per output buffer (0 = unknown).
- Mode: `Native.start` gets a `lowLatency` flag (P2), stored in a static, read when computing targets.
- Rendering: `AMediaCodec_releaseOutputBufferAtTime(codec, i, target_us * 1000)`. The timestamp is ns on the
  `System.nanoTime()` base, which is CLOCK_MONOTONIC on Android; a SurfaceView shows the buffer at the first vsync at
  or after it if it is within 1 s of now, otherwise ignores it. Buffers are shown in order; several on one vsync:
  only the last is shown. Since API 23, `releaseOutputBuffer(i, true)` uses the PTS as the time, so tiny synthetic
  PTS meant "now".
- Drain thread: dequeue (timeout `min(DRAIN_WAIT_MAX_US, next_release - now)`, ≥ 0) into a FIFO of at most
  `JITTER_FRAMES`. For the head, `av_video_action` (section 7): HOLD while `target - now > RELEASE_LEAD_US`;
  DROP (`releaseOutputBuffer(.., false)`, `st.late++`) if later than one period, unless `LATE_STREAK_MAX` is hit;
  else release at `max(target, now)`. FIFO full: release the head now at its target. Lowest mode: if a newer frame is
  already in the FIFO, drop the older late one; never hold more than 1. **Unverified:** that every TV decoder has
  ≥ 4 output buffers so holding 3 does not stall it; if decode fps drops, lower `JITTER_FRAMES`.

## 3. Audio placement (P1 audio, replaces `PRIME_FRAMES`)

- `a.written`: frames handed to AAudio, incremented by `numFrames` in `on_audio` under `ring_lock` (silence counts).
- Every ≤ 200 ms on the RAOP thread (never in the callback): `AAudioStream_getTimestamp(stream, CLOCK_MONOTONIC,
  &pos, &t_ns)` → cache. `AAUDIO_ERROR_INVALID_STATE` right after `requestStart` is normal: until it succeeds, assume
  frame `written` plays at `now + getBufferSizeInFrames / RATE`.
- A packet whose first frame lands at ring index `count` plays at `t_play = t_ns/1000 + (written + count - pos) * 1e6 / RATE`.
  Error `e = target - t_play` (µs). Ring target `count + e * RATE / 1e6`, smoothed (EWMA 1/8), clamped to
  `[AUDIO_MIN_FILL, RING_TARGET_MAX]` → `ring_set_target`. If the clamp bites, log it (audio plays late by the rest).
- Start, after `audio_flush`, after an underrun (`primed == 0`) or when `|e| > AUDIO_RESYNC_US`: `e > 0` → push
  `e` frames of silence first; `e < 0` → discard `-e` frames (from this packet, or `ring_discard` from the head).
  Then `primed = 1`. Target 0 (no sync yet, AAC-LC): fill to `AUDIO_MIN_FILL + TARGET_LATENCY_US - device latency`.

## 4. Drift compensation (P4, `ring.c`)

- `fill_avg` (frames × 32) is updated on every pop. Not correcting and `|avg - target| > DRIFT_BAND_OUT` → correcting;
  correcting and `|avg - target| ≤ DRIFT_BAND_IN` → idle. While correcting, every `DRIFT_EVERY` popped frames drop
  one frame (fill too high) or repeat the last one (too low). Single-frame edits at 44.1 kHz are a 0.25% pitch change.
- Rate: skew `s` needs `s × 44100` frames/s (44.1/s at 1000 ppm, i.e. one per 1000 frames ≈ 22.7 ms on average);
  capacity is `44100 / DRIFT_EVERY` = 110/s, so the error never grows past the 10 ms band plus one packet (480).
  With target ≤ 8820 and ring 13230 that leaves ≥ 3900 frames headroom: no overflow or underrun at ±1000 ppm for any
  duration.
- `ring.h` additions (pure, host-tested by `scripts/host-tests/drift_test.c`, which pushes 480-frame packets at
  `44100 × (1 ± 0.001)` frames/s and pops 192-frame bursts for 30 simulated minutes, asserting no overflow, no
  underrun after start, and `|avg - target| ≤ 441 + 480` throughout):
  ```c
  void   ring_set_target(ring_t *r, size_t target_frames); /* clamps to [AUDIO_MIN_FILL, RING_TARGET_MAX] */
  size_t ring_discard(ring_t *r, size_t frames);           /* drops from the head, returns frames dropped */
  int    ring_drift_step(ring_t *r);  /* called by ring_pop per popped frame: -1 drop, +1 repeat, 0 none */
  /* ring_t gains: size_t target, fill_avg, since_corr; int correcting; uint32_t dropped, repeated */
  ```
  `PRIME_FRAMES` and the self-priming in `ring_pop` go away; `primed` is set by audio.c's placement.

## 5. Frame-rate-independent PTS (P6)

```c
typedef struct { int64_t last_in_us, last_pts_us; int started; } pts_map_t;
int64_t pts_map_next(pts_map_t *m, int64_t ts_us); /* ts_us = ntp_time_remote / 1000 */
```
First call: `pts = 0`. Then `d = ts_us - last_in_us`: `d > 0` → `pts = last_pts + d` (gaps of any length are fine:
a static Mac screen sends nothing); `d ≤ 0` (duplicate, reorder, sender reset) → `pts = last_pts + 1`. `ts_us == 0`
→ `last_pts + period`. Always store `last_in_us = ts_us` when non-zero. Result is strictly increasing.
`pts_test.c`: 24/30/60 fps sequences give deltas 41667/33333/16667; variable fps; duplicates and a backward jump
stay strictly increasing. Slots: `seq` is a per-decoder counter incremented per queued AU; slot `seq % 64` holds
`{pts_us, queued_at, target_us}`; the drain thread scans the 64 slots for `info.presentationTimeUs`
(missing → no latency sample, render now).

## 6. Keyframe recovery (P3)

- UxPlay has **no keyframe request**: `conn_feedback` is the Mac's 2 s heartbeat POST, `video_flush` runs only in
  `conn_destroy` (`raop.c` ~570), and the mirror stream is **TCP** (`raop_rtp_mirror.c` `recv` on `stream_fd`) with
  no RTCP. The network cannot lose frames; only we can (input timeout, too-small buffer, `data[0] != 0`, a codec
  started mid-GOP). So first make drops rare: retry `dequeueInputBuffer(30000)` up to 3 times while `running`.
- Format: `d->data` is **Annex B** (UxPlay replaces each 4-byte length with `00 00 00 01`). When an SPS+PPS packet
  arrived, they are prepended to the next AU (`nal_count += 2`), which is (almost) always the IDR; M1/M2 Macs put
  SEI (6) before the IDR slice. IDR test: scan for `00 00 00 01`, NAL type `byte & 0x1f == 5`. A failed
  decrypt sets `data[0] = 1`.
- Policy: any drop, or a new codec, sets `needs_idr` and `idr_wait_since`. While set, skip AUs without a type-5 NAL
  (`st.idr_skipped++`); clear on an IDR, or after `IDR_WAIT_MAX_US` (log "no IDR in 2 s, resuming"). Cache the
  last SPS/PPS (types 7, 8) and feed them to a new codec as `csd-0`/`csd-1` (or a `BUFFER_FLAG_CODEC_CONFIG` input)
  so an IDR without them still decodes. **Unverified:** how often the Mac sends IDRs unprompted.
- Late-dropped decoded frames (section 2) do not touch references and never set `needs_idr`.

## 7. Test hooks

Pure helpers in a new `app/src/main/cpp/avsync.c/.h` (no Android headers), each host-tested:
```c
int64_t offset_update(offset_est_t *e, int64_t arrival_us, int64_t ts_us); /* returns est; offset_test.c */
int64_t pts_map_next(pts_map_t *m, int64_t ts_us);                          /* pts_test.c */
int     nal_has_idr(const uint8_t *annexb, int len);                       /* idr_test.c */
typedef enum { AV_HOLD, AV_DROP, AV_RENDER } av_action_t;
av_action_t av_video_action(int64_t now_us, int64_t target_us, int64_t period_us, int late_streak,
                            int64_t lead_us, int64_t *release_at_us);      /* late_test.c */
int64_t av_audio_error_us(int64_t target_us, int64_t ts_time_us, int64_t ts_pos, int64_t written,
                          size_t count, int rate);                         /* placement */
```
plus the `ring.h` functions (`drift_test.c`). On device only (paste into the PR): one `sync:` line per second
`late N, idr_skip N, lead avg/min ms (target - release), off_v drift us/s, a-v ms (off_a - off_v), audio err avg ms,
fill/target ms, drift drop/rep N, xruns N`; the existing `stats:` line with "network" replaced by
`jitter avg/max ms` (`s - off_v`). Human checklist: clapper/lip-sync video in both modes (note the offset, then set
`AV_TRIM_US`), 30 min mirroring with no clicks and stable `a-v`/`fill`, Mac far from the router: picture recovers in
< 1 s, `late` rises but `idr_skip` stays 0 unless input drops occurred.

## 8. Order and edit points

1. P6 + helpers: `avsync.c/.h` (+ CMakeLists), `pts_test.c`, `offset_test.c`. `native_bridge.c`: `g.pts_us` (~48)
   → `pts_map_t` + `seq`; `st.queued_at[64]` (~95) → slot array; `cb_video_process` (~375: replace `sent/now`
   REALTIME stat, ~393 PTS, ~405 slot write); reset in `cb_set_codec_and_size` (~414).
2. P1 video: `drain_loop` (~275: slot lookup at ~283, `releaseOutputBuffer` ~288 → FIFO + `av_video_action` +
   `releaseOutputBufferAtTime`), `late_test.c`.
3. P3: `cb_video_process` (~398 input retry, `needs_idr` skip), `create_codec` (~304 csd), `idr_test.c`.
4. P1 audio: `audio.h`/`audio_decode(data, len, target_us)`, `cb_audio_process` (~491) computes the target;
   `audio.c` `on_audio` (~48, `written`), `open_stream` (~57), `audio_decode` (~107 PTS in/out, placement before
   `ring_push` ~133), `audio_flush` (~141).
5. P4: `ring.c`/`ring.h` (`ring_pop` ~24, drop `PRIME_FRAMES`), `drift_test.c`, update `ring_test.c`.
6. P2: `JITTER_FRAMES`/`TARGET_LATENCY_US` by mode, `Native.start(.., lowLatency)`, Prefs toggle.
Line numbers are from commit `4a838d5`; find the functions by name if they moved.
