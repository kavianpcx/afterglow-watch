#!/usr/bin/env bash
# Exact published Android client against two disposable Afterglow server processes.
set -euo pipefail
apk="${1:?pass the published v0.2.0 preview APK}"
direct_port="${2:-18124}"
shared_port="${3:-18125}"
film="${4:-}"
published_sha=bd2f20600828239a7c637295e50e532aceedf98208739387f1a03b8cd486d8b5
[[ "$(sha256sum -- "$apk" | awk 'NR==1 {print $1}')" == "$published_sha" ]] ||
    { echo "APK doesn't match the exact published Afterglow v0.2.0 preview." >&2; exit 2; }
for port in "$direct_port" "$shared_port"; do
    [[ "$port" =~ ^[1-9][0-9]{1,4}$ ]] && (( port <= 65535 )) ||
        { echo 'Invalid loopback server port.' >&2; exit 2; }
done
[[ "$direct_port" != "$shared_port" ]] || { echo 'Use two different loopback ports.' >&2; exit 2; }
prop() { adb shell getprop "$1" | tr -d '\r'; }
[[ "$(prop ro.kernel.qemu)" == 1 || "$(prop ro.boot.qemu)" == 1 ]] ||
    { echo 'Run on a disposable Android emulator, never a phone.' >&2; exit 2; }
direct="http://127.0.0.1:$direct_port"
shared="http://127.0.0.1:$shared_port"
api() { curl --fail --silent --show-error --max-time 12 --noproxy '*' "$@"; }
for mode in direct shared; do
    case "$mode" in direct) origin="$direct";; shared) origin="$shared";; esac
    api "$origin/api/config" | python3 -c 'import json,sys; assert json.load(sys.stdin)["roomMode"] == sys.argv[1]' "$mode"
done

pkg=org.afterglowwatch.client.preview
activity=org.afterglowwatch.client.MainActivity
tmp="$(mktemp -d)"
remote="/sdcard/afterglow-qa-ui.xml"
trap 'adb reverse --remove "tcp:$direct_port" >/dev/null 2>&1 || true; adb reverse --remove "tcp:$shared_port" >/dev/null 2>&1 || true; adb shell rm -f "$remote" >/dev/null 2>&1 || true; rm -rf -- "$tmp"' EXIT
adb shell input keyevent 82
adb shell settings put secure show_ime_with_hard_keyboard 1
adb reverse "tcp:$direct_port" "tcp:$direct_port"
adb reverse "tcp:$shared_port" "tcp:$shared_port"
adb install -r "$apk"

# UIAutomator hierarchy is inspected in the exact signed native app, without WebView debugging.
dump() {
    rm -f "$tmp/ui.xml"
    adb shell rm -f "$remote" >/dev/null
    timeout 16s adb shell uiautomator dump "$remote" >/dev/null 2>&1 || return 1
    timeout 6s adb exec-out cat "$remote" > "$tmp/ui.xml" || return 1
    grep -q '<hierarchy' "$tmp/ui.xml"
}
look() {
    python3 - "$tmp/ui.xml" "$1" "$2" <<'PY'
import re,sys,xml.etree.ElementTree as ET
source, action, target = sys.argv[1:]
try:
    root = ET.parse(source)
except (OSError, ET.ParseError):
    raise SystemExit(2)
room = set()
for n in root.iter("node"):
    d=n.attrib
    bounds=[int(v) for v in re.findall(r"\d+", d.get("bounds",""))]
    if len(bounds)!=4 or bounds[2]<=bounds[0] or bounds[3]<=bounds[1]:
        continue
    values=[d.get(k,"").strip() for k in ("text","content-desc","resource-id")]
    if action=="room":
        for v in values[:2]:
            room.update(re.findall(r"(?<![A-Z2-7])[A-Z2-7]{13}(?![A-Z2-7])",v))
        continue
    for v in values:
        found = v.casefold()==target.casefold() if action=="exact" else target.casefold() in v.casefold()
        if found:
            print((bounds[0]+bounds[2])//2,(bounds[1]+bounds[3])//2)
            raise SystemExit(0)
if action=="room" and len(room)==1:
    print(next(iter(room)))
    raise SystemExit(0)
raise SystemExit(1)
PY
}
scroll_page() {
    local w h direction="$1"
    read -r w h < <(adb shell wm size | tail -1 | tr -d '\r' | sed -E 's/.* ([0-9]+)x([0-9]+)/\1 \2/')
    if [[ "$direction" == down ]]; then
        adb shell input swipe $((w/2)) $((h*80/100)) $((w/2)) $((h*42/100)) 330
    else
        adb shell input swipe $((w/2)) $((h*38/100)) $((w/2)) $((h*83/100)) 330
    fi
}
wait_for() {
    local label="$1" kind="${2:-contains}" scroll="${3:-}" hit="" trial
    for trial in {1..11}; do
        if dump && hit="$(look "$kind" "$label")"; then printf '%s\n' "$hit";return 0;fi
        if [[ -n "$scroll" ]] && (( trial == 2 || trial == 5 || trial == 8 )); then scroll_page "$scroll"; fi
        sleep 1
    done
    echo "Missing visible Android element: $label" >&2
    # Synthetic room only. Do not copy raw WebView storage, cookies, or any device identifier.
    [[ ! -s "$tmp/ui.xml" ]] || cat "$tmp/ui.xml" >&2
    return 1
}
tap() { local coords; coords="$(wait_for "$@")"; adb shell input tap $coords; }
absent() {
    local label="$1"
    if look exact "$label" >/dev/null; then echo "Unexpected Android control: $label" >&2; return 1;fi
}
launch_for() {
    local address="$1"
    adb shell pm clear "$pkg"
    adb shell am start -W -n "$pkg/$activity"
    tap 'https://watch.example.com'
    adb shell input text "$address"
    adb shell input keyevent KEYCODE_BACK
    tap 'Connect to server'
    wait_for 'Connect over local HTTP?' >/dev/null
    tap 'android:id/button1'
}
read_code() { python3 -c 'import json,sys; d=json.load(sys.stdin); assert d["code"]; print(d["code"])'; }
json() { api "$@" -H 'Content-Type: application/json'; }

# A second HTTP client's cookies stay separate from the native APK.
if [[ -n "$film" ]]; then
    [[ -s "$film" ]] || { echo 'Synthetic MP4 not found.' >&2; exit 2; }
    code="$(json -c "$tmp/direct.cookies" --data '{"name":"Fixture Host"}' "$direct/api/connect" | read_code)"
    api -b "$tmp/direct.cookies" -X PUT -H 'Content-Type: video/mp4' -H 'X-File-Name: Android-QA-Demo.mp4' \
        --data-binary "@$film" "$direct/api/rooms/$code/media" >/dev/null
fi

launch_for "$direct"
wait_for 'The screening room' >/dev/null
wait_for 'SERVER ROOM' exact >/dev/null
wait_for 'Copy connected server URL' >/dev/null
absent 'Create room'
absent 'Join room'
absent 'ROOM CODE'
echo 'APK Direct: server URL opens the room without room controls.'

if [[ -n "$film" ]]; then
    wait_for 'Android-QA-Demo.mp4' contains down >/dev/null
    tap 'Play for everyone' exact up
    wait_for 'Playing together' contains down >/dev/null
    api -b "$tmp/direct.cookies" "$direct/api/rooms/$code/state" | python3 -c 'import json,sys; assert json.load(sys.stdin)["playback"]["playing"]'
    tap 'Pause for everyone' exact up
    wait_for 'Paused together' contains down >/dev/null
    api -b "$tmp/direct.cookies" "$direct/api/rooms/$code/state" | python3 -c 'import json,sys; assert not json.load(sys.stdin)["playback"]["playing"]'
    echo 'APK Direct: the synthetic MP4 buffered and browser controls changed playback for the second client.'
fi

launch_for "$shared"
wait_for 'Choose a screening room' contains down >/dev/null
wait_for 'Create room' exact >/dev/null
wait_for 'Join room' exact >/dev/null
wait_for 'room code' contains >/dev/null
tap 'Create room' exact
wait_for 'The screening room' contains up >/dev/null
wait_for 'PRIVATE ROOM' exact >/dev/null
wait_for 'Copy room code' exact down >/dev/null
code="$(look room '')"
[[ "$code" =~ ^[A-Z2-7]{13}$ ]]
join="$shared/api/rooms/$code"
json -c "$tmp/shared.cookies" --data '{"name":"QA Guest"}' "$join/join" | python3 -c 'import json,sys; assert json.load(sys.stdin)["name"] == "QA Guest"'
json -b "$tmp/shared.cookies" --data '{"text":"Connected using the visible room code."}' "$join/chat" >/dev/null
wait_for 'Connected using the visible room code.' exact down >/dev/null
echo 'APK Shared: Create shows a code, and a separate code-joining client can exchange chat.'

# A fresh application profile now uses the visible Shared Join flow. The independent
# guest retains its server session and the room even while the APK's data is cleared.
launch_for "$shared"
wait_for 'Choose a screening room' contains down >/dev/null
tap '13-character room code' contains down
adb shell input text "$code"
adb shell input keyevent KEYCODE_BACK
tap 'Join room' exact down
wait_for 'The screening room' contains up >/dev/null
wait_for 'PRIVATE ROOM' exact >/dev/null
wait_for 'Connected using the visible room code.' exact down >/dev/null
echo 'APK Shared: a fresh native profile joined the existing room by its code.'
if [[ -n "${AFTERGLOW_ANDROID_SMOKE_SCREENSHOT:-}" ]]; then
    adb exec-out screencap -p > "$AFTERGLOW_ANDROID_SMOKE_SCREENSHOT"
fi
