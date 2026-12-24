# Nearpane

Turn any Android phone, tablet, or TV (including Chromecast with Google TV) into a wireless display for a Mac. It shows up in
macOS Screen Mirroring and Displays → "+" as "Nearpane". No ads, no tracking, no network traffic
other than the receiver protocol. Works with AirPlay.

Status: discovery, extended desktop, and AAC audio work, with video and audio kept in sync on one clock. The receiver
advertises up to 1080p (H.264). 4K and HEVC need an on-device check first (see `docs/decisions/hevc.md`). ALAC
(lossless) is not supported. A Fit/Fill video option and a "Lowest latency" mode are in Settings.

## Install

1. On the Android device, download the `.apk` file from the
   [latest release](https://github.com/ersanyamarya/nearpane/releases/latest).
2. Open it, and allow your browser or file manager to install unknown apps when Android asks.
3. On a TV without a browser, copy the file over with a USB stick or a file-sending app, then open it in a file manager.

Needs Android 10 or newer. To update, install the newer APK over the old one.

## Build

```bash
scripts/setup-deps.sh        # once: fetches UxPlay + libplist, builds OpenSSL (needs the Android NDK)
./gradlew installDebug       # with the device connected over adb
```

Requires the NDK version in `gradle.properties` (`nearpane.ndkVersion`) and CMake 3.22.1 from the Android SDK. minSdk is 29.

Checks: `./gradlew assembleDebug lint test && scripts/host-tests.sh`. Release builds use R8; the JNI keep rules are in
`app/proguard-rules.pro`. A release build needs `keystore.properties` (never committed); debug builds do not.

## How it works

- `app/src/main/cpp` — UxPlay's C protocol core plus two small files of ours: `dnssd_android.c`
  (builds the DNS-SD TXT records) and `native_bridge.c` (JNI, hardware H.264 decode via MediaCodec).
- `airplay/Receiver.kt` announces the services with Android's NsdManager.
- `MainActivity.kt` shows the idle screen and the video surface.

## License

GPL-3.0, inherited from [UxPlay](https://github.com/FDH2/UxPlay). See `LICENSE`.

Nearpane is an independent project. It is not affiliated with, endorsed by or sponsored by Apple Inc. AirPlay, Mac and
macOS are trademarks of Apple Inc.

## Connect

1. Install Nearpane on the Android TV, phone or tablet and open it once. It starts listening and shows its name.
2. On your Mac, open Control Center → Screen Mirroring and pick that name (or System Settings → Displays → "+").
3. The picture and sound appear on the Android screen. Press Back on the Android device to end the session.

On first launch Nearpane asks, once, for "Display over other apps". It is optional: it lets the video come to the
front when your Mac connects while another app is open. If you skip it, or your device has no screen for it, just open
Nearpane before you mirror. With "Start on boot" on (the default), the receiver is already listening after a restart.
Stop and Quit live in the notification and in Settings.

## Troubleshooting

- **Nearpane is not in the Mac's list:** the Mac and the Android device must be on the same Wi-Fi network. Guest
  networks often isolate devices from each other; use the main network or a wired connection.
- **It disappears after a while on a TV:** some TVs cut the network in deep standby. Keep the TV on or in a light
  standby; Nearpane holds a Wi-Fi lock to help.
- **The screen says "Join the same Wi-Fi as your Mac":** the device has no Wi-Fi or Ethernet address yet.
- **Nothing shows when the Mac connects, but you hear it:** open Nearpane; the video is already running. Allow
  "Display over other apps" in Settings to avoid this where the device supports it.
- **It says "Reconnecting…":** the Mac went quiet (asleep, or off the Wi-Fi). After 15 seconds Nearpane ends the
  session and is ready for a new one.
- **Logs:** `adb logcat -s Nearpane`.

