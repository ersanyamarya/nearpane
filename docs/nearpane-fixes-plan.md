# Nearpane fixes and polish plan

Nearpane turns an Android TV, phone or tablet into an AirPlay screen for a Mac. This plan fixes the robustness,
playback and UX problems found in the code review, adds a test harness and CI file, and keeps the product plug and
play. When every phase is done, a fresh install mirrors a Mac with no adb, no settings changes and no PIN. The screen
always says what is happening and how to fix it, video and audio stay in sync, and a network change or a second Mac
cannot wedge the receiver.

> **Nothing is deployed or pushed.** No `git push`, no release uploads, no Play Store, and no `adb install` to a user
> device. The only exceptions are rows and lists marked **human on-device check**, which the human runs on their own
> TV (`adb connect <ip>:5555`). Models never run them.

> **Plug and play is a hard constraint.** Do not add a PIN, password, pairing code or connection-approval prompt. The
> receiver stays open by design. Nothing may need adb, settings changes or configuration to get a working mirror.

## How to use this plan

- One phase per coordinator session, in order. Tick a task's box (`[ ]` → `[x]`) in the commit that finishes it.
- Branching: work directly on `main`. No branches, no worktrees. Make one commit per phase once its "Done when"
  checks pass. Never push.
- **Model column:** `claude-agent/haiku` for mechanical work, `claude-agent/sonnet` for normal implementation, and
  `claude-agent/opus` only for these rows:
  - Phase 2, JNI lifetime and exceptions (R9): a race on the global listener ref or a pending JNI exception crashes
    the process at random. Review rarely catches it and only the TV reproduces it.
  - Phase 2, decoder lock restructure (R11): a threading change across the main, RAOP and drain threads. A wrong
    lock order deadlocks or crashes in ways no test here catches.
  - Phase 2, multi-Mac takeover (R12): sets the global session semantics that the Phase 3 state machine and the
    Phase 5 clock build on.
  - Phase 4, overlay-permission fallback decision (U6): a permission boundary with Android version and vendor
    differences (background activity starts). A wrong call breaks plug and play on real TVs.
  - Phase 5, A/V sync and clock design (P1 to P4, P6): a spec that four later tasks implement. A wrong reading of
    the RAOP NTP fields spreads silently.
  - Phase 6 stretch, HEVC spike (P5): needs verified facts about the pinned UxPlay's H.265 support and advertisement
    flags before any code is written.
- **Roster:** small = `claude-agent/haiku`, mid = `claude-agent/sonnet`, large = `claude-agent/opus`.
- **The coordinator runs on `claude-agent/sonnet` and never switches model** (the prompt cache is per model).
  Sonnet rows run inline.
- **Haiku and Opus rows run as subagents** when the harness can choose a subagent model; otherwise run them inline.
  The brief must stand alone: task row, files, "Done when" check and, for Opus, its reason. The coordinator reviews
  the diff, runs the phase's test command (below), then ticks the box.
- **Phase test command:** `./gradlew assembleDebug lint test && scripts/host-tests.sh`. `scripts/host-tests.sh`
  exists from Phase 1 onwards; until it does, run the Gradle part alone.
- **Batch:** consecutive Haiku rows on nearby files go to one subagent; a lone one-file Haiku row runs inline.
  Subagents on the same files run one after another.
- A task runs in its own session (the harness's new-session command with the tier's model) only if the user wants
  to steer it.
- **UI rows:** before editing any Compose UI, run the `impeccable` skill and load its craft-floor reference. Use
  Operate mode for app UI, with a 10-foot TV layout and D-pad focus. `docs/brand.md` (and `PRODUCT.md` from
  Phase 1) is the visual authority.
- "Human on-device check" lists are not model tasks. The coordinator prints them at the end of the phase and waits
  for the human's result before committing. If the human cannot run them now, commit anyway and record "pending"
  in the Decisions log.
- Ask before going beyond a phase's tasks. Log decisions and surprises in "Decisions log".

## Ground rules

- **Stack:** Kotlin with Compose for TV (`androidx.tv.material3`, `@OptIn(ExperimentalTvMaterial3Api::class)`; never
  phone `material3`), plus NDK C in `app/src/main/cpp/`. AGP 9.0.1 has built-in Kotlin, so never add the
  `kotlin-android` plugin. Kotlin 2.0.21. All versions go in `gradle/libs.versions.toml` and repositories in
  `settings.gradle.kts` only. `minSdk` is 29 (CLAUDE.md wrongly says 21), `targetSdk`/`compileSdk` 36. ABIs are
  `arm64-v8a` and `armeabi-v7a` (plus `x86_64` after Phase 7).
- **Principles (CLAUDE.md):** YAGNI; reuse existing code (`ControlButton`, `Session`, `Prefs`, `stats_log`); platform
  APIs first; put reusable UI in a shared file under `ui/`.
- **Layout:** Kotlin in `app/src/main/java/com/sanyamarya/nearpane/` (`airplay/` for receiver and service code,
  `ui/` for shared composables). Native code in `app/src/main/cpp/`. JVM tests in `app/src/test/java/...`. Host C
  tests in `scripts/host-tests/` with the runner `scripts/host-tests.sh`. Design and decision notes in
  `docs/decisions/`.
- **Native deps:** `third_party/` is gitignored and fetched by `scripts/setup-deps.sh` at pinned commits. Never edit
  files under `third_party/`. Read its headers (for example `raop.h`, `raop_ntp.h`, `stream.h`) to verify the
  `video_decode_struct` and `audio_decode_struct` fields and the callback signatures before using them.
- **Testing:** JVM unit tests for pure Kotlin logic. Extract pure functions from Android-bound code instead of
  mocking `Context`. Host-compiled C tests use the system `cc`, with no Android headers. There is no device in CI,
  and mDNS cannot be tested on an emulator (NAT), so every network or playback behaviour ends in a human on-device
  check plus `adb logcat -s Nearpane` lines that the human pastes back.
- **Safety:** never print or commit `keystore.properties`, keystore files, `pairing.key` or `device_id`. Never
  delete tracked files or uncommitted changes the human has not confirmed (see Phase 1 hygiene). Release builds are
  local only and never uploaded.
- **Voice:** UI copy follows `docs/brand.md`: direct, confident and friendly, with no "Oops". Colours are Mint
  `#2BD9A0`, Yellow `#FFD60A`, Ink `#111111`, White and Muted `#5E5E5E` (plus the new muted-on-dark token from
  Phase 1). The font is JetBrains Mono.
- **Verify before coding:** use Context7 for `androidx.tv.material3` focus APIs, `NsdManager` unregistration
  callbacks, `ConnectivityManager.NetworkCallback`, `WifiManager.WifiLock` modes, `AMediaCodec_releaseOutputBufferAtTime`,
  AAudio timestamps and `dataExtractionRules`. Read `third_party/UxPlay/lib/raop.h` for the callbacks, and check for
  any keyframe-request or disconnect API.

## Phase 1: Safety, quick wins and a test harness

**Value:** Release builds no longer fail without a keystore. Private keys stay out of backups. A failed start shows
an error with Retry instead of "Starting…" forever. Focus is visible, Back cancels a rename, and there is a JVM and
host-C test harness that later phases extend.
**Done when:** `./gradlew assembleDebug lint test && scripts/host-tests.sh` passes with at least the new
`ReceiverTxtTest`, `PrefsNameTest`, `txt_add` and ring tests. `grep -n 'allowBackup="false"' app/src/main/AndroidManifest.xml`
matches. `mv keystore.properties /tmp/ks.bak && ./gradlew help && mv /tmp/ks.bak keystore.properties` succeeds.
`grep -rn "lightColorScheme" app/src/main` finds nothing. `PRODUCT.md` exists.

| Done | Task | Model |
|---|---|---|
| [x] | T6 repo hygiene: show the human `git status`, `git diff .gitignore`, the content of the deleted `.ignore` (`git show HEAD:.ignore`) and `git ls-files .idea`. Propose: keep the `.gitignore` edits, add `.trail/cache/` and `.idea/` (except `codeStyles/`) to `.gitignore`, untrack the rest of `.idea` with `git rm --cached`, and confirm the `.ignore` deletion. Apply only what the human confirms; delete nothing on your own. | claude-agent/haiku |
| [x] | R6 in `app/build.gradle.kts`: load `keystore.properties` only if the file exists, create the release `signingConfig` only then, and assign it to the release build type only when it exists. Debug and `./gradlew help` must work with the file absent. | claude-agent/haiku |
| [x] | R8 in `AndroidManifest.xml`: set `android:allowBackup="false"` and add `res/xml/data_extraction_rules.xml` (exclude everything in cloud-backup and device-transfer) referenced by `android:dataExtractionRules`, so `pairing.key`, `device_id` and prefs are never backed up or transferred. | claude-agent/haiku |
| [x] | T1 JVM harness: add `junit` 4.13.2 to `gradle/libs.versions.toml` and `testImplementation(libs.junit)` to `app/build.gradle.kts`. Make `Receiver.parseTxt` `internal`. Extract `Prefs.cleanName(raw: String): String?` (trim, `take(MAX_NAME_LENGTH)`, blank becomes null) and use it in `setDeviceName`/`deviceName`. Add `ReceiverTxtTest` (empty, `k=v`, key without `=`, value with `=`, length byte above 127) and `PrefsNameTest`. | claude-agent/sonnet |
| [x] | T1 host C harness: create `scripts/host-tests.sh`, which compiles with `cc -Wall -Werror -fsanitize=address,undefined` and runs every `scripts/host-tests/*_test.c`. Move the audio ring (`ring_push` and the ring read in `on_audio`, `audio.c` ~49-82) into `app/src/main/cpp/ring.h` and `ring.c` with no AAudio dependency and no behaviour change, and add it to `CMakeLists.txt`. Write `ring_test.c` (push/pop, wrap, overflow drops oldest, underrun pads silence, priming threshold) and `txt_test.c`, which includes `dnssd_android.c` with `-I third_party/UxPlay/lib` and tests `txt_add` bounds and the length prefix. If `third_party` is missing, skip `txt_test` with a message. | claude-agent/sonnet |
| [x] | R7 in `audio.c`: make `audio_flush` (~169) also reset the ring (head, count, primed) through a new `ring_reset` under `ring_lock`. Make `a.gain` an `_Atomic float` (or store the bits in an `atomic_uint`) written by `audio_set_volume_db` and read once per callback in `on_audio`. Add a `ring_reset` case to `ring_test.c`. | claude-agent/sonnet |
| [x] | R1 in `native_bridge.c` `Java_..._start` (~284-318): on every `goto out` path, free what was created (`raop_destroy`, `dnssd_destroy`, `DeleteGlobalRef(g.listener)`) and null the globals so a second `start` works. In `Receiver.start()`, call `Native.stop()` when the port is below 0 and leave no NSD registrations behind. Calling start twice after a failure must not leak or crash (verify by reading the code; log each failure reason). | claude-agent/sonnet |
| [x] | R2 plumbing: add `Session.startError: MutableStateFlow<String?>`. Have `ReceiverService` set it when `Receiver.start()` fails and clear it on success. In `MainActivity` (~185-193), replace the endless "Starting…" with a short error line and a Retry `ControlButton` that calls `ReceiverService.restart`. Phase 3 restyles this; keep it minimal here. | claude-agent/sonnet |
| [x] | Write a minimal `PRODUCT.md` through the impeccable skill's init flow. Infer the answers from `docs/brand.md`, README and the hard constraints in this plan (plug and play, no PIN, open receiver, 10-foot UI, D-pad). Ask nothing interactively, and record the inferred answers in the Decisions log. | claude-agent/sonnet |
| [x] | U2 token: run impeccable (craft-floor) first. Add `MutedOnDark` to `ui/theme/Color.kt` (start at `#A8A8A8`, compute and state the contrast ratio against `#111111`; it must be at least 4.5:1). Use it for every secondary text on Ink in `MainActivity.kt`, and add the token, its ratio and the rule "Muted `#5E5E5E` only on White" to `docs/brand.md`. | claude-agent/haiku |
| [x] | U3 focus: run impeccable (craft-floor) first. Change the shared `ControlButton` (`MainActivity.kt` ~237) so focus is always visible (a 2-3dp Mint or White ring plus a ~1.05 scale, honouring the animator duration scale). Fix the Name button, where `focusedContainerColor == containerColor` (~148-151). Request initial focus on the primary control with a `FocusRequester`. | claude-agent/sonnet |
| [x] | U4 (edit cancel): add a `BackHandler(enabled = editing)` in `MainActivity` that drops the edit without saving and returns focus to the Name control. | claude-agent/haiku |
| [x] | U8: make `NearpaneTheme` in `ui/theme/Theme.kt` always use the dark TV scheme, and delete the light scheme and the `isSystemInDarkTheme` branch. | claude-agent/haiku |

Human on-device check (Phase 1): install the debug APK on the TV yourself. D-pad through every control and confirm
the focus is visible. Rename, press Back mid-edit and confirm the name is unchanged. Turn Wi-Fi off and on, then
confirm there is no endless "Starting…".

## Phase 2: Service and network robustness

**Value:** The receiver survives Wi-Fi drops, interface changes and a second Mac. It never blocks the UI thread,
never shows a stale IP, never renames itself "Nearpane (2)" on restart, and stays discoverable while the TV idles.
**Done when:** the phase test command passes, including the new `LocalAddressTest` and `NetworkDebounceTest`.
`grep -n "onLost" app/src/main/java/com/sanyamarya/nearpane/airplay/ReceiverService.kt` matches.
`grep -n "ExceptionCheck" app/src/main/cpp/native_bridge.c` matches after each Java upcall.
`docs/decisions/multi-mac.md` and `docs/decisions/native-threading.md` exist.

| Done | Task | Model |
|---|---|---|
| [x] | R3: replace `Receiver.localIp()` (`NetworkInterface` scan) with an address from `ConnectivityManager.getLinkProperties(activeNetwork)`, accepting only `TRANSPORT_WIFI` or `TRANSPORT_ETHERNET` and the first `Inet4Address`, never throwing (null when offline). Keep the choice in a pure `pickLanAddress(addresses, transports)` with a `LocalAddressTest`. | claude-agent/sonnet |
| [x] | R4 in `ReceiverService`: add `onLost` and `onLinkPropertiesChanged` to the `NetworkCallback`. Set `Session.ip` to null on loss. Debounce events (~1.5 s) on a single-thread executor, so `Receiver.stop()`/`start()` (blocking joins) never run on the main thread. Restart only when the LAN IP actually changed; never restart mid-mirroring when it did not. Put the decision in a pure function with `NetworkDebounceTest`. | claude-agent/sonnet |
| [x] | R5 in `Receiver`: make `stop()` wait (bounded, ~2 s, on the service executor) until each `RegistrationListener` reports `onServiceUnregistered` or `onUnregistrationFailed` before returning, so the next `register` reuses the exact name. Log if the timeout hits. | claude-agent/sonnet |
| [x] | R9 JNI lifetime: in `native_bridge.c`, check `ExceptionCheck` (log and `ExceptionClear`) after every `CallVoidMethod` and `NewByteArray`/`NewStringUTF`. Make `notify_mirroring` take a local ref to `g.listener` under a lock (or a refcount) so `Native.stop` cannot delete it mid-call, and have `stop` wait for in-flight upcalls. Make `Native.txt` and `serviceName` return empty values when `g.dnssd` is NULL. Make `Native.target` `@Volatile` and serialise `display`/`discardUntilShown` with `@Synchronized`. Write the threading rules to `docs/decisions/native-threading.md`. Reason: listener races and pending JNI exceptions crash at random, and review rarely catches them. | claude-agent/opus |
| [x] | R11 decoder lock: restructure `cb_video_process` (~149-178), `setSurface` and `decoder_stop` (~112) so the main thread never waits on a `dequeueInputBuffer` timeout. For example, dequeue outside `g.lock` against a codec reference with a generation counter, or a short 0-5 ms timeout plus a "surface change pending" flag. `setSurface` and `decoder_stop` must return in a few ms. Add the rules to `native-threading.md`. Reason: a three-thread lock change where a mistake deadlocks or crashes, and nothing local tests it. | claude-agent/opus |
| [x] | R10 WifiLock: in `ReceiverService`, hold a `WifiManager.WifiLock` (`WIFI_MODE_FULL_LOW_LATENCY` while mirroring, `WIFI_MODE_FULL_HIGH_PERF` while idle) with this policy: always on TVs (`FEATURE_LEANBACK`), and on phones and tablets only while mirroring or plugged in. No partial wake lock: incoming packets wake the CPU. Release it in `onDestroy`. Record the policy and battery reasoning in the Decisions log. | claude-agent/sonnet |
| [x] | R12 multi-Mac: decide and implement "the newest connection takes over". In `cb_report_client` (~226), store the client name and id. When a different client connects while one is mirroring, end the old session cleanly (`end_mirroring`, `audio_stop`) and admit the new one. Plumb the name to Kotlin with a new `Native.Listener.onClient(name: String?)` and `Session.clientName`, following the R9 upcall rules. Write `docs/decisions/multi-mac.md` with the log lines that prove it. Reason: it sets the session semantics that the Phase 3 state machine and the Phase 5 clock build on. | claude-agent/opus |

Human on-device check (Phase 2): with `adb logcat -s Nearpane` running: (1) toggle TV Wi-Fi off and on and confirm
the IP line clears, then returns with no "(2)" in the Mac's Screen Mirroring list; (2) mirror from Mac A, then
connect Mac B (or the same Mac after a reconnect) and confirm B takes over without a crash; (3) put the TV in
standby for 10 minutes and confirm the Mac still sees it; (4) rotate the screen or open and close the app during
mirroring and confirm there is no ANR.

## Phase 3: State machine and idle/mirroring UI redesign

**Value:** The screen always says what is happening (ready, connecting to *Mac name*, mirroring, reconnecting,
disconnected, offline, error) and how to connect, in brand voice. The idle screen lets the TV screensaver run, the
device name is the hero, and every string is localisable.
**Done when:** the phase test command passes, including `ReceiverStateTest`, which covers every transition.
`grep -rn 'Text("' app/src/main/java` finds no literal user-visible strings. `grep -n FLAG_KEEP_SCREEN_ON
app/src/main/java/com/sanyamarya/nearpane/MainActivity.kt` shows it set and cleared based on mirroring.
`./gradlew lint` reports no new contrast or content-description warnings.

| Done | Task | Model |
|---|---|---|
| [x] | U12: move every user-visible string in `MainActivity.kt`, `ReceiverService.kt` (notification) and `ui/` into `res/values/strings.xml` (with placeholders for the name and IP), without changing the wording yet. | claude-agent/haiku |
| [x] | U5 model: in `airplay/Session.kt`, add `sealed interface ReceiverState` (`Starting`, `Ready(name, ip)`, `Offline`, `Connecting(client)`, `Mirroring(client, w, h)`, `Stalled(client)`, `Disconnected(client)`, `Error(message)`) and a pure `reduce(state, event)`. Events come from `running`, `startError`, `ip`, `clientName`, `mirroring` and a frame heartbeat. `Stalled` starts after ~2 s with no frames; `Disconnected` lasts ~3 s, then `Ready`. Expose `Session.state: StateFlow`. Add `ReceiverStateTest` for every transition. | claude-agent/sonnet |
| [x] | Frame heartbeat: add a cheap `atomic_long` count of frames rendered in the drain loop (`drain_loop`, ~92), read through `Native.framesRendered()`. `ReceiverService` polls it every 500 ms while mirroring and feeds the reducer. No new upcall per frame. | claude-agent/sonnet |
| [x] | U1 idle screen: run impeccable (craft-floor) first. Make the device name the hero. Replace the TV tagline "Your Mac, on any Android screen" with "On your Mac: Control Center → Screen Mirroring → <name>". Demote the IP to a small diagnostic line in `MutedOnDark`. Restyle the Name pill and "Start on boot" as quiet ghost controls that turn yellow only on focus. Raise secondary text to 24-28sp on TV and keep the phone layout working. Put reusable pieces (status line, ghost button) in `ui/`. | claude-agent/sonnet |
| [x] | U5 views: render each `ReceiverState`: "Connecting to <Mac>…", a "Reconnecting…" scrim over the last frame when `Stalled`, a brief "Disconnected", "Join the same Wi-Fi as your Mac" when `Offline`, and an error line with Retry (restyling the Phase 1 version). Use brand voice with no "Oops", and put every string in `strings.xml`. | claude-agent/sonnet |
| [x] | U4 rest: during mirroring, Back ends the session on the receiver (a new `Native.disconnect()` that ends the current connection through the RAOP API found in Phase 2, otherwise a receiver restart on the service executor), so audio never plays with no UI. After saving a rename, show "Now visible as <name>" for ~3 s. | claude-agent/sonnet |
| [x] | U7 motion and screen: set `FLAG_KEEP_SCREEN_ON` only while `Mirroring` or `Stalled` and clear it otherwise. Add a slow few-pixel drift of the idle content (burn-in protection) and a slow breathing of the logo mark in `NearpaneLogo` while `Ready`. Both stop when `Settings.Global.ANIMATOR_DURATION_SCALE` is 0. | claude-agent/sonnet |
| [x] | U9 accessibility: give `NearpaneLogo` a `contentDescription`, mark the status text as `liveRegion = Polite`, label the name field, and make every control on phones at least 48dp. | claude-agent/haiku |

Human on-device check (Phase 3): walk through idle → connecting (the Mac's name shows) → mirroring → pull the Mac's
Wi-Fi (see "Reconnecting…") → stop from the Mac (see "Disconnected", then idle). Press Back while mirroring and
confirm audio stops. Leave the TV idle and confirm the screensaver starts. Check the screens on a phone in portrait
and landscape.

## Phase 4: Plug-and-play first run and notification

**Value:** A fresh install mirrors with no adb: the app asks once, in friendly words, for the one permission it can
use, and still works where the TV hides that screen. The notification opens the app and can stop the receiver.
**Done when:** the phase test command passes. `README.md` contains no `adb shell appops` or `pm grant` instruction
for normal use. `docs/decisions/overlay-fallback.md` exists. `grep -n "ACTION_MANAGE_OVERLAY_PERMISSION\|POST_NOTIFICATIONS\|setContentIntent"`
over `app/src/main` matches all three.

| Done | Task | Model |
|---|---|---|
| [x] | U6 decision: document why `SYSTEM_ALERT_WINDOW` is needed (`BootReceiver`/`ReceiverService` bringing `MainActivity` up when a Mac connects), which background-activity-start exemptions apply on API 29-36 (overlay permission, a full-screen-intent notification, `BOOT_COMPLETED`, a foreground activity), what Android TV vendors expose, and pick the fallback chain. The recommended start: prompt for overlay if `canDrawOverlays` is false and the settings intent resolves; otherwise a full-screen-intent notification when mirroring starts; and always launch `MainActivity` itself on boot when start-on-boot is on. Write `docs/decisions/overlay-fallback.md`. Reason: a permission boundary that varies by Android version and vendor, where a wrong call silently breaks plug and play. | claude-agent/opus |
| [x] | U6 first run: show a one-time, skippable, friendly first-run card ("One tap so Nearpane can pop up when your Mac connects"). If `Settings.canDrawOverlays` is false and the intent resolves, it opens `Settings.ACTION_MANAGE_OVERLAY_PERMISSION` for this package. Store "seen" in `Prefs`. Never block mirroring on it. | claude-agent/sonnet |
| [x] | U6 fallback: implement the chain from `overlay-fallback.md` in `ReceiverService` and `BootReceiver` (for example a full-screen-intent notification with `USE_FULL_SCREEN_INTENT` that opens `MainActivity` on mirroring start when overlays are not allowed). | claude-agent/sonnet |
| [x] | Start on boot: keep it on by default (`Prefs.startOnBoot` already defaults to true). Move its toggle off the main view into a small settings sheet or row reached from a quiet "Settings" ghost control. Run impeccable (craft-floor) first. | claude-agent/sonnet |
| [x] | U10 notification in `ReceiverService.notification()`: set a `contentIntent` that opens `MainActivity`, add a "Stop" action that stops the service and clears sticky restart until the next app launch or boot, and add a "Quit" control in the settings sheet. On API 33+ phones, request `POST_NOTIFICATIONS` once, non-blocking. All strings go in `strings.xml`. | claude-agent/sonnet |
| [x] | README: replace the adb overlay-grant steps with the first-run flow, add a "Connect" section (Control Center → Screen Mirroring → name) and "Troubleshooting" (same Wi-Fi, a guest network that isolates clients, and the TV in deep standby). | claude-agent/haiku |

Human on-device check (Phase 4): uninstall, then install the debug APK on the TV and on a phone. Follow only the
on-screen flow and confirm mirroring works with no adb. Reboot the TV and confirm Nearpane is discoverable and pops
up on connect. Deny the overlay permission and confirm the fallback brings the video up. Use the notification Stop
and confirm the Mac no longer lists the device.

## Phase 5: Playback quality and A/V sync

**Value:** Lips match voices, video plays smoothly without extra lag, lost frames no longer smear the picture until
the next keyframe, and audio no longer clicks or drifts over long sessions.
**Done when:** the phase test command passes, including `drift_test.c` and `pts_test.c`. `docs/decisions/av-sync.md`
exists. `grep -n 16666 app/src/main/cpp/native_bridge.c` finds nothing. A debug build logs stats and a release-type
CMake config compiles `stats_log` out (`grep -n NEARPANE_STATS app/build.gradle.kts app/src/main/cpp/CMakeLists.txt`).

| Done | Task | Model |
|---|---|---|
| [x] | P7: compile `stats_log` and its counters only under `NEARPANE_STATS`, defined through `externalNativeBuild.cmake.arguments`/`cFlags` in the debug build type only. | claude-agent/haiku |
| [x] | A/V sync design spike: read `third_party/UxPlay/lib` (`raop_ntp.h`, `stream.h`, `raop_rtp*.c`) and write `docs/decisions/av-sync.md`. It must cover the exact meaning and units of `ntp_time_local`/`ntp_time_remote` in `video_decode_struct` and `audio_decode_struct`, one receiver clock (`raop_ntp_get_local_time` mapped to `CLOCK_MONOTONIC`), the video render time through `AMediaCodec_releaseOutputBufferAtTime`, audio placement through AAudio timestamps, the target latency and the low-latency vs smooth modes (P2), drift compensation (P4: drain-to-target with occasional sample drop or duplicate), frame-rate-independent PTS (P6), and what UxPlay offers to request a keyframe (P3). Include test hooks. Reason: four later tasks implement this spec, and a wrong reading of the NTP fields spreads silently. | claude-agent/opus |
| [x] | P6: derive PTS from `ntp_time_remote` per `av-sync.md` instead of `pts_us += 16666`, and index `queued_at[]` by a frame sequence number instead of `pts/16666` (`native_bridge.c` ~100, ~171). Put the PTS math in a small pure helper with `scripts/host-tests/pts_test.c` (24, 30, 60 and variable fps). | claude-agent/sonnet |
| [x] | P3: never leave a corrupt picture. When `dequeueInputBuffer` times out (~164), mark the stream as "needs IDR", drop following non-IDR NAL units until the next IDR, and request a keyframe if `av-sync.md` found an API for it. Log the count of skipped frames. | claude-agent/sonnet |
| [x] | P1 video: in `drain_loop`, release each output buffer with `AMediaCodec_releaseOutputBufferAtTime` at the shared-clock target time from `av-sync.md`. Drop frames already later than one frame period instead of rendering them. | claude-agent/sonnet |
| [x] | P1 audio: place decoded audio on the same clock. Use the AAudio frame-position timestamp to compute the current playout latency, and pad or trim the ring start so audio meets the target set in `av-sync.md` instead of a fixed ≥80 ms cushion. | claude-agent/sonnet |
| [x] | P4 drift: implement drain-to-target compensation in `ring.c` (drop or duplicate one frame per N when the fill level leaves the band in `av-sync.md`), with `scripts/host-tests/drift_test.c` simulating ±0.1% clock skew over 30 minutes without overflow or underrun. | claude-agent/sonnet |
| [x] | P2 smoothing: add a small bounded render-time schedule (jitter buffer of one to three frames) with the default tuned for smooth and low lag, plus a "Lowest latency" toggle in the settings sheet stored in `Prefs` and passed to native at start. Run impeccable (craft-floor) before the toggle UI. | claude-agent/sonnet |

Human on-device check (Phase 5): play a lip-sync or clapper test video on the Mac and mirror it. Note the perceived
offset in both modes and paste the debug `stats_log` latency lines. Mirror for 30 minutes and confirm there are no
audio clicks or growing offset. Move the Mac away from the router to force losses and confirm the picture recovers
in under a second instead of smearing.

## Phase 6: Display modes (stretch items at the end)

**Value:** 4K TVs receive a 4K stream and other screens get their native mode, within a sane cap.
**Done when:** the phase test command passes, including `DisplayModeTest`.
`grep -n "1920" app/src/main/java/com/sanyamarya/nearpane/airplay/Receiver.kt` finds no hard-coded size.

| Done | Task | Model |
|---|---|---|
| [x] | P5 mode: replace the hard-coded `width = 1920, height = 1080, fps = 60` in `Receiver.start()` with the current `Display.mode` (physical size and refresh rate, landscape), capped at 3840x2160 and 60 fps, with a fallback of 1920x1080@60 if the mode is unknown. Put the choice in a pure `pickAdvertisedMode()` with `DisplayModeTest`. Check that the H.264 decoder supports the size with `MediaCodecInfo` before advertising it, and step down to 1080p otherwise. | claude-agent/sonnet |
| [x] | Stretch, HEVC spike: verify whether the pinned UxPlay can advertise and deliver H.265 (feature bits, `is_h265` in `cb_video_process`, codec negotiation) and which TVs have a hardware HEVC decoder. Write `docs/decisions/hevc.md` with go or no-go. Reason: needs verified protocol facts before any code, and a wrong advertisement breaks every connection. | claude-agent/opus |
| [ ] | Stretch, HEVC implement (only if `hevc.md` says go): advertise H.265 only when `MediaCodecList` has a hardware `video/hevc` decoder, and configure the decoder by `is_h265` instead of discarding those frames. | claude-agent/sonnet |
| [x] | Stretch, U11: add a "Fit"/"Fill" video scaling option in the settings sheet (`Prefs`) applied to the mirror surface's aspect handling in `MainActivity`. The default stays Fit. Run impeccable (craft-floor) first. | claude-agent/sonnet |

Human on-device check (Phase 6): on a 4K TV, confirm with `stats_log` or the Mac's display settings that a 4K
stream arrives. On a 1080p TV or phone, confirm the native mode. For the stretch items, confirm HEVC mirrors (if
built) and that Fill crops without distortion.

## Phase 7: Tooling and docs

**Value:** The Android TV emulator can run the app for UI work. The NDK version lives in one place. A ready-to-use CI
workflow file exists, release builds shrink safely, and the docs match the code.
**Done when:** `./gradlew assembleDebug lint test && scripts/host-tests.sh` passes. `unzip -l app/build/outputs/apk/debug/*.apk`
lists `lib/x86_64/libnearpane.so`. `grep -rn "28.2.13676358"` matches exactly one source of truth.
`.github/workflows/ci.yml` exists and `actionlint` (if installed) passes. If `keystore.properties` exists,
`./gradlew assembleRelease` succeeds locally and the APK is not uploaded anywhere. `grep -n "minSdk" CLAUDE.md` says 29.

| Done | Task | Model |
|---|---|---|
| [x] | T4: add `x86_64` to `ABIS` in `scripts/setup-deps.sh` and to `abiFilters` in `app/build.gradle.kts`, and verify that `CMakeLists.txt` finds the x86_64 OpenSSL and libplist outputs. Move the NDK version into `gradle.properties` (`nearpane.ndkVersion`), read it in `build.gradle.kts` via `providers.gradleProperty` and in `setup-deps.sh` with a `grep` of `gradle.properties`. | claude-agent/sonnet |
| [x] | T3: enable `isMinifyEnabled = true` for release, with `proguard-rules.pro` keeping `com.sanyamarya.nearpane.airplay.Native` (all members) and `Native$Listener` (`onMirroring`, `onClient` and any later upcalls looked up by name). Build release locally only if `keystore.properties` exists; otherwise note the manual step in README. Never publish. | claude-agent/haiku |
| [x] | T2: add `.github/workflows/ci.yml` (Ubuntu, JDK 17, Android SDK, NDK at the `gradle.properties` version, `actions/cache` for `third_party/` keyed on `scripts/setup-deps.sh` and for the NDK, then `scripts/setup-deps.sh`, `./gradlew assembleDebug lint test` and `scripts/host-tests.sh`). Only add the file; nothing is pushed, so it never runs here. | claude-agent/haiku |
| [x] | T5 docs: fix `CLAUDE.md` (minSdk 29, junit and host tests now exist, `scripts/host-tests.sh`, the `ReceiverState` states, `x86_64`, NDK in `gradle.properties`), update README status and troubleshooting, make sure `docs/brand.md` has the muted-on-dark token, and add `docs/third-party.md` listing the pinned UxPlay, libplist and OpenSSL commits from `setup-deps.sh` with an upgrade procedure (bump the pin, rebuild, run host tests, run the human on-device checklist). | claude-agent/haiku |

Human on-device check (Phase 7): start an Android TV x86_64 emulator, install the debug APK and confirm the UI
renders (mirroring will not work on the emulator because of mDNS and NAT).

## Out of scope

- Any PIN, password, pairing code, device allow-list or connection-approval prompt (conflicts with plug and play).
- Pushing, tagging, release uploads, Play Store listing and signing-key management.
- An ALAC decoder or advertising `cn` codecs other than AAC.
- Showing two Macs at once (split screen), audio-only AirPlay as a separate product mode, and Chromecast or
  Miracast.
- HDR, 120 fps, and resolutions above 4K.
- Editing files under `third_party/` or forking UxPlay (upgrades go through `docs/third-party.md`).
- Instrumented or Compose UI tests on a device (no device in CI); JVM and host-C tests cover the logic.
- A full settings screen beyond the small sheet holding Start on boot, Lowest latency, Fit/Fill and Quit.

## Decisions log

| Date | Decision |
|---|---|
| 2026-12-12 | Work directly on `main`, one commit per phase after its checks pass, never push. Roster: haiku, sonnet and opus via `claude-agent/*`, with the coordinator on sonnet. |
| 2026-12-12 | Plug and play is a hard constraint: no PIN, pairing or approval prompt. The adb-only `SYSTEM_ALERT_WINDOW` grant is a defect, fixed in Phase 4 with a first-run prompt plus a fallback chain. |
| 2026-12-12 | Multi-Mac behaviour: the newest connection takes over the current one, and the UI shows the connected Mac's name (`cb_report_client` name). |
| 2026-12-12 | WifiLock policy: always on TVs; on phones and tablets only while mirroring or charging. No partial wake lock. Revisit if the human's standby check fails. |
| 2026-12-12 | Muted `#5E5E5E` on Ink is about 2.9:1 and fails AA. A new muted-on-dark token (start `#A8A8A8`, must be at least 4.5:1) is used for secondary text on Ink. |
| 2026-12-12 | The audio ring is extracted to `ring.c` with no behaviour change so it can be host-tested; drift compensation lands there in Phase 5. |
| 2026-12-12 | x86_64 and the NDK single source stay in Phase 7 as suggested; pull T4 forward if emulator UI work is wanted during Phase 3. |
| 2026-12-12 | HEVC (P5) and Fit/Fill (U11) are optional stretch items at the end of Phase 6. |
| 2026-12-12 | The repo has no `PRODUCT.md`; Phase 1 writes a minimal one through impeccable init, with answers inferred from `docs/brand.md` and README. |

| 2026-12-12 | Phase 1 done. T6: kept the `.gitignore` edit (graft entry removed) and committed the `.ignore` deletion (it only served graft); added `.trail/cache/` to `.gitignore`. `.idea` is left tracked as is (not untracked without the owner's say). Lint was already failing at baseline on a missing `POST_NOTIFICATIONS` permission, so the permission was declared now (the runtime request lands in Phase 4). The Phase 1 on-device check is pending: the owner has no TV access (Google TV). |
| 2026-12-12 | No TV access during execution: every "human on-device check" is recorded as pending and the phases are committed anyway, as the plan allows. |
| 2026-12-12 | Phase 2 done (on-device check pending). WifiLock: HIGH_PERF plus LOW_LATENCY locks (Context7: HIGH_PERF becomes LOW_LATENCY on API 34+, which only works with the screen on in the foreground, so a deep-standby guarantee is best effort on newer TVs); needs `WAKE_LOCK`. Network callback watches Wi-Fi and Ethernet only. UxPlay already takes over on a new connection (`nohold`); see `docs/decisions/multi-mac.md`, including the caveat that a Mac merely opening the AirPlay menu can end the session. Opus noted R8 later needs keep rules for `Native.Listener.onMirroring` and `onClient`. |
| 2026-12-12 | Phase 3 done. Deviations: U12 (strings) was folded into the UI rewrite instead of a separate haiku pass, since the same files were being restructured (`ui/ReceiverScreen.kt`, `ui/Components.kt`). Back during mirroring ends the session with a receiver restart (`ReceiverService.restart`), because UxPlay exposes no per-connection disconnect; the Mac sees the device vanish and reappear. `Session` now holds a single `Facts` state reduced by pure `reduce()`; the stalled check polls `Native.framesRendered()` every 500 ms. |
| 2026-12-12 | An arm64 emulator (AVD `nearpane_tv`, `tv_1080p` profile on the installed android-35 arm64 image) was created locally and used to check the real rendering and D-pad focus: idle TV layout and a phone-size layout look right and focus is clearly visible. Mirroring cannot be tested on it. Long names step down a type size so they never wrap mid-word on phones. |
| 2026-12-12 | Phase 4 done (on-device check pending). Overlay decision in `docs/decisions/overlay-fallback.md` overrides the plan's suggested chain: no activity launch at boot (BOOT_COMPLETED is not exempt from background-start limits) and no full-screen-intent notification (only fires on a locked or off screen, and Play restricts it). The chain is: overlay granted, then try anyway, then after 1.5 s a tap-to-open notification on phones and tablets only (Android TV drops them), and otherwise an idle-screen hint ("Open Nearpane before you mirror"). The proposed `hiddenMirroring` fact was skipped (YAGNI): the hint is shown whenever the overlay is off and unreachable or was skipped. The first-run card shows only if `canDrawOverlays` is false, the settings intent resolves (needs a `<queries>` entry) and the device is not low-RAM. Settings holds Start on boot, a "Come to front" row (after a skip) and Quit; the notification opens the app and has Stop. |
| 2026-12-12 | Phase 5 done (on-device check pending). A/V sync follows `docs/decisions/av-sync.md`: one CLOCK_MONOTONIC timeline from `ntp_time_remote` (`ntp_time_local` is always 0 in UxPlay), 100 ms target latency in smooth mode and 40 ms in lowest-latency mode, releaseOutputBufferAtTime with late-drop, IDR-wait recovery (UxPlay has no keyframe-request API), audio placed through AAudio timestamps, drift compensation in `ring.c` (host-simulated at plus or minus 1000 ppm for 30 minutes). Stats lines are compiled only into debug builds (`NEARPANE_STATS`). "Lowest latency" is a settings toggle (`Prefs.lowLatency`, `Native.setLowLatency`). |
| 2026-12-12 | Phase 6: the advertised mode follows the screen but is capped at 1080p, not 4K, until tested on a real TV. Reason (`docs/decisions/hevc.md`): without HEVC (feature bit 42) a Mac asking for more than 1080p can make UxPlay end the mirror. `DisplayMode.CAP_4K` exists for when that is verified. HEVC is a conditional go and is NOT implemented (the "HEVC implement" row stays open): a bad advertisement breaks every connection and no TV is available to validate. Fit/Fill video scaling was added to settings (default Fit). |
| 2026-12-12 | Phase 7 done. `x86_64` is built (OpenSSL included); the NDK version lives only in `gradle.properties`. R8 is on for release with keep rules for `Native`, `Native.Listener` and every Listener implementation (JNI upcalls); a local release build succeeded and nothing was uploaded. `.github/workflows/ci.yml` passes actionlint and has never run (nothing is pushed). Docs updated: `CLAUDE.md`, `README.md`, `docs/third-party.md`. |
| 2026-12-12 | All seven phases are committed on `main`. Not done: HEVC implementation (needs a TV), 4K advertising (needs a TV), and every "human on-device check" (no TV available). Nothing was pushed or released. |
| 2026-12-22 | Gap review after Phase 7, all on-device checks still pending. Fixed: a vanished Mac no longer sticks on "Reconnecting" (keep-alive watch, 5 s / 15 s), a static screen no longer counts as a stall, the session ends when the last connection closes, new `Stopped` and `AudioOnly` states, one shared receiver worker, audio output reopen, audio focus, failed or renamed announcements shown, 50-byte name limit, restart after an app update, charging-aware Wi-Fi lock, CI `setup-android@v4`. The Phase 6 check "a 4K stream arrives" does not apply while the 1080p cap is on: expect 1080p. |
