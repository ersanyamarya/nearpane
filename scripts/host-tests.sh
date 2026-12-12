#!/usr/bin/env bash
# Compiles and runs the host C tests in scripts/host-tests/*_test.c with the system compiler
# (no Android headers). Tests that need third_party/ are skipped when it has not been fetched.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CPP="$ROOT/app/src/main/cpp"
UX="$CPP/third_party/UxPlay/lib"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT

CFLAGS=(-std=c17 -Wall -Werror -Wno-unused-function -g -fsanitize=address,undefined -fno-sanitize-recover=all -I "$CPP")
failed=0
for t in "$ROOT"/scripts/host-tests/*_test.c; do
  name="$(basename "$t" .c)"
  if grep -q 'THIRD_PARTY' "$t" && [ ! -d "$UX" ]; then
    echo "skip  $name (run scripts/setup-deps.sh first)"
    continue
  fi
  inc=(-I "$UX" -I "$UX/llhttp" -I "$UX/playfair" -I "$CPP/third_party/libplist/include")
  if cc "${CFLAGS[@]}" "${inc[@]}" -DCPP_DIR="\"$CPP\"" "$t" -lm -o "$OUT/$name" 2>"$OUT/$name.log"; then
    if "$OUT/$name"; then echo "pass  $name"; else echo "FAIL  $name"; failed=1; fi
  else
    echo "FAIL  $name (compile)"; cat "$OUT/$name.log"; failed=1
  fi
done
exit $failed
