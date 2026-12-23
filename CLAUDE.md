# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.
## Implementation principles

Remember, before writing any code:

1. Does this need to exist?   → no: skip it (YAGNI)
2. Already in this codebase?  → reuse it, don't rewrite
3. Standard library does it? → use it
4. Native platform feature?   → use it
5. Installed dependency?      → use it
6. One line?                  → one line
7. Only then: the minimum that works → If reusable, write it in a shared file/widget.

## Project

Nearpane is an Android TV app (Kotlin + Compose for TV + NDK C) that acts as a wireless display receiver for a Mac. Package `com.sanyamarya.nearpane`, single module `:app`. GPL-3 (UxPlay).

- `app/src/main/cpp/` — UxPlay core (fetched into `third_party/` by `scripts/setup-deps.sh`, gitignored, pinned commits) + our `dnssd_android.c` (TXT records only) and `native_bridge.c` (JNI + MediaCodec decoder with its own drain thread).
- mDNS is registered from Kotlin (`airplay/Receiver.kt`, NsdManager) using the TXT bytes native builds. `raop_set_dnssd` must run before the TXT records are built (it sets the public key).
- H.264 video via MediaCodec; AAC-ELD/LC audio via MediaCodec + AAudio (`audio.c`). Only AAC is advertised (`cn=2,3`) because there is no ALAC decoder. Foreground service and boot start come later.
- No device in CI: testing needs the real TV on the same Wi-Fi (`adb connect <ip>:5555`); emulator NAT hides mDNS. An emulator is still good for UI work (idle screen, focus, settings); on an Apple-silicon Mac use an arm64 image, on Intel the `x86_64` ABI is built too.
- The NDK version lives only in `gradle.properties` (`nearpane.ndkVersion`); `scripts/setup-deps.sh` and CI read it from there. ABIs: `arm64-v8a`, `armeabi-v7a`, `x86_64`.
- UI state is one `Facts` value reduced by the pure `reduce()` in `airplay/ReceiverState.kt` into `ReceiverState` (Starting, Stopped, Ready, Offline, Connecting, AudioOnly, Mirroring, Stalled, Disconnected, Error). Writers call `Session.dispatch(Event)`; the UI reads `Session.facts`. User-visible strings are in `res/values/strings.xml`.
- Plug and play is a product rule: no PIN, pairing or approval prompt, and nothing that needs adb for normal use.

## Commands

```bash
pnpm install && pnpm brand       # redraw docs/brand/*, the banner, icons, splash and Play images from docs/brand/mark.svg
pnpm brand:check                 # fail if a generated brand file drifts from the mark
./gradlew assembleDebug          # build debug APK
./gradlew installDebug           # install on connected device/emulator (use an Android TV emulator)
./gradlew lint                   # Android lint
./gradlew test                   # JVM unit tests (app/src/test): state machine, network policy, display mode, TXT parsing
scripts/host-tests.sh            # host-compiled C tests (scripts/host-tests/*_test.c, ASan/UBSan): ring, drift, clock, PTS, IDR, TXT
./gradlew test --tests 'com.sanyamarya.nearpane.airplay.ReceiverStateTest'   # single unit test class
./gradlew connectedAndroidTest   # instrumented/Compose UI tests (none exist; app/src/androidTest is absent)
```

`junit` is a `testImplementation` dependency. Test pure logic: extract it from Android-bound code instead of mocking `Context`. The phase gate is `./gradlew assembleDebug lint test && scripts/host-tests.sh`. Design decisions live in `docs/decisions/` (native threading, multi-Mac, overlay fallback, A/V sync, HEVC); read them before changing the native code.

## Build setup

- AGP 9.5.3, Gradle 9.9.4, Kotlin 2.5.0. AGP 9 provides built-in Kotlin support, so there is no `org.jetbrains.kotlin.android` plugin — only `kotlin.compose`. Don't add the kotlin-android plugin.
- All versions live in the version catalog `gradle/libs.versions.toml`; reference deps via `libs.*` aliases.
- `compileSdk` 37 (minor 2, new `compileSdk { version = release(...) }` DSL), `targetSdk` 36, `minSdk` 29, Java 11 bytecode.
- Repositories are centralized in `settings.gradle.kts` (`FAIL_ON_PROJECT_REPOS`) — don't add repositories in module build files.

## UI conventions

- Use TV Compose components from `androidx.tv.material3` (`Surface`, `Text`, `MaterialTheme`, etc.) and `androidx.tv.foundation`, not phone `androidx.compose.material3`. TV Material APIs are alpha and need `@OptIn(ExperimentalTvMaterial3Api::class)`.
- Wrap screens in `NearpaneTheme` (`ui/theme/Theme.kt`), which picks the TV dark/light color scheme from `isSystemInDarkTheme()`.
- The manifest declares the activity for both `LAUNCHER` and `LEANBACK_LAUNCHER`, with touchscreen and leanback marked `required="false"`, so the app installs on TV and non-TV devices. Design for D-pad focus navigation.
