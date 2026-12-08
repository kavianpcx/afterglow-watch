#!/usr/bin/env bash
# End-to-end Android launcher smoke against a local, real Afterglow server.
# Requires a booted emulator, adb, Python 3, and curl.
set -euo pipefail
apk="${1:?pass the Android preview APK}"
port="${2:-18124}"
if [[ ! "$port" =~ ^[0-9]{2,5}$ ]] || (( 10#$port > 65535 )); then echo 'Invalid loopback server port.' >&2; exit 2; fi
[[ "$(adb shell getprop ro.kernel.qemu | tr -d '\r')" == 1 || "$(adb shell getprop ro.boot.qemu | tr -d '\r')" == 1 ]] || { echo 'Smoke accepts only an emulator.' >&2; exit 2; }
curl -fsS --noproxy '*' "http://127.0.0.1:$port/" >/dev/null
pkg=org.afterglowwatch.client.preview
activity=org.afterglowwatch.client.MainActivity
tmp="$(mktemp -d)"
trap 'adb reverse --remove "tcp:$port" >/dev/null 2>&1 || true; rm -rf -- "$tmp"' EXIT
adb shell input keyevent 82
adb reverse "tcp:$port" "tcp:$port"
adb install -r "$apk"
adb shell pm clear "$pkg"
adb shell am start -W -n "$pkg/$activity"
dump(){
    adb shell uiautomator dump /sdcard/afterglow-smoke.xml >/dev/null
    adb exec-out cat /sdcard/afterglow-smoke.xml > "$tmp/ui.xml"
}
coord(){
  python3 - "$tmp/ui.xml" "$1" <<'PY'
import re,sys,xml.etree.ElementTree as ET
needle=sys.argv[2]
for node in ET.parse(sys.argv[1]).iter("node"):
    d=node.attrib
    if not any(needle.lower() in d.get(k,"").lower() for k in ("text","content-desc","resource-id")):
        continue
    a=[int(s) for s in re.findall(r"\d+",d["bounds"])]
    if len(a)==4 and a[2]>a[0] and a[3]>a[1]:
        print((a[0]+a[2])//2,(a[1]+a[3])//2)
        raise SystemExit(0)
raise SystemExit(1)
PY
}
wait_for(){
    local label="$1" hit=""
    for _ in {1..15}; do
        if dump && hit="$(coord "$label")"; then printf '%s\n' "$hit";return 0;fi
        sleep 1
    done
    echo "Missing visible Android element: $label" >&2
    cat "$tmp/ui.xml" >&2
    return 1
}
tap() { local coords; coords="$(wait_for "$1")"; adb shell input tap $coords; }
tap 'https://watch.example.com'
adb shell input text "http://127.0.0.1:$port"
# Close the soft keyboard before clicking the native form button.
adb shell input keyevent KEYCODE_BACK
tap 'Connect to server'
wait_for 'Connect over local HTTP?' >/dev/null
tap 'android:id/button1'
wait_for 'The screening room' >/dev/null
wait_for 'Copy connected server URL' >/dev/null
if [[ -n "${AFTERGLOW_ANDROID_SMOKE_SCREENSHOT:-}" ]]; then
    adb exec-out screencap -p > "$AFTERGLOW_ANDROID_SMOKE_SCREENSHOT"
fi
echo 'Android emulator: installed and opened native launcher, entered a real server address, confirmed local HTTP, and reached the shared room without a separate code.'
