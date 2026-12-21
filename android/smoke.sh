#!/usr/bin/env bash
set -euo pipefail
# Only exercise network controls and browser setup on a disposable CI emulator.
[[ "${GITHUB_ACTIONS:-}" == true && "$(adb shell getprop ro.kernel.qemu)" == 1 ]]
adb shell wm size 800x1680
adb shell wm density 320
pkg=com.summonworld.app.preview
activity="$pkg/com.summonworld.app.PortalActivity"
mkdir -p android-evidence
adb install package/SummonWorld-preview.apk
adb shell pm path "$pkg" | grep 'base.apk'
# Android finishes network changes asynchronously, especially on first boot.
# Require consecutive system observations before exercising either app path.
wait_for_network() {
  local expected="$1" stable=0 state="" attempt
  for attempt in $(seq 1 45); do
    state=$(adb shell dumpsys connectivity | tr -d '\r' | sed -n 's/^[[:space:]]*Active default network: *//p')
    if [[ "$expected" == offline && "$state" == none ]] ||
       [[ "$expected" == online && "$state" =~ ^[0-9]+$ ]]; then
      stable=$((stable + 1))
      if (( stable >= 3 )); then
        echo "Confirmed $expected (default network $state)"
        return 0
      fi
    else
      stable=0
    fi
    sleep 1
  done
  echo "Timed out waiting for $expected (default network $state)" >&2
  return 1
}
wait_for_network online
adb shell cmd connectivity airplane-mode enable
adb shell svc wifi disable
adb shell svc data disable
trap 'adb shell cmd connectivity airplane-mode disable; adb shell svc wifi enable; adb shell svc data enable' EXIT
wait_for_network offline
adb shell am start -W -n "$activity"
snapshot() {
  adb shell uiautomator dump /sdcard/portal.xml
  adb exec-out cat /sdcard/portal.xml > "android-evidence/$1.xml"
  adb exec-out screencap -p > "android-evidence/$1.png"
}
snapshot offline
grep -Fq "You’re offline" android-evidence/offline.xml
grep -Fq "Try again" android-evidence/offline.xml
# Use the rendered Retry control's bounds, independent of device density.
read -r x y < <(python3 - <<'PY'
import re, xml.etree.ElementTree as ET
node = ET.parse('android-evidence/offline.xml').find(".//node[@text='Try again']")
left, top, right, bottom = map(int, re.findall(r'\d+', node.attrib['bounds']))
print((left + right) // 2, (top + bottom) // 2)
PY
)
adb shell cmd connectivity airplane-mode disable
adb shell svc wifi enable
adb shell svc data enable
wait_for_network online
adb shell input tap "$x" "$y"
python3 android/verify-quest.py
if adb logcat -d -b crash | grep -F "Process: $pkg" >/dev/null; then exit 1; fi
