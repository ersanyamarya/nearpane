# Building Nearpane

```bash
scripts/setup-deps.sh        # once: fetches UxPlay + libplist, builds OpenSSL (needs the Android NDK)
./gradlew installDebug       # with the device connected over adb
```

Requires the NDK version in `gradle.properties` (`nearpane.ndkVersion`) and CMake 3.22.1 from the Android SDK. minSdk is 29.

Checks: `./gradlew assembleDebug lint test && scripts/host-tests.sh`. Release builds use R8; the JNI keep rules are in
`app/proguard-rules.pro`. A release build needs `keystore.properties` (never committed); debug builds do not.

`scripts/signing.sh help` explains how to create, back up and restore the release signing key.

The README pictures come from `docs/images/src`. Run `pnpm install && pnpm readme:images` to redraw them.

## How the code is laid out

- `app/src/main/cpp`: UxPlay's C protocol core plus two small files of ours: `dnssd_android.c`
  (builds the DNS-SD TXT records) and `native_bridge.c` (JNI, hardware H.264 decode via MediaCodec).
- `airplay/Receiver.kt` announces the services with Android's NsdManager.
- `MainActivity.kt` shows the idle screen and the video surface.

Third-party code and its pinned versions are listed in [third-party.md](third-party.md). The reasons behind the native
design are in [decisions/](decisions/).
