# Bringing the video to the front without adb

## Decision
In `ReceiverService`, when `mirroring` turns true and `Session.visible` is false, do these in order:
1. **Overlay granted** (`Settings.canDrawOverlays(this)`): `startActivity(MainActivity, FLAG_ACTIVITY_NEW_TASK)`.
   This works on API 29-36 (`BAL_ALLOW_SAW_PERMISSION`) and needs no visible overlay window.
2. **Not granted: try anyway.** Make the same `startActivity` call. It may get through because of the 10 s
   grace period or a vendor exemption. A blocked start fails silently: no exception, just a logcat line.
3. **Check after 1.5 s.** If `Session.visible` is still false, set `Session.hiddenMirroring = true` (new
   fact). On a device without `FEATURE_LEANBACK`, also post a notification on a new IMPORTANCE_HIGH channel
   with `contentIntent` = MainActivity (`PendingIntent.FLAG_IMMUTABLE`). It reads "Mirroring from <Mac>" /
   "Open Nearpane to see it." Cancel it when mirroring ends or the activity starts. Skip this on TV: the TV
   system UI drops notifications from ordinary apps.
4. **Nothing else.** No full-screen intent, no activity launch at boot, no accessibility or companion
   tricks (reasons below). Audio keeps playing, so the user hears the Mac. When they open Nearpane, the
   video is already running.

In `MainActivity`, show a one-time **first-run card** (and a row in settings after that) only if both
`!Settings.canDrawOverlays(this)` and `overlayIntent().resolveActivity(packageManager) != null` hold.
`overlayIntent()` is `Intent(ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName"))`, falling
back to the same intent without the data URI if that one doesn't resolve. Re-check in `onResume`, because
the user comes back from Settings. If neither intent resolves, or `ActivityManager.isLowRamDevice()` is
true, show the idle hint (below) instead of the card. Remove the README's adb step once this ships.

## Why: the background activity start (BAL) rules, API 29-36
Since API 29, a start from a process with no visible window is blocked unless an exemption applies.
The exemptions as checked in AOSP `BackgroundActivityStartController` / `BackgroundLaunchProcessController`
(main branch, read 2026-12):
- **Visible window or activity in a foreground task** (`BAL_ALLOW_VISIBLE_WINDOW` / `_FOREGROUND`). This
  is why the start works while Nearpane is on screen.
- **SYSTEM_ALERT_WINDOW granted** (`BAL_ALLOW_SAW_PERMISSION`): only `hasSystemAlertWindowPermission` is
  checked, with no visible-overlay requirement for activity starts. API 35 made a visible overlay a
  requirement for starting a *foreground service* from the background, but that doesn't affect us: our
  service is started from the activity or from BOOT_COMPLETED.
- **Grace period**: 10 s (`ACTIVITY_BG_START_GRACE_PERIOD_MS`) after one of our activities started or
  finished, but only while app switching is allowed. Pressing Home calls `stopAppSwitches`, which cancels
  the grace period, so it almost never applies when the Mac connects later.
- **PendingIntent sent by the system** (a notification tap, a full-screen intent). The API 34 sender opt-in
  and API 35 creator opt-in (`ActivityOptions.setPendingIntent[Creator]BackgroundActivityStartMode`) only
  apply when an *app* sends the PendingIntent. A `startActivity` from our own service needs no opt-in.
- Bound by a foreground UID, companion-device app, system-bound services (accessibility and similar),
  `START_ACTIVITIES_FROM_BACKGROUND` (privileged apps only). None of these fit plug and play.
- **No exemption** for running a foreground service or for being in a BOOT_COMPLETED receiver. That is why
  launching MainActivity at boot (option c) is blocked whenever the overlay is not granted, and it isn't
  needed when it is. Rejected.

**Full-screen intent, rejected.** Even with the permission, it launches only when the screen is locked or
off. With the screen unlocked it shows a heads-up instead (AOSP FSI table). A TV in use is "unlocked". On
API 34+, Play auto-grants it only to calling and alarm apps, and every other app needs a Play Console
declaration plus a user toggle. On TV the notification is likely dropped. A phone with its screen off is
the only case it would help, and the step 3 notification covers that well enough.

## What Android TV / Google TV exposes
- AOSP TvSettings declares `SystemAlertActivity` for `android.settings.action.MANAGE_OVERLAY_PERMISSION`,
  both with and without a `package:` URI. It is listed under Apps > Special app access > Display over other
  apps, and it finishes immediately under a restricted profile. Google TV ships Google's build of
  TvSettings. Third-party guides (signage and kiosk vendors) show that toggle on Android TV and Google TV,
  and also say some older or vendor builds lack it (it doesn't exist in stock Android TV 8/9-era ROMs).
- **Go / low-RAM:** on Android Go devices `canDrawOverlays()` always returns false and the intent is
  auto-denied. Whether low-RAM Google TV devices (`ro.config.low_ram=true`) get the same treatment is
  **unverified**. That is why the card is hidden on `isLowRamDevice()`.
- `Settings.canDrawOverlays` is a plain AppOps check and behaves the same on TV.
- The TV launcher doesn't block a permitted start. Cast and CEC paths are system-privileged and not open to
  us. "Play Next" and watch-next channels only add launcher rows that the user selects; they don't start
  anything.
- AirScreen, AirReceiver and similar apps: how they come to the front on Google TV is **unknown**. There's
  no public documentation. They are commonly reported to ask for "Display over other apps", which fits
  this chain.

## What the user sees
- Card (first run, overlay off, settings resolve): **"Let Nearpane come to the front"** / "So your Mac
  appears even when you're in another app. Turn on Nearpane under Display over other apps." Buttons:
  "Open settings", "Not now". The card must not trap focus. Back and Home work normally.
- Idle hint (overlay off and unreachable, or "Not now"): **"Open Nearpane before you mirror."** /
  "This TV doesn't let apps jump in front on their own."
- While `hiddenMirroring` is true (mirroring with Nearpane in the background), the hint stays for the next
  idle screen. Opening the app shows the video at once.

## Manual check list (owner, on the Google TV, read-only except where marked)
```bash
adb shell getprop ro.build.version.sdk; adb shell getprop ro.config.low_ram
adb shell cmd package resolve-activity -a android.settings.action.MANAGE_OVERLAY_PERMISSION
adb shell cmd package resolve-activity -a android.settings.action.MANAGE_OVERLAY_PERMISSION -d package:com.sanyamarya.nearpane
adb shell appops get com.sanyamarya.nearpane SYSTEM_ALERT_WINDOW
# to reproduce the plug-and-play case (changes state): adb shell appops set com.sanyamarya.nearpane SYSTEM_ALERT_WINDOW default
adb logcat -s ActivityTaskManager | grep -iE "background activity|SYSTEM_ALERT_WINDOW"   # while the Mac connects
adb shell dumpsys window | grep -E "mCurrentFocus|mFocusedApp"
adb shell dumpsys notification --noredact | grep -A4 com.sanyamarya.nearpane
```
1. With the overlay off and another app open, connect the Mac. Expect "Background activity launch blocked"
   in logcat, and the idle hint later.
2. Open the card and toggle Display over other apps on. `appops` shows `allow`, and step 1 now brings the
   video to the front with "allowed because SYSTEM_ALERT_WINDOW permission is granted" in logcat.
3. Reboot with start-on-boot on, open another app, connect: same result as step 2.

## Open questions only the device can answer
- Does Google's TvSettings on this device resolve both intents, and does the Nearpane row appear?
- Is it low-RAM, and if so, can the overlay still be granted?
- Does the system UI post or drop our IMPORTANCE_HIGH notification? (This only decides whether step 3
  could be enabled on TV later.)
- Does any vendor layer block starts even with the overlay granted?

## Sources
- https://developer.android.com/guide/components/activities/background-starts
- https://android.googlesource.com/platform/frameworks/base/+/refs/heads/main/services/core/java/com/android/server/wm/BackgroundActivityStartController.java (and `BackgroundLaunchProcessController.java`, `ActivityTaskManagerService.java`)
- https://android.googlesource.com/platform/packages/apps/TvSettings/+/refs/heads/main/Settings/AndroidManifest.xml (and `device/apps/specialaccess/`)
- https://developer.android.com/about/versions/10/behavior-changes-all (SYSTEM_ALERT_WINDOW on Go devices)
- https://developer.android.com/about/versions/15/behavior-changes-15 (SAW holders starting foreground services)
- https://developer.android.com/reference/android/provider/Settings#ACTION_MANAGE_OVERLAY_PERMISSION ("a matching Activity may not exist")
- https://source.android.com/docs/core/permissions/fsi-limits and https://support.google.com/googleplay/android-developer/answer/13392821
- https://www.lookdigitalsignage.com/knowledge-base/permissions-settings-for-the-android-player , https://www.fully-kiosk.com/docs/en/faq/tv (vendor variance)
- https://igorsteblii.medium.com/android-tv-application-notifications-on-o-c6820ada2086 (TV drops ordinary app notifications)
