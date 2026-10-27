#!/usr/bin/env bash
# Renders art/*.html into the launcher banner and icons (needs Google Chrome on macOS).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
RES="$ROOT/app/src/main/res"

shot() { # html out width height
  "$CHROME" --headless --disable-gpu --hide-scrollbars --default-background-color=00000000 \
    --window-size="$3,$4" --screenshot="$2" "file://$ROOT/art/$1" >/dev/null 2>&1
}

mkdir -p "$RES/drawable-xhdpi"
shot banner.html "$RES/drawable-xhdpi/banner.png" 640 360
# Chrome's minimum window is ~500px, so render the icon large and scale it down.
shot icon.html "$ROOT/art/icon-512.png" 512 512
for d in mdpi:48 hdpi:72 xhdpi:96 xxhdpi:144 xxxhdpi:192; do
  mkdir -p "$RES/mipmap-${d%%:*}"
  sips -z "${d##*:}" "${d##*:}" "$ROOT/art/icon-512.png" --out "$RES/mipmap-${d%%:*}/ic_launcher.png" >/dev/null
done
rm "$ROOT/art/icon-512.png"
