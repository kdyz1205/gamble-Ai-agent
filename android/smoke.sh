#!/usr/bin/env bash
set -euo pipefail
pkg=com.summonworld.app.preview
activity="$pkg/com.summonworld.app.PortalActivity"
mkdir -p android-evidence
adb install package/SummonWorld-preview.apk
adb shell pm path "$pkg" | grep 'base.apk'
adb shell cmd connectivity airplane-mode enable
adb shell svc wifi disable
adb shell svc data disable
trap 'adb shell cmd connectivity airplane-mode disable; adb shell svc wifi enable; adb shell svc data enable' EXIT
sleep 3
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
for attempt in $(seq 1 30); do
  if adb shell dumpsys connectivity | grep -E 'Active default network: [0-9]+' >/dev/null; then break; fi
  sleep 1
done
adb shell input tap "$x" "$y"
sleep 2
snapshot retry
if grep -Fq 'You’re offline' android-evidence/retry.xml; then
  echo "The offline screen did not recover."
  exit 1
fi
if grep -Fq 'Browser unavailable' android-evidence/retry.xml; then
  echo "System image has no browser. Verified the browser recovery path only."
else
  # With a browser installed, it or the system chooser must have taken focus.
  grep -q 'package="' android-evidence/retry.xml
  if grep -Fq "package=\"$pkg\"" android-evidence/retry.xml; then exit 1; fi
  echo "Android handed the request to a browser or system chooser."
fi
if adb logcat -d -b crash | grep -F "Process: $pkg" >/dev/null; then exit 1; fi
