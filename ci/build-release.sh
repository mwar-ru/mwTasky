#!/usr/bin/env bash
set -euo pipefail
umask 077
work=$(mktemp -d "${RUNNER_TEMP:-/tmp}/mwTasky-build.XXXXXX")
trap 'rm -rf -- "$work"' EXIT
export ANDROID_KEYSTORE_PATH="$work/signing.p12"
printf '%s' "$ANDROID_KEYSTORE_BASE64" | base64 --decode > "$ANDROID_KEYSTORE_PATH"
unset ANDROID_KEYSTORE_BASE64
# Avoid keeping signing values in a daemon or configuration cache.
gradle_args=(--no-daemon --no-configuration-cache :app:testReleaseUnitTest :app:lintRelease :app:assembleRelease)
if [[ -f gradlew ]]; then
  bash ./gradlew "${gradle_args[@]}"
else
  gradle "${gradle_args[@]}"
fi
mapfile -d '' apks < <(find app/build/outputs/apk/release -type f -name '*.apk' -print0)
if [[ ${#apks[@]} -ne 1 ]]; then
  echo '::error::Expected exactly one universal release APK.'
  exit 1
fi
mkdir -p dist
cp -- "${apks[0]}" dist/mwTaskyAndroid.apk
build_tools="${ANDROID_HOME:?}/build-tools/35.0.0"
"$build_tools/apksigner" verify --print-certs dist/mwTaskyAndroid.apk > "$work/apk-certificate.txt"
expected=$(keytool -exportcert -storetype PKCS12 -keystore "$ANDROID_KEYSTORE_PATH" \
  -storepass:env ANDROID_KEYSTORE_PASSWORD -alias "$ANDROID_KEY_ALIAS" | sha256sum | cut -d ' ' -f1)
actual=$(awk -F ': ' '/Signer #1 certificate SHA-256 digest:/ {print tolower($2)}' "$work/apk-certificate.txt")
if [[ -z "$actual" || "$actual" != "$expected" ]]; then
  echo '::error::APK signing certificate differs from configured release key.'
  exit 1
fi
"$build_tools/aapt" dump badging dist/mwTaskyAndroid.apk > "$work/apk-info.txt"
export CERT_SHA256="$actual"
python3 ci/create-update-manifest.py "$work/apk-info.txt"
(cd dist && sha256sum mwTaskyAndroid.apk update.json > SHA256SUMS.txt)
echo 'Signed universal APK verified.' >> "$GITHUB_STEP_SUMMARY"
