# Nearpane

Turn any Android phone, tablet, or TV (including Chromecast with Google TV) into a wireless display for a Mac. It shows up in
macOS Screen Mirroring and Displays → "+" as "Nearpane". No ads, no tracking, no network traffic
other than the receiver protocol. Works with AirPlay.

Status: discovery, extended desktop and audio (AAC) work. ALAC (lossless) is not supported.

## Build

```bash
scripts/setup-deps.sh        # once: fetches UxPlay + libplist, builds OpenSSL (needs the Android NDK)
./gradlew installDebug       # with the device connected over adb
```

Requires NDK 28.2 and CMake 3.22.1 from the Android SDK. minSdk is 29.

## How it works

- `app/src/main/cpp` — UxPlay's C protocol core plus two small files of ours: `dnssd_android.c`
  (builds the DNS-SD TXT records) and `native_bridge.c` (JNI, hardware H.264 decode via MediaCodec).
- `airplay/Receiver.kt` announces the services with Android's NsdManager.
- `MainActivity.kt` shows the idle screen and the video surface.

## License

GPL-3.0, inherited from [UxPlay](https://github.com/FDH2/UxPlay). See `LICENSE`.

## Setup on the device

The receiver runs as a foreground service and, with "Start on boot" on, starts after a reboot.
To let it bring the picture to the front when the Mac connects, grant the overlay permission once:

```bash
adb shell appops set com.sanyamarya.nearpane SYSTEM_ALERT_WINDOW allow
```
