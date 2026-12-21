"""Follow a real Retry tap through Chrome on the disposable CI emulator."""
from pathlib import Path
import re
import subprocess
import time
import xml.etree.ElementTree as ET


EVIDENCE = Path("android-evidence")
CHROME = "com.android.chrome"
HOST = Path("package/target.txt").read_text(encoding="utf-8").strip()
if not re.fullmatch(r"summoner\.world|stubborn-git-[a-z0-9-]+-kdyz1205s-projects\.vercel\.app", HOST):
    raise SystemExit("Unrecognized app target")
ORIGIN = re.compile(r"(?:https://)?" + re.escape(HOST) + r"(?:/.*)?", re.I)


def adb(*args):
    return subprocess.check_output(["adb", *args], timeout=20)


def snapshot():
    # Do not let a transient activity change reuse the previous hierarchy.
    adb("shell", "rm", "-f", "/sdcard/quest.xml")
    adb("shell", "uiautomator", "dump", "/sdcard/quest.xml")
    return ET.fromstring(adb("exec-out", "cat", "/sdcard/quest.xml"))


def save(root, name):
    ET.ElementTree(root).write(EVIDENCE / f"{name}.xml", encoding="utf-8")
    (EVIDENCE / f"{name}.png").write_bytes(adb("exec-out", "screencap", "-p"))


def labels(node):
    return {" ".join(node.get(key, "").lower().split()) for key in ("text", "content-desc")}


def center(node):
    x1, y1, x2, y2 = map(int, re.findall(r"-?\d+", node.get("bounds")))
    if x2 > x1 >= 0 and y2 > y1 >= 0 and node.get("enabled") == "true":
        return str((x1 + x2) // 2), str((y1 + y2) // 2)


def onboarding(nodes):
    # Native Chrome buttons only. Never accept a Google login or website prompt.
    for node in nodes:
        resource = node.get("resource-id", "")
        if resource.endswith(":id/permission_deny_button") and node.get("package") == "com.google.android.permissioncontroller":
            return node
        if node.get("package") != CHROME or not resource.startswith(CHROME + ":id/"):
            continue
        if labels(node) & {"use without an account", "continue without an account",
                           "no thanks", "not now", "skip", "don't turn on", "don’t turn on"}:
            return node


def web_action(nodes, target):
    # The native launcher also has a Start a Quest button. Require the HTTPS
    # site's domain in Chrome's own address bar, plus a visible browser action.
    chrome = [node for node in nodes if node.get("package") == CHROME]
    if not any(node.get("resource-id", "").endswith(":id/url_bar")
               and ORIGIN.fullmatch(node.get("text", "")) for node in chrome):
        return None
    return next((node for node in chrome if labels(node) & target and center(node)), None)


def verify():
    deadline = time.monotonic() + 100
    stage = "retry"
    taps = 0
    while time.monotonic() < deadline:
        time.sleep(2)
        try:
            root = snapshot()
        except (ET.ParseError, subprocess.CalledProcessError, subprocess.TimeoutExpired):
            continue
        nodes = list(root.iter("node"))
        save(root, stage)
        choice = onboarding(nodes)
        if choice is not None and center(choice):
            taps += 1
            if taps > 6:
                raise SystemExit("Chrome onboarding did not finish.")
            save(root, f"prompt-{taps}")
            print("Opt out of browser prompt:", choice.get("text"), flush=True)
            adb("shell", "input", "tap", *center(choice))
        elif stage == "retry":
            start = web_action(nodes, {"start a quest"})
            if start is not None:
                save(root, "quest")
                print("ANDROID_QUEST_ACTION_VISIBLE", HOST, flush=True)
                adb("shell", "input", "tap", *center(start))
                stage = "create"
        elif web_action(nodes, {"quest forge", "new quest"}) is not None:
            print("ANDROID_QUEST_CREATOR_VISIBLE", HOST, flush=True)
            return
    raise SystemExit(f"Could not verify live {stage} screen. Inspect Android-device-check.")


if __name__ == "__main__":
    verify()
