#!/usr/bin/env bash
# Fetches the native dependencies into app/src/main/cpp/third_party and builds
# a static libcrypto per ABI. Safe to re-run; finished steps are skipped.
set -euo pipefail

UXPLAY_COMMIT=28ed70a9876fe3f5864479f4e0d07abe4678383a
LIBPLIST_COMMIT=f41b1ea67045e0c09339974d83e389972d84f166
OPENSSL_TAG=openssl-3.5.9
API=29
ABIS=(arm64-v8a armeabi-v7a x86_64)

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$ROOT/app/src/main/cpp/third_party"
SDK="${ANDROID_HOME:-$(sed -n 's/^sdk.dir=//p' "$ROOT/local.properties")}"
NDK_VERSION="$(sed -n 's/^nearpane.ndkVersion=//p' "$ROOT/gradle.properties")"
NDK="${ANDROID_NDK_ROOT:-$SDK/ndk/$NDK_VERSION}"
mkdir -p "$DEST"

fetch() { # name url commit
  [ -d "$DEST/$1/.git" ] && return
  git init -q "$DEST/$1"
  git -C "$DEST/$1" fetch -q --depth 1 "$2" "$3"
  git -C "$DEST/$1" checkout -q FETCH_HEAD
}
fetch UxPlay https://github.com/FDH2/UxPlay.git "$UXPLAY_COMMIT"
fetch libplist https://github.com/libimobiledevice/libplist.git "$LIBPLIST_COMMIT"
[ -d "$DEST/openssl-src" ] || git clone -q --depth 1 --branch "$OPENSSL_TAG" https://github.com/openssl/openssl.git "$DEST/openssl-src"

export ANDROID_NDK_ROOT="$NDK"
export PATH="$NDK/toolchains/llvm/prebuilt/darwin-x86_64/bin:$NDK/toolchains/llvm/prebuilt/linux-x86_64/bin:$PATH"
for abi in "${ABIS[@]}"; do
  out="$DEST/openssl/$abi"
  [ -f "$out/lib/libcrypto.a" ] && continue
  case $abi in
    arm64-v8a) target=android-arm64 ;;
    armeabi-v7a) target=android-arm ;;
    x86_64) target=android-x86_64 ;;
  esac
  build="$DEST/openssl-build/$abi"
  rm -rf "$build" && mkdir -p "$build"
  (cd "$build" && "$DEST/openssl-src/Configure" "$target" -D__ANDROID_API__=$API \
      no-shared no-tests no-apps no-docs no-dso no-engine no-module no-legacy \
      --prefix="$out" >/dev/null &&
    make -s -j"$(sysctl -n hw.ncpu 2>/dev/null || nproc)" build_libs >/dev/null &&
    mkdir -p "$out/lib" && cp libcrypto.a "$out/lib/" &&
    cp -R "$DEST/openssl-src/include" "$out/" && cp -R include/openssl/* "$out/include/openssl/")
  echo "built libcrypto for $abi"
done
echo "native deps ready in $DEST"
