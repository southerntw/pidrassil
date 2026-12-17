#!/bin/sh
# Builds the Android app inside Docker, after running its tests. Output:
#   app/build/outputs/apk/release/pidrassil-<version>-release.apk
# Signed with your key when PIDRASSIL_KEYSTORE (a path) and PIDRASSIL_KEYSTORE_PASSWORD, PIDRASSIL_KEY_ALIAS and
# PIDRASSIL_KEY_PASSWORD are set, otherwise with a debug key kept in .cache/ (see README.md).
set -e
cd "$(dirname "$0")"
docker image inspect pidrassil-android-build >/dev/null 2>&1 || docker build -t pidrassil-android-build -f Dockerfile.build .
mkdir -p .cache/home
# a newer commit makes a higher version code, so the APK installs over the one before
VERSION_CODE=$(git rev-list --count HEAD)
set -- -e VERSION_CODE="$VERSION_CODE"
if [ -n "$PIDRASSIL_KEYSTORE" ]; then
  set -- "$@" -v "$(realpath "$PIDRASSIL_KEYSTORE")":/keystore.jks:ro -e PIDRASSIL_KEYSTORE=/keystore.jks \
    -e PIDRASSIL_KEYSTORE_PASSWORD -e PIDRASSIL_KEY_ALIAS -e PIDRASSIL_KEY_PASSWORD
fi
# the whole repository goes in: the app reads ../package.json and the setup screen from ../desktop/dist
docker run --rm --user "$(id -u):$(id -g)" -v "$(cd .. && pwd)":/src -w /src/android \
  -e HOME=/src/android/.cache/home -e GRADLE_USER_HOME=/src/android/.cache/gradle "$@" \
  pidrassil-android-build gradle --no-daemon --console=plain test assembleRelease
ls -lh app/build/outputs/apk/release/*.apk
