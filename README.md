# Nearpane

**Your Mac, on any Android screen.**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark.png">
  <img src="docs/images/hero-light.png" alt="Illustration: a landscape on a Mac laptop, and the same picture, larger, on a TV next to it.">
</picture>

Nearpane turns an Android TV, tablet or phone into a wireless display for your Mac. Open it once, then pick it in your
Mac's Screen Mirroring menu. There is nothing to install on the Mac.

- **Mirror or extend.** Show the same picture, or use the Android screen as a second display.
- **Picture and sound.** Up to 1080p, with sound kept in step.
- **No setup codes.** No PIN, pairing or account. Anyone on your Wi-Fi can connect, so use it on a network you trust.
- **Stays on your network.** No ads, no tracking and no cloud.
- **Free and open source.** GPL-3.0.

## What you see

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/screens-dark.png">
  <img src="docs/images/screens-light.png" alt="Nearpane waiting for a Mac. On a TV it shows the name Living Room TV and the steps to connect. On a phone it shows the same in portrait.">
</picture>

The name on the screen is the one to pick on your Mac. Change it with the **Name** button.

## Install

1. On the Android device, download the `.apk` file from the
   [latest release](https://github.com/ersanyamarya/nearpane/releases/latest).
2. Open it, and allow your browser or file manager to install unknown apps when Android asks.
3. On a TV without a browser, copy the file over with a USB stick or a file-sending app, then open it in a file manager.

You need Android 10 or newer. To update, install the newer APK over the old one.

## Connect

1. Open Nearpane on the Android device. It starts listening and shows its name.
2. On your Mac, open Control Center → Screen Mirroring and pick that name. System Settings → Displays → "+" works too.
3. Press Back on the Android device to end the session.

On first launch Nearpane asks for "Display over other apps". Allow it if you want your Mac to appear while another app is
open. If you skip it, open Nearpane before you mirror.

| Setting | What it does |
|---|---|
| Start on boot | Listens again after a restart. On by default. |
| Lowest latency | Shows the picture sooner, which can make it less smooth. |
| Video: Fit or Fill | Fit shows the whole picture. Fill covers the screen and crops the edges. |

To stop listening, use **Stop** in the notification or **Quit Nearpane** in Settings.

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/flow-dark.png">
  <img src="docs/images/flow-light.png" alt="Diagram: Nearpane announces its name to your Mac. Your Mac sends picture and sound to Nearpane, which decodes the video and the audio on the Android device and plays them on one clock on the screen and speakers.">
</picture>

Nearpane speaks AirPlay, the protocol behind Screen Mirroring, so your Mac treats it like any other wireless display.
Everything travels over your own network.

## Known limits

- The latest connection and audio changes in 1.0.0 have not been tested with a real Mac and Android device.
- Music-only AirPlay is not supported. Use Screen Mirroring and play the music on your Mac.
- No 4K or HEVC yet. The reasons are in [the HEVC decision](docs/decisions/hevc.md).
- One Mac at a time. A newly connected Mac takes over.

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

## Build it yourself

See [Building Nearpane](docs/building.md).

## License

GPL-3.0, inherited from [UxPlay](https://github.com/FDH2/UxPlay), which provides the AirPlay core. See `LICENSE`.

Nearpane is an independent project. It is not affiliated with, endorsed by or sponsored by Apple Inc. AirPlay, Mac and
macOS are trademarks of Apple Inc.
