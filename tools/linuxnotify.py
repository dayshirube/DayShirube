"""Linux のデスクトップ通知サービスに DayShirube の通知を送る。"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import threading
from functools import lru_cache
from html import escape
from pathlib import Path
from tempfile import NamedTemporaryFile

APP_ID = "com.dayshirube.DayShirube"
ICON = Path(__file__).resolve().parent.parent / "app" / "brand" / "bridge-64.png"
SERVICE = "org.freedesktop.Notifications"


# Waits for the click in its own process, so a restart of the server or the end of a hook does not lose it.
# notify-send prints the name of the pressed action. Exit code 3: it could not be shown.
WAIT_SECONDS = 12 * 60 * 60
OPEN_ON_CLICK = 'url=$1; shift; pressed=$("$@") || exit 3; [ "$pressed" != default ] || exec xdg-open "$url"'


def _call(method: str, *args: str) -> bool:
    return _answer(method, *args) is not None


def _answer(method: str, *args: str) -> str | None:
    gdbus = shutil.which("gdbus")
    if not gdbus:
        return None
    try:
        result = subprocess.run(
            [gdbus, "call", "--session", "--timeout", "2", "--dest", SERVICE,
             "--object-path", "/org/freedesktop/Notifications", "--method", f"{SERVICE}.{method}",
             "--", *args],
            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, errors="replace", timeout=3,
        )
        return result.stdout if result.returncode == 0 else None
    except (OSError, subprocess.SubprocessError):
        return None


def available() -> bool:
    return sys.platform == "linux" and ICON.is_file() and _call("GetCapabilities")


@lru_cache(maxsize=1)
def _sends_actions() -> bool:
    """notify-send can wait for a click since libnotify 0.8."""
    if not all(map(shutil.which, ("notify-send", "timeout", "xdg-open"))):
        return False
    try:
        return "--action" in subprocess.run(["notify-send", "--help"], stdin=subprocess.DEVNULL, capture_output=True, text=True,
                                            errors="replace", timeout=5).stdout
    except (OSError, subprocess.SubprocessError):
        return False


def opens_url() -> bool:
    return _sends_actions() and "'actions'" in (_answer("GetCapabilities") or "")


def _show_with_link(title: str, body: str, url: str, sound: bool) -> bool:
    label = {"ja": "開く"}.get(os.environ.get("LANG", "")[:2], "Open")
    argv = ["timeout", str(WAIT_SECONDS), "notify-send", "--app-name=DayShirube", f"--icon={ICON}", f"--action=default={label}",
            f"--hint=string:desktop-entry:{APP_ID}", f"--hint=boolean:suppress-sound:{'false' if sound else 'true'}",
            "--", title, escape(body, quote=False).replace("\\", "\\\\")]   # notify-send reads backslash escapes in the body
    try:
        proc = subprocess.Popen(["/bin/sh", "-c", OPEN_ON_CLICK, "sh", url, *argv], stdin=subprocess.DEVNULL,
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    except OSError:
        return False
    try:
        return proc.wait(0.5) != 3
    except subprocess.TimeoutExpired:   # it is shown and waits for the click
        threading.Thread(target=proc.wait, daemon=True).start()   # leaves no zombie behind
        return True


def _register_desktop_entry() -> None:
    """GNOME などがアプリ ID から DayShirube の名前とアイコンを探せるようにする。"""
    data_home = Path(os.environ.get("XDG_DATA_HOME", ""))
    if not data_home.is_absolute():
        data_home = Path.home() / ".local" / "share"
    entry = data_home / "applications" / f"{APP_ID}.desktop"
    icon = str(ICON).replace("\\", "\\\\").replace("\n", "\\n").replace("\r", "\\r")
    content = ("[Desktop Entry]\nType=Application\nName=DayShirube\n"
               f"Icon={icon}\nExec=xdg-open http://localhost:8765/\nNoDisplay=true\n")
    try:
        if entry.read_text(encoding="utf-8") == content:
            return
    except FileNotFoundError:
        pass
    entry.parent.mkdir(parents=True, exist_ok=True)
    temp = None
    try:
        with NamedTemporaryFile(mode="w", encoding="utf-8", dir=entry.parent, delete=False) as output:
            temp = Path(output.name)
            output.write(content)
        temp.replace(entry)
    finally:
        if temp is not None:
            temp.unlink(missing_ok=True)


def show(title: str, body: str = "", url: str | None = None, tag: str | None = None,
         sound: bool = False) -> bool:
    """Takes the arguments common to all notifiers. Clicking opens the URL where the desktop supports it; nothing is replaced by tag."""
    if sys.platform != "linux" or not ICON.is_file():
        return False
    try:
        _register_desktop_entry()
    except (OSError, UnicodeError):
        # 登録できなければ、通知の引数で名前とアイコンを渡す。
        pass
    title, body = title.replace("\0", ""), body.replace("\0", "")
    if url and url.startswith(("http://", "https://")) and opens_url() and _show_with_link(title, body, url, sound):
        return True
    hints = f"{{'desktop-entry': <'{APP_ID}'>, 'suppress-sound': <{'false' if sound else 'true'}>}}"
    return _call("Notify", "DayShirube", "0", json.dumps(ICON.as_uri(), ensure_ascii=False),
                 json.dumps(title, ensure_ascii=False),
                 json.dumps(escape(body, quote=False), ensure_ascii=False),
                 "[]", hints, "-1")
