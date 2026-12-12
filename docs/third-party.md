# Third-party code

Native dependencies are fetched by `scripts/setup-deps.sh` into `app/src/main/cpp/third_party/` (gitignored) at pinned
versions. Never edit files there; changes belong in our own files (`dnssd_android.c`, `native_bridge.c`, `audio.c`,
`ring.c`, `avclock.h`).

| Dependency | Pin (in `scripts/setup-deps.sh`) | Used for |
|---|---|---|
| UxPlay (FDH2/UxPlay) | `UXPLAY_COMMIT=28ed70a9876fe3f5864479f4e0d07abe4678383a` | AirPlay protocol core (RAOP, pairing, mirroring). GPL-3, so Nearpane is GPL-3. |
| libplist | `LIBPLIST_COMMIT=f41b1ea67045e0c09339974d83e389972d84f166` | property lists in the AirPlay protocol |
| OpenSSL | `OPENSSL_TAG=openssl-3.5.9` | static `libcrypto` per ABI (arm64-v8a, armeabi-v7a, x86_64) |

The NDK version is `nearpane.ndkVersion` in `gradle.properties`.

## Upgrading a pin

1. Change the commit or tag in `scripts/setup-deps.sh`, delete the matching folder under `third_party/` (and
   `openssl/<abi>` for OpenSSL), and run `scripts/setup-deps.sh`.
2. Read the upstream changes to the headers we use: `raop.h` (callback signatures), `stream.h` and `raop_ntp.h`
   (the `video_decode_struct` / `audio_decode_struct` fields), `dnssdint.h` (feature bits). Re-check
   `docs/decisions/av-sync.md` (the NTP field meanings) and `docs/decisions/multi-mac.md` (the `nohold`
   behaviour) against the new source.
3. `./gradlew assembleDebug lint test && scripts/host-tests.sh` must pass.
4. Run the on-device checklists in `docs/nearpane-fixes-plan.md` (mirror, audio sync, a second Mac, Wi-Fi drop).
5. Update this file with the new pin.
