#!/usr/bin/env bash
set -euo pipefail

ANDROID_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ANDROID_DIR"

# Android Studio's standard SDK location on macOS, plus the Homebrew SDK path
# used by this project's verified build environment.
if [[ -z "${ANDROID_HOME:-}" && -z "${ANDROID_SDK_ROOT:-}" ]]; then
  for sdk in "$HOME/Library/Android/sdk" "/opt/homebrew/share/android-commandlinetools"; do
    if [[ -d "$sdk/platforms/android-36" && -d "$sdk/build-tools/35.0.0" ]]; then
      export ANDROID_HOME="$sdk"
      break
    fi
  done
fi

if ! command -v java >/dev/null 2>&1; then
  echo "Java 17 or newer is required. Install Android Studio or a JDK, then retry." >&2
  exit 1
fi

JAVA_VERSION="$(java -XshowSettings:properties -version 2>&1 | sed -n 's/^[[:space:]]*java.specification.version = //p')"
JAVA_MAJOR="${JAVA_VERSION%%.*}"
if [[ "$JAVA_MAJOR" == "1" ]]; then
  JAVA_MAJOR="${JAVA_VERSION#1.}"
  JAVA_MAJOR="${JAVA_MAJOR%%.*}"
fi
if [[ ! "$JAVA_MAJOR" =~ ^[0-9]+$ ]] || (( JAVA_MAJOR < 17 )); then
  echo "Java 17 or newer is required; found ${JAVA_VERSION:-unknown}." >&2
  exit 1
fi

./gradlew --no-daemon "$@" assembleDebug
printf '\nAPK created: %s\n' "$ANDROID_DIR/app/build/outputs/apk/debug/app-debug.apk"
