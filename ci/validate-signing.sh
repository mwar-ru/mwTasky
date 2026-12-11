#!/usr/bin/env bash
set -euo pipefail
umask 077
for name in ANDROID_KEYSTORE_BASE64 ANDROID_KEYSTORE_PASSWORD ANDROID_KEY_ALIAS ANDROID_KEY_PASSWORD; do
  if [[ -z "${!name:-}" ]]; then
    echo "::error::Missing secret $name"
    exit 1
  fi
done
# This project's PKCS12 keystore uses a single password.
if [[ "$ANDROID_KEYSTORE_PASSWORD" != "$ANDROID_KEY_PASSWORD" ]]; then
  echo '::error::The PKCS12 store and key passwords must match for this project.'
  exit 1
fi
if [[ "$ANDROID_KEY_ALIAS" != 'mwtaskyandroid' ]]; then
  echo '::error::Unexpected signing alias.'
  exit 1
fi
work=$(mktemp -d "${RUNNER_TEMP:-/tmp}/mwTasky-signing.XXXXXX")
trap 'rm -rf -- "$work"' EXIT
printf '%s' "$ANDROID_KEYSTORE_BASE64" | base64 --decode > "$work/signing.p12"
keytool -list -storetype PKCS12 -keystore "$work/signing.p12" \
  -storepass:env ANDROID_KEYSTORE_PASSWORD -alias "$ANDROID_KEY_ALIAS" > /dev/null
# A CSR verifies access to the actual private key, not just its certificate.
keytool -certreq -storetype PKCS12 -keystore "$work/signing.p12" \
  -storepass:env ANDROID_KEYSTORE_PASSWORD -keypass:env ANDROID_KEY_PASSWORD \
  -alias "$ANDROID_KEY_ALIAS" -file "$work/check.csr" > /dev/null
if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
  fingerprint=$(keytool -exportcert -storetype PKCS12 -keystore "$work/signing.p12" \
    -storepass:env ANDROID_KEYSTORE_PASSWORD -alias "$ANDROID_KEY_ALIAS" | sha256sum | cut -d ' ' -f1)
  echo "fingerprint=$fingerprint" >> "$GITHUB_OUTPUT"
fi
printf '%s\n' 'Signing keystore, alias and private key verified.'
if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  echo 'Android signing secrets: validated (private key accessible).' >> "$GITHUB_STEP_SUMMARY"
fi
