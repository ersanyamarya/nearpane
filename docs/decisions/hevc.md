# H.265 (HEVC) mirroring

**Decision: conditional GO, behind a capability gate and an opt-out. Keep it off by default until the owner has run
the device checks at the end.** The pinned UxPlay (`28ed70a`) already parses and delivers HEVC. The only cost on our
side is the decoder path in `native_bridge.c` and `avclock.h`. HEVC is useful only when we ask for more than 1080p, so
advertise it only on 4K-capable TVs that have a hardware `video/hevc` decoder.

- Advertising is one runtime feature bit. Our TXT builder already reads that bit, so nothing in UxPlay needs patching.
- The codec is fixed per session and there is no fallback inside a session. A broken HEVC decoder therefore needs a
  fallback in the advertisement, not in the decoder.
- At 1080p the Mac keeps sending H.264, so HEVC gives no gain there.

## 1. Advertising (verified in source)
- It is AirPlay features **bit 42, "SupportsScreenMultiCodec"**, which is `features2` bit 10 (`0x400`). The default
  `FEATURES_2` is `"0x0"` (`lib/dnssdint.h:34`).
- uxplay sets it at runtime: `dnssd_set_airplay_features(dnssd, 42, h265_support)` after `dnssd_init`
  (`uxplay.cpp:2565`, `-h265` flag). It is not a compile-time option.
- `dnssd_android.c:61,78` prints `ft=`/`features=` from `dnssd->features1/2`. It would pick up the bit if we set it after
  `dnssd_init` and before `dnssd_register_raop/airplay`.
- `/info` (`raop_handlers.h:133`) reads the same `dnssd_get_airplay_features`, so mDNS and `/info` stay consistent.
- Turning the bit off later means setting it to 0 and then re-registering both NsdManager services, because the TXT
  record is built at registration.

## 2. What the Mac sends and what UxPlay delivers (verified in source)
- SETUP has no codec negotiation. UxPlay detects the codec in-band from the unencrypted type `0x01` parameter-set
  packet (option `0x1e 0x01`). If `payload+4` holds the `hvc1` fourcc, the codec is H.265; otherwise it is H.264
  (`raop_rtp_mirror.c:613-724`).
- The codec is locked at the first `0x01` packet. A later change of codec sets `conn_reset` (`:630,:721`). **There is
  no H.264 fallback in the same session.** If `video_set_codec_and_size` returns < 0, the connection drops (`:624`).
- The Mac picks the codec. The UxPlay README (`-h265`) says recent Macs send HEVC only when the requested height is
  above 1080.
- With bit 42 off, a high-resolution request can get a `0x01` packet with **no payload**. UxPlay then logs
  "non-h264 video but … bit 42 … not set", sets `unsupported_codec` and ends the mirror thread (`:606-611`, README
  1.67).
  - Note: `DisplayMode.kt` already asks for up to 3840x2160 based on H.264 decoder support. A device test must check
    whether that 4K request without bit 42 already hits this case.
- Delivered data is Annex B. VPS+SPS+PPS get 4-byte start codes and are prepended to the next VCL packet, with
  `nal_count += 3` and `is_h265 = true` (`:535-546`, `:681-700`). The parameter-set buffer is 1024 bytes (`:182`).
- Resolution and frame rate come from our `width/height/maxFPS` plist. UxPlay's 4K default is 3840x2160 at 30 fps.
- UxPlay has nothing about HDR or 10-bit in mirroring. Profile and bit depth come only from the SPS
  (`general_profile_idc`, where 2 = Main10). This is unverified and needs a device.
- Harmless UxPlay quirk: the HEVC `nalu_type` expression (`& 0x7e >> 1`) is wrong, but it only feeds a commented-out
  log line.

## 3. Nearpane today, and the exact changes
Today, `cb_set_codec_and_size` returns -1 for anything that isn't H.264, so the session resets. `is_h265` frames are
dropped (`native_bridge.c:485`). `create_codec` uses `video/avc`. `nal_has_idr` and `nal_param_sets_len` use
`p & 0x1f` with types 5/7/8. The csd cache is 512 bytes.

Changes needed:
1. **Codec state:** add `g.hevc`, set in `cb_set_codec_and_size`. Accept `VIDEO_CODEC_H265` only when the gate in
   change 7 passed. Drop the `is_h265` early return in `cb_video_process`.
2. **MIME:** `create_codec` takes the MIME type, `video/hevc` or `video/avc`. The "no decoder" log names the codec.
3. **csd:** for HEVC, `csd-0` is VPS+SPS+PPS in one Annex B buffer (MediaCodec csd table). Add `hevc_param_sets_len`
   for the leading run of types 32/33/34, where type = `(p >> 1) & 0x3f`. Raise `g.csd` to 1024 to match UxPlay.
   Clear the csd cache on a codec change so H.264 sets never reach an HEVC decoder.
4. **IDR:** add `hevc_has_irap` for types 19 (IDR_W_RADL) and 20 (IDR_N_LP). Also accept 21 (CRA): Apple's encoder
   uses IDR, but CRA is a valid resume point. Add both helpers to `avclock.h` with host tests in
   `scripts/host-tests/idr_test.c`.
5. **SEI/AUD:** no change. They pass through unchanged, and the `data[0]` validity check still holds (Annex B starts
   with 00).
6. **Feature bit:** a new JNI argument `hevc` on start. When true, call `dnssd_set_airplay_features(g.dnssd, 42, 1)`
   before `dnssd_register_*`.
7. **Capability gate (Kotlin, `DisplayMode.kt`):** advertise HEVC only if all of these hold:
   - `MediaCodecList(REGULAR_CODECS)` has a `video/hevc` decoder that is hardware. Use `isHardwareAccelerated` on
     API 29+. Below that, exclude names starting with `OMX.google.` or `c2.android.`.
   - `areSizeAndRateSupported(w, h, fps)` holds for the advertised mode.
   - The advertised height is above 1080. Below that, HEVC has no benefit.
   - The user hasn't turned it off in Settings (new Prefs key, on by default once validated).
8. **Fallback:** an HEVC configure or start failure, or no decoded output within `IDR_WAIT_MAX_US` of the first HEVC
   unit, triggers this:
   - Persist `hevcBroken` in Prefs.
   - Clear bit 42 and re-register mDNS, and lower the mode to the best H.264 mode.
   - Return -1 so the Mac drops and reconnects with H.264.
   - Without this, the Mac would reconnect with HEVC in a loop.

## 4. Risks and benefits
- **Risk: decoder failure is a total failure.** A TV that lists a `video/hevc` decoder but fails on Apple's stream
  (Main10, level, size) gets a black screen. The cause is one bad advertisement. The gate and the persisted fallback
  in change 8 are mandatory.
- **Risk: latency.** HEVC decoders on TV SoCs often buffer more output frames than AVC, which hurts the lead and sync
  numbers in `av-sync.md`. Measure with the existing `stats:` and `sync:` logs.
- **Risk: 10-bit/HDR.** A Main10 stream onto an 8-bit Surface may render wrong or not configure at all. This can't be
  checked in source, only on a device.
- **Benefit:** 4K mirroring at roughly half the H.264 bitrate. That saves Wi-Fi headroom, means fewer late frames and
  sharper text.

## Owner must test on the real TV (before turning it on by default)
1. With bit 42 off and a 4K mode, mirror from an Apple-silicon Mac. Look in logcat for "bit 42 … not set": is the 4K
   request already broken?
2. With bit 42 on at 3840x2160: confirm logcat shows the `hvc1` path. Log the SPS `general_profile_idc` to see Main or
   Main10. Confirm the picture is correct, with no green or garbled frames.
3. Compare HEVC with H.264 at the same mode: `stats:` fps and kbit/s, `sync:` lead and late counts, decode ms.
4. Force a failure (for example a bad MIME type in a debug build). Check that the fallback re-advertises, the Mac
   reconnects with H.264, and the choice survives a restart.
5. Disconnect and reconnect, plus Mac sleep/wake (`0x5e` packets): the decoder recovers at the next IRAP.
