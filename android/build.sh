#!/usr/bin/env bash
# No Gradle, plugins or runtime libraries: uses the installed Android SDK and Java.
set -euo pipefail
cd "$(dirname "$0")"
sdk="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-}}"
if [[ -z "$sdk" ]]; then echo "Set ANDROID_SDK_ROOT (requires platforms;android-35 and build-tools;35.0.0)." >&2; exit 2; fi
sdk="$(cd "$sdk" && pwd)"
tools="$sdk/build-tools/35.0.0"
platform="$sdk/platforms/android-35/android.jar"
mode="${1:-preview}"
out="${2:-$PWD/dist}"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
if [[ ! -s "$platform" || ! -x "$tools/aapt2" || ! -x "$tools/apksigner" ]]; then
    echo "Install Android SDK packages platforms;android-35 and build-tools;35.0.0." >&2; exit 2
fi
javac17() {
    if command -v javac >/dev/null 2>&1; then javac --release 17 "$@"
    else java -m jdk.compiler/com.sun.tools.javac.Main -source 17 -target 17 "$@"; fi
}
stage="$(mktemp -d)"
trap 'rm -rf -- "$stage"' EXIT
cd "$stage"
sources="$OLDPWD/src"
cp "$OLDPWD/AndroidManifest.xml" manifest.xml
mkdir -p classes dex host
case "$mode" in
  preview)
    name=lanowatch-client-v0.2.0-android-preview.apk
    label="Lanowatch Preview"
    package=org.afterglowwatch.client.preview
    sed -i "s/org.afterglowwatch.client\" android:version/org.afterglowwatch.client.preview\" android:version/; s/android:label=\"Lanowatch\"/android:label=\"Lanowatch Preview\"/" manifest.xml
    keystore="${AFTERGLOW_ANDROID_PREVIEW_KEYSTORE:-$stage/preview.p12}"
    if [[ ! -s "$keystore" ]]; then
      keytool -genkeypair -keystore "$keystore" -storetype PKCS12 -alias afterglowpreview \
        -storepass android -keypass android -dname "CN=Lanowatch Local Preview,O=Lanowatch,C=US" \
        -keyalg RSA -keysize 2048 -validity 365 -noprompt
    fi
    args=(--ks "$keystore" --ks-key-alias afterglowpreview --ks-pass pass:android --key-pass pass:android)
    ;;
  release)
    name=lanowatch-client-v0.2.0-android.apk
    label="Lanowatch"
    package=org.afterglowwatch.client
    : "${AFTERGLOW_ANDROID_KEYSTORE:?missing path to maintainer-owned keystore}"
    : "${AFTERGLOW_ANDROID_KEY_ALIAS:?missing signing key alias}"
    : "${AFTERGLOW_ANDROID_KEYSTORE_PASSWORD:?missing keystore password}"
    : "${AFTERGLOW_ANDROID_KEY_PASSWORD:?missing key password}"
    : "${AFTERGLOW_ANDROID_CERT_SHA256:?missing expected release certificate SHA-256}"
    args=(--ks "$AFTERGLOW_ANDROID_KEYSTORE" --ks-key-alias "$AFTERGLOW_ANDROID_KEY_ALIAS" \
      --ks-pass env:AFTERGLOW_ANDROID_KEYSTORE_PASSWORD --key-pass env:AFTERGLOW_ANDROID_KEY_PASSWORD)
    ;;
  *) echo "Use preview or release." >&2; exit 2 ;;
esac
test_file="$OLDPWD/tests/ServerAddressTest.java"
javac17 -encoding UTF-8 -d host "$sources/org/afterglowwatch/client/ServerAddress.java" "$test_file"
java -cp host org.afterglowwatch.client.ServerAddressTest
javac17 -encoding UTF-8 -cp "$platform" -d classes "$sources"/org/afterglowwatch/client/*.java
"$tools/d8" --min-api 26 --lib "$platform" --output dex $(find classes -type f -name '*.class' | sort)
"$tools/aapt2" compile --dir "$OLDPWD/res" -o resources.zip
"$tools/aapt2" link -I "$platform" --manifest manifest.xml -o unsigned.apk resources.zip
zip -j -q unsigned.apk dex/classes.dex
"$tools/zipalign" -f -p 4 unsigned.apk aligned.apk
"$tools/apksigner" sign "${args[@]}" --out signed.apk aligned.apk
"$tools/zipalign" -c -p 4 signed.apk
"$tools/apksigner" verify --verbose --print-certs signed.apk | tee cert.txt
"$tools/aapt" dump badging signed.apk | tee manifest.txt
grep -Fqx "application-label:'$label'" manifest.txt
grep -Fqx "launchable-activity: name='org.afterglowwatch.client.MainActivity'  label='' icon=''" manifest.txt ||
    grep -Fq "launchable-activity: name='org.afterglowwatch.client.MainActivity'" manifest.txt
grep -Fq "package: name='$package'" manifest.txt
if [[ "$mode" == release ]]; then
    actual="$(sed -n 's/^Signer #1 certificate SHA-256 digest: //p' cert.txt)"
    wanted="$(printf %s "$AFTERGLOW_ANDROID_CERT_SHA256" | tr -d ':' | tr '[:upper:]' '[:lower:]')"
    if [[ ! "$wanted" =~ ^[0-9a-f]{64}$ || "$actual" != "$wanted" ]]; then
        echo "The signed APK does not match the pinned release certificate." >&2; exit 3
    fi
fi
cp signed.apk "$out/$name"
printf '\nVerified %s\n' "$out/$name"
