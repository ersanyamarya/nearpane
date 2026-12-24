#!/usr/bin/env bash
# Create, back up and restore the Android release signing key of this project.
# Holds no secrets itself, so it is safe to commit. Run "signing.sh help" for usage.
set -euo pipefail
umask 077

BACKUP_NAME=signing-backup
PROJECT=
MODULE=
NAME="" EMAIL="" ORG="" CITY="" STATE="" COUNTRY=""
ALIAS=release
KEY_DIR=
FORCE=0
WORK=

usage() {
  cat <<'EOF'
Create, back up and restore the Android release signing key of this project.

Usage: scripts/signing.sh <command> [options]

Commands:
  check            Show the project type and signing files, and test that the key opens
  create           Make a new key with a random password, then back it up. Asks for the
                   details, or takes the create options below
  backup           Copy the key and its passwords to signing-backup/, plus a dated zip
  restore [zip]    Put both files back from a zip (default: the newest in signing-backup/)
  help             Show this help

Options:
  --project DIR    Project folder (default: the parent of this script's folder)
  --module DIR     App module, relative to the Android folder, when there are several
  --key-dir DIR    Folder for the key (create: default ~/keys; restore: default the
                   original location)
  --force          create, restore: replace existing files. The old ones are kept in
                   signing-backup/replaced-<date>/

Create options (everything here is public in every APK, and permanent):
  --name NAME      Your name or company (required)
  --email EMAIL    --org ORG    --city CITY    --state STATE    --country XX
  --alias ALIAS    Name of the key inside the file (default: release)

Do not replace the key of an app you have already published: updates signed with another
key will not install over it.

Works with native Android apps and Flutter apps (their android/ folder).

The zip has NO password. Anyone who has it can sign apps as you. Keep a copy off this
computer, in a password manager or on a USB stick, and never commit or email it.
EOF
}

die() { printf 'Error: %s\n' "$*" >&2; exit 1; }
warn() { printf 'Warning: %s\n' "$*" >&2; }
cleanup() { if [ -n "$WORK" ]; then rm -rf "$WORK"; fi; }
trap cleanup EXIT

# Value of a key in a Java .properties file.
prop() {
  awk -v key="$2" '
    { sub(/\r$/, ""); line = $0; sub(/^[ \t]+/, "", line) }
    line ~ /^[#!]/ { next }
    match(line, /[ \t]*[=:][ \t]*/) && substr(line, 1, RSTART - 1) == key { value = substr(line, RSTART + RLENGTH) }
    END { print value }' "$1" | sed 's/\\\(.\)/\1/g'
}

sha() { if command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1"; else sha256sum "$1"; fi | cut -d' ' -f1; }

# Finds the project type, app module, properties file and where Gradle looks for the key.
detect() {
  [ -n "$PROJECT" ] || PROJECT="$(dirname "${BASH_SOURCE[0]}")/.."
  PROJECT="$(cd "$PROJECT" 2>/dev/null && pwd -P)" || die "project folder not found"
  BACKUP_DIR="$PROJECT/$BACKUP_NAME"

  if [ -f "$PROJECT/pubspec.yaml" ] && grep -Eq '^[[:space:]]*sdk:[[:space:]]*flutter' "$PROJECT/pubspec.yaml"; then
    [ -d "$PROJECT/android" ] || die "this Flutter project has no android/ folder"
    KIND=Flutter; ANDROID="$PROJECT/android"; PROPS_NAME=key.properties
  elif [ -f "$PROJECT/settings.gradle" ] || [ -f "$PROJECT/settings.gradle.kts" ]; then
    KIND="native Android"; ANDROID="$PROJECT"; PROPS_NAME=keystore.properties
  else
    die "no Flutter or native Android project in $PROJECT (use --project DIR)"
  fi

  local found
  if [ -n "$MODULE" ]; then
    found="$(find "$ANDROID/$MODULE" -maxdepth 1 \( -name build.gradle -o -name build.gradle.kts \) 2>/dev/null || true)"
    [ -n "$found" ] || die "no build.gradle in module $MODULE"
  else
    found="$(find "$ANDROID" -maxdepth 4 \( -name node_modules -o -name build -o -name '.*' \) -prune -o \
      \( -name build.gradle -o -name build.gradle.kts \) -exec grep -lE '^[[:space:]]*applicationId([[:space:]]|=)' {} + 2>/dev/null || true)"
    [ -n "$found" ] || die "no app module (a build.gradle with applicationId) in $ANDROID"
    if [ "$(printf '%s\n' "$found" | wc -l)" -gt 1 ]; then
      printf '%s\n' "$found" >&2
      die "several app modules; choose one with --module DIR"
    fi
  fi
  GRADLE="$found"
  MODULE_DIR="$(dirname "$GRADLE")"

  # The build file names the properties file; fall back to the usual name for the project type.
  local named
  named="$(grep -vE '^[[:space:]]*//' "$GRADLE" | grep -oE "[\"'][^\"']+\.properties[\"']" | tr -d "\"'" |
    grep -vE '(^|/)(local|gradle|version)\.properties$' | sort -u || true)"
  if [ -n "$named" ]; then
    [ "$(printf '%s\n' "$named" | wc -l)" -eq 1 ] || die "$GRADLE reads several .properties files: $(printf '%s' "$named" | tr '\n' ' ')"
    PROPS_NAME="$named"
    WIRED=1
  else
    WIRED=0
  fi
  PROPS="$ANDROID/$PROPS_NAME"
  if [ ! -f "$PROPS" ] && [ -f "$MODULE_DIR/$PROPS_NAME" ]; then PROPS="$MODULE_DIR/$PROPS_NAME"; fi
}

# Full path for a storeFile value: file() is relative to the module, rootProject.file() to the Android folder.
key_path() {
  local first="$MODULE_DIR" second="$ANDROID"
  case "$1" in /*) printf '%s\n' "$1"; return ;; esac
  if grep -Eq 'storeFile.*rootProject' "$GRADLE"; then first="$ANDROID"; second="$MODULE_DIR"; fi
  if [ ! -f "$first/$1" ] && [ -f "$second/$1" ]; then first="$second"; fi
  printf '%s\n' "$first/$1"
}

find_keytool() {
  local k
  for k in "${JAVA_HOME:-/nonexistent}/bin/keytool" "$(command -v keytool || true)" \
    "/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin/keytool" \
    "$HOME/android-studio/jbr/bin/keytool" /opt/android-studio/jbr/bin/keytool; do
    # macOS ships a keytool stub that fails without Java, so run it once.
    if [ -x "$k" ] && "$k" -help >/dev/null 2>&1; then printf '%s\n' "$k"; return; fi
  done
}

# Tests that the passwords and alias in properties file $1 open key $2. Sets FINGERPRINT.
# Passwords go through the environment, so they never show in the process list.
verify_key() {
  local tool alias out p
  FINGERPRINT=unknown
  for p in storeFile storePassword keyAlias keyPassword; do
    [ -n "$(prop "$1" "$p")" ] || { printf 'Error: %s has no %s\n' "$(basename "$1")" "$p" >&2; return 1; }
  done
  tool="$(find_keytool)"
  if [ -z "$tool" ]; then warn "keytool not found, so the key and passwords were not tested"; return 0; fi
  alias="$(prop "$1" keyAlias)"
  SIGNING_SP="$(prop "$1" storePassword)"; SIGNING_KP="$(prop "$1" keyPassword)"
  export SIGNING_SP SIGNING_KP
  if ! out="$("$tool" -J-Duser.language=en -list -v -keystore "$2" -alias "$alias" -storepass:env SIGNING_SP 2>/dev/null)"; then
    unset SIGNING_SP SIGNING_KP
    printf 'Error: the store password or alias does not open %s\n' "$2" >&2; return 1
  fi
  if ! "$tool" -certreq -keystore "$2" -alias "$alias" -storepass:env SIGNING_SP -keypass:env SIGNING_KP >/dev/null 2>&1; then
    unset SIGNING_SP SIGNING_KP
    printf 'Error: the key password does not open alias %s\n' "$alias" >&2; return 1
  fi
  unset SIGNING_SP SIGNING_KP
  FINGERPRINT="$(printf '%s\n' "$out" | awk '/SHA256:/ { print $2; exit }')"
}

in_git() { git -C "$PROJECT" rev-parse --is-inside-work-tree >/dev/null 2>&1; }

# Fails when git could commit path $1. Paths outside the repository are fine.
ignored() {
  in_git || return 0
  local top dir
  top="$(cd "$(git -C "$PROJECT" rev-parse --show-toplevel)" && pwd -P)"
  dir="$(dirname "$1")"
  if [ -d "$dir" ]; then dir="$(cd "$dir" && pwd -P)"; fi
  case "$dir/" in "$top"/*) git -C "$PROJECT" check-ignore -q "$dir/$(basename "$1")" ;; *) return 0 ;; esac
}

require_ignored() {
  ignored "$1" || die "git does not ignore $1. Add it to .gitignore first (and 'git rm --cached' it if it is tracked)."
}

newest_zip() {
  local f newest=
  for f in "$BACKUP_DIR"/*.zip; do
    if [ -f "$f" ] && { [ -z "$newest" ] || [ "$f" -nt "$newest" ]; }; then newest="$f"; fi
  done
  printf '%s\n' "$newest"
}

# Unpacks zip $1 into $WORK/zip. Sets Z_PROPS and Z_KEY.
open_zip() {
  local n
  rm -rf "$WORK/zip"; mkdir "$WORK/zip"
  unzip -qq -j -o "$1" -d "$WORK/zip" </dev/null || die "cannot read $1"
  n="$(find "$WORK/zip" -name '*.properties' | wc -l)"
  [ "$n" -eq 1 ] || die "$1 should hold exactly one .properties file"
  Z_PROPS="$(find "$WORK/zip" -name '*.properties')"
  Z_KEY="$WORK/zip/$(basename "$(prop "$Z_PROPS" storeFile)")"
  [ -f "$Z_KEY" ] || die "$1 does not hold the key named in $(basename "$Z_PROPS")"
}

# Copies the given files to signing-backup/replaced-<date>/ before they are replaced.
keep_old() {
  local f old
  old="$BACKUP_DIR/replaced-$(date +%Y%m%d-%H%M%S)"
  require_ignored "$BACKUP_DIR/x"
  mkdir -p "$old"; chmod 700 "$BACKUP_DIR"
  for f in "$@"; do if [ -f "$f" ]; then cp "$f" "$old/"; fi; done
  printf 'Old files kept in %s\n' "$old"
}

# Appends TYPE=value to the certificate name $DN, escaping what X.500 names reserve.
add_dn() {
  if [ -n "$2" ]; then DN="$DN${DN:+, }$1=$(printf '%s' "$2" | sed 's/[\\,+"<>;=]/\\&/g')"; fi
}

ask() {
  local answer
  read -r -p "$1: " answer || die "cancelled"
  printf '%s\n' "$answer"
}

cmd_create() {
  local tool dir key old_key="" pw out
  detect
  tool="$(find_keytool)"
  [ -n "$tool" ] || die "keytool not found; install a JDK or Android Studio, or set JAVA_HOME"
  dir="${KEY_DIR:-$HOME/keys}"
  case "$dir" in /*) ;; *) dir="$PWD/$dir" ;; esac
  key="$dir/$(basename "$PROJECT")-release.jks"
  if [ -f "$PROPS" ]; then old_key="$(key_path "$(prop "$PROPS" storeFile)")"; fi
  if [ -f "$PROPS" ] || [ -f "$key" ]; then
    [ "$FORCE" -eq 1 ] || die "this project already has a signing key. If the app was never published, use --force to replace it; the old files are kept."
  fi
  require_ignored "$BACKUP_DIR/x"
  require_ignored "$PROPS"
  require_ignored "$key"

  if [ -z "$NAME" ]; then
    [ -t 0 ] || die "--name is required"
    printf 'These details are public in every APK and cannot be changed later. Only the name is required.\n'
    NAME="$(ask 'Your name or company')"; EMAIL="$(ask 'Email')"; CITY="$(ask 'City')"
    STATE="$(ask 'State or province')"; COUNTRY="$(ask 'Two-letter country code')"
  fi
  [ -n "$NAME" ] || die "a name is required"
  COUNTRY="$(printf '%s' "$COUNTRY" | tr '[:lower:]' '[:upper:]')"
  case "$COUNTRY" in ''|[A-Z][A-Z]) ;; *) die "the country must be a two-letter code, such as DE" ;; esac
  case "$EMAIL" in ''|?*@?*.?*) ;; *) die "that is not an email address: $EMAIL" ;; esac
  DN=
  add_dn EMAILADDRESS "$EMAIL"; add_dn CN "$NAME"; add_dn O "$ORG"
  add_dn L "$CITY"; add_dn ST "$STATE"; add_dn C "$COUNTRY"

  pw="$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')"
  [ "${#pw}" -eq 48 ] || die "could not make a random password"
  if ! out="$(SIGNING_PW="$pw" "$tool" -J-Duser.language=en -genkeypair -keystore "$WORK/new.jks" -storetype PKCS12 \
    -alias "$ALIAS" -keyalg RSA -keysize 4096 -sigalg SHA256withRSA -validity 10000 -dname "$DN" \
    -storepass:env SIGNING_PW -keypass:env SIGNING_PW 2>&1)"; then die "keytool failed: $out"; fi
  printf 'storeFile=%s\nstorePassword=%s\nkeyAlias=%s\nkeyPassword=%s\n' \
    "$(printf '%s' "$key" | sed 's/\\/\\\\/g')" "$pw" "$ALIAS" "$pw" > "$WORK/new.properties"
  verify_key "$WORK/new.properties" "$WORK/new.jks" || die "the new key does not work, so nothing was changed"

  if [ -f "$PROPS" ] || [ -f "$key" ]; then keep_old "$PROPS" "$old_key" "$key"; fi
  mkdir -p "$dir"
  cp "$WORK/new.jks" "$key"
  cp "$WORK/new.properties" "$PROPS"
  chmod 600 "$key" "$PROPS"
  printf 'Created %s\n  Owner: %s\n  Certificate: SHA-256 %s\n' "$key" "$DN" "$FINGERPRINT"
  if [ "$WIRED" -eq 0 ]; then warn "$GRADLE does not read $PROPS_NAME yet, so release builds will not use this key"; fi
  cmd_backup
}

# The passwords file without the key's folder, which differs between computers after a restore.
without_folder() { grep -vE '^[[:space:]]*storeFile[[:space:]]*[=:]' "$1" || true; }

cmd_check() {
  local bad=0 key zip
  detect
  printf 'Project:     %s (%s)\n' "$PROJECT" "$KIND"
  printf 'App module:  %s\n' "$MODULE_DIR"
  if [ "$WIRED" -eq 0 ]; then warn "$GRADLE names no .properties file; assuming $PROPS_NAME"; fi
  if ! ignored "$BACKUP_DIR/x"; then warn "git does not ignore /$BACKUP_NAME/"; bad=1; fi
  if ! ignored "$PROPS"; then warn "git does not ignore $PROPS"; bad=1; fi
  if [ ! -f "$PROPS" ]; then
    printf 'Passwords:   missing (%s)\n' "$PROPS"
    exit 1
  fi
  printf 'Passwords:   %s\n' "$PROPS"
  key="$(key_path "$(prop "$PROPS" storeFile)")"
  if [ ! -f "$key" ]; then printf 'Key:         missing (%s)\n' "$key"; exit 1; fi
  printf 'Key:         %s\n' "$key"
  if ! ignored "$key"; then warn "git does not ignore $key"; bad=1; fi
  if verify_key "$PROPS" "$key"; then
    printf 'Certificate: SHA-256 %s\n' "$FINGERPRINT"
  else
    bad=1
  fi
  zip="$(newest_zip)"
  if [ -z "$zip" ]; then
    printf 'Backup:      none yet\n'
  else
    open_zip "$zip"
    if cmp -s "$Z_KEY" "$key" && [ "$(without_folder "$Z_PROPS")" = "$(without_folder "$PROPS")" ]; then
      printf 'Backup:      %s (up to date)\n' "$zip"
    else
      printf 'Backup:      %s (differs from the current files)\n' "$zip"; bad=1
    fi
  fi
  return "$bad"
}

cmd_backup() {
  local key zip name
  detect
  [ -f "$PROPS" ] || die "$PROPS not found, so there is nothing to back up"
  key="$(key_path "$(prop "$PROPS" storeFile)")"
  [ -f "$key" ] || die "signing key not found: $key"
  require_ignored "$BACKUP_DIR/x"
  require_ignored "$PROPS"
  require_ignored "$key"
  verify_key "$PROPS" "$key" || die "not backing up a key that does not work"

  name="$(basename "$PROJECT")-signing-$(date +%Y%m%d-%H%M%S).zip"
  zip="$BACKUP_DIR/$name"
  [ ! -e "$zip" ] || die "$zip already exists"
  mkdir -p "$BACKUP_DIR"; chmod 700 "$BACKUP_DIR"
  mkdir "$WORK/in"
  cp "$key" "$PROPS" "$WORK/in/"
  {
    printf 'project: %s (%s)\ncreated: %s\n' "$(basename "$PROJECT")" "$KIND" "$(date '+%Y-%m-%d %H:%M:%S %z')"
    printf 'certificate SHA-256: %s\n' "$FINGERPRINT"
    printf '%s sha256: %s\n' "$(basename "$key")" "$(sha "$key")"
    printf 'restore: scripts/signing.sh restore <this zip>\n'
  } > "$WORK/in/README.txt"
  (cd "$WORK/in" && zip -q -X "$WORK/out.zip" ./*)
  open_zip "$WORK/out.zip"
  if ! cmp -s "$Z_KEY" "$key" || ! cmp -s "$Z_PROPS" "$PROPS"; then die "the zip does not match the originals"; fi

  cp "$key" "$PROPS" "$BACKUP_DIR/"
  cp "$WORK/out.zip" "$zip"
  chmod 600 "$zip" "$BACKUP_DIR/$(basename "$key")" "$BACKUP_DIR/$(basename "$PROPS")"
  printf 'Backed up to %s\n' "$zip"
  printf 'Now copy that zip off this computer. It has no password, so keep it private.\n'
}

cmd_restore() {
  local zip="$1" store new_store key changed=0
  detect
  if [ -z "$zip" ]; then zip="$(newest_zip)"; fi
  [ -n "$zip" ] || die "no zip in $BACKUP_DIR; pass one: signing.sh restore <zip>"
  [ -f "$zip" ] || die "$zip not found"
  open_zip "$zip"
  verify_key "$Z_PROPS" "$Z_KEY" || die "the backup does not work, so nothing was restored"

  store="$(prop "$Z_PROPS" storeFile)"; new_store="$store"
  if [ -n "$KEY_DIR" ]; then
    mkdir -p "$KEY_DIR"
    new_store="$(cd "$KEY_DIR" && pwd -P)/$(basename "$store")"
  else
    case "$store" in
      # An absolute path from another computer or user: use ~/keys instead.
      /*) if [ ! -w "$(dirname "$store")" ]; then new_store="$HOME/keys/$(basename "$store")"; fi ;;
    esac
  fi
  key="$(key_path "$new_store")"
  if [ "$new_store" != "$store" ]; then
    NEW_STORE="$(printf '%s' "$new_store" | sed 's/\\/\\\\/g')" awk '
      /^[ \t]*storeFile[ \t]*[=:]/ { print "storeFile=" ENVIRON["NEW_STORE"]; next } { print }' \
      "$Z_PROPS" > "$WORK/props"
  else
    cp "$Z_PROPS" "$WORK/props"
  fi
  require_ignored "$PROPS"
  require_ignored "$key"

  # Look at both files before touching either.
  if [ -f "$key" ] && ! cmp -s "$Z_KEY" "$key"; then changed=1; printf 'Differs: %s\n' "$key" >&2; fi
  if [ -f "$PROPS" ] && ! cmp -s "$WORK/props" "$PROPS"; then changed=1; printf 'Differs: %s\n' "$PROPS" >&2; fi
  if [ "$changed" -eq 1 ]; then
    [ "$FORCE" -eq 1 ] || die "nothing was restored. Use --force to replace the files above; the old ones are kept."
    keep_old "$key" "$PROPS"
  fi
  mkdir -p "$(dirname "$key")"
  if ! cmp -s "$Z_KEY" "$key"; then cp "$Z_KEY" "$key"; fi
  if ! cmp -s "$WORK/props" "$PROPS"; then cp "$WORK/props" "$PROPS"; fi
  chmod 600 "$key" "$PROPS"
  verify_key "$PROPS" "$key" || die "the restored files do not work"
  printf 'Restored from %s\n  %s\n  %s\n' "$zip" "$key" "$PROPS"
  printf 'Certificate: SHA-256 %s\n' "$FINGERPRINT"
}

COMMAND="${1:-help}"
[ $# -eq 0 ] || shift
ZIP=
while [ $# -gt 0 ]; do
  case "$1" in
    --project|--module|--key-dir|--name|--email|--org|--city|--state|--country|--alias)
      [ $# -ge 2 ] || die "$1 needs a value"
      case "$1" in
        --project) PROJECT="$2" ;; --module) MODULE="$2" ;; --key-dir) KEY_DIR="$2" ;;
        --name) NAME="$2" ;; --email) EMAIL="$2" ;; --org) ORG="$2" ;; --city) CITY="$2" ;;
        --state) STATE="$2" ;; --country) COUNTRY="$2" ;; --alias) ALIAS="$2" ;;
      esac
      shift 2 ;;
    --force) FORCE=1; shift ;;
    -h|--help) usage; exit 0 ;;
    -*) die "unknown option $1 (see: signing.sh help)" ;;
    *) [ "$COMMAND" = restore ] && [ -z "$ZIP" ] || die "unexpected argument $1 (see: signing.sh help)"
       ZIP="$1"; shift ;;
  esac
done

case "$COMMAND" in
  help|-h|--help) usage; exit 0 ;;
  check|create|backup|restore) ;;
  *) die "unknown command $COMMAND (see: signing.sh help)" ;;
esac
for t in zip unzip; do command -v "$t" >/dev/null 2>&1 || die "$t is not installed"; done
WORK="$(mktemp -d)"
case "$COMMAND" in
  check) cmd_check ;;
  create) cmd_create ;;
  backup) cmd_backup ;;
  restore) cmd_restore "$ZIP" ;;
esac
